// Generates a VAPID key pair for Web Push. Usage: node scripts/vapid.mjs [--dev]
//   --dev   writes .dev.vars for local development
//   default prints the values and the `wrangler secret put` commands for production
import { writeFileSync } from "node:fs";

const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const b64u = (b) => Buffer.from(b).toString("base64url");
const pub = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)));

if (process.argv.includes("--dev")) {
  writeFileSync(new URL("../.dev.vars", import.meta.url), `VAPID_PUBLIC=${pub}\nVAPID_PRIVATE=${jwk.d}\nVAPID_SUBJECT=mailto:you@example.com\n`);
  console.log("Wrote .dev.vars");
} else {
  console.log(`VAPID_PUBLIC=${pub}\nVAPID_PRIVATE=${jwk.d}\n\nRun:\n  echo '${pub}' | npx wrangler secret put VAPID_PUBLIC\n  echo '${jwk.d}' | npx wrangler secret put VAPID_PRIVATE\n  echo 'mailto:you@yourdomain.com' | npx wrangler secret put VAPID_SUBJECT`);
}
