import { describe, it, expect } from "vitest";
import { createECDH, createDecipheriv, createHmac, createPublicKey, verify } from "node:crypto";
import { b64u, encryptPayload, vapidHeader } from "../worker/push";
import { zonedToEpoch, shouldFire, reminderKey } from "../worker/time";

// Independent decryptor written against node:crypto (RFC 8291 section 3.4).
function hkdf(salt: Buffer, ikm: Buffer, info: Buffer, len: number) {
  const prk = createHmac("sha256", salt).update(ikm).digest();
  return createHmac("sha256", prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, len);
}
function decrypt(body: Buffer, uaPriv: Buffer, uaPub: Buffer, auth: Buffer) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), cipher = body.subarray(21 + idlen);
  const ecdh = createECDHShared(uaPriv, asPub);
  const ikm = hkdf(auth, ecdh, Buffer.concat([Buffer.from("WebPush: info\0"), uaPub, asPub]), 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  expect(plain[plain.length - 1]).toBe(2);
  return plain.subarray(0, plain.length - 1).toString();
}
function createECDHShared(priv: Buffer, pub: Buffer) {
  const e = createECDH("prime256v1");
  e.setPrivateKey(priv);
  return e.computeSecret(pub);
}

describe("push encryption", () => {
  it("round-trips through an independent RFC 8291 decryptor", async () => {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
    const sub = { p256dh: b64u.enc(ua.getPublicKey()), auth: b64u.enc(auth) };
    const msg = JSON.stringify({ title: "Pay rent ✓", body: "Due today at 17:00" });
    const body = Buffer.from(await encryptPayload(sub, new TextEncoder().encode(msg)));
    expect(decrypt(body, ua.getPrivateKey(), ua.getPublicKey(), auth)).toBe(msg);
  });

  it("produces a valid ES256 VAPID signature", async () => {
    const pair = createECDH("prime256v1");
    pair.generateKeys();
    const pub = b64u.enc(pair.getPublicKey());
    const header = await vapidHeader("https://push.example.net/abc", "mailto:a@b.co", pub, b64u.enc(pair.getPrivateKey()));
    const m = header.match(/^vapid t=(\S+), k=(\S+)$/)!;
    const [jwt, k] = [m[1], m[2]];
    expect(k).toBe(pub);
    const [h, p, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(p, "base64url").toString())).toMatchObject({ aud: "https://push.example.net", sub: "mailto:a@b.co" });
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u.enc(pair.getPublicKey().subarray(1, 33)), y: b64u.enc(pair.getPublicKey().subarray(33)) }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
  });
});

describe("reminder timing", () => {
  it("converts wall time in a zone to UTC", () => {
    expect(new Date(zonedToEpoch("2026-12-30", "17:00", "Europe/London")).toISOString()).toBe("2026-12-30T17:00:00.000Z");
    expect(new Date(zonedToEpoch("2026-07-01", "17:00", "Europe/London")).toISOString()).toBe("2026-07-01T16:00:00.000Z");
    expect(new Date(zonedToEpoch("2026-12-30", "17:00", "America/New_York")).toISOString()).toBe("2026-12-30T22:00:00.000Z");
    expect(new Date(zonedToEpoch("2026-12-30", "17:00", "Asia/Kolkata")).toISOString()).toBe("2026-12-30T11:30:00.000Z");
  });
  it("handles the spring-forward gap and fall-back overlap without throwing", () => {
    expect(Number.isFinite(zonedToEpoch("2026-03-29", "01:30", "Europe/London"))).toBe(true);
    expect(Number.isFinite(zonedToEpoch("2026-10-25", "01:30", "Europe/London"))).toBe(true);
  });
  it("falls back to UTC for a bad zone", () => {
    expect(new Date(zonedToEpoch("2026-12-30", "17:00", "Nope/Zone")).toISOString()).toBe("2026-12-30T17:00:00.000Z");
  });
  const t = { due: "2026-12-30", due_time: "17:00", remind: 30, reminded: null as string | null };
  const at = Date.UTC(2026, 11, 30, 16, 30);
  it("fires at the offset, not before", () => {
    expect(shouldFire(t, "UTC", at - 1)).toBe(false);
    expect(shouldFire(t, "UTC", at)).toBe(true);
  });
  it("does not fire twice, but fires again when the due date moves", () => {
    expect(shouldFire({ ...t, reminded: reminderKey(t) }, "UTC", at + 1000)).toBe(false);
    const moved = { ...t, due: "2026-12-31", reminded: reminderKey(t) };
    expect(shouldFire(moved, "UTC", at + 86_400_000)).toBe(true);
  });
  it("skips stale reminders", () => {
    expect(shouldFire(t, "UTC", at + 13 * 3600_000)).toBe(false);
  });
  it("uses 09:00 for date-only tasks", () => {
    const d = { due: "2026-12-30", due_time: null, remind: 0, reminded: null };
    expect(shouldFire(d, "UTC", Date.UTC(2026, 11, 30, 9, 0))).toBe(true);
    expect(shouldFire(d, "UTC", Date.UTC(2026, 11, 30, 8, 59))).toBe(false);
  });
});
