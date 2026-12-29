import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { hashPassword, safeEqual, sha256, newToken } from "./auth";
import { sendPush, type VapidEnv } from "./push";
import { shouldFire, reminderKey } from "./time";

type Env = VapidEnv & { DB: D1Database; ALLOW_SIGNUP?: string };
type Vars = { uid: string };

const SESSION_MS = 1000 * 60 * 60 * 24 * 90;
const COOKIE = "gt_session";
const MAX_CHANGES = 200;

const app = new Hono<{ Bindings: Env; Variables: Vars }>();

app.onError((e, c) => {
  console.error(e);
  return c.json({ error: "server error" }, 500);
});

const cookieOpts = (url: string) => ({
  httpOnly: true,
  secure: new URL(url).protocol === "https:",
  sameSite: "Lax" as const,
  path: "/",
  maxAge: SESSION_MS / 1000,
});

async function startSession(c: any, uid: string) {
  const token = newToken();
  await c.env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256(token), uid, Date.now() + SESSION_MS)
    .run();
  setCookie(c, COOKIE, token, cookieOpts(c.req.url));
}

app.post("/api/register", async (c) => {
  if (c.env.ALLOW_SIGNUP === "false") return c.json({ error: "signup is closed" }, 403);
  const { email, password } = await c.req.json<{ email?: string; password?: string }>();
  const e = (email ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return c.json({ error: "invalid email" }, 400);
  if (!password || password.length < 8) return c.json({ error: "password must be at least 8 characters" }, 400);
  const exists = await c.env.DB.prepare("SELECT 1 FROM users WHERE email = ?").bind(e).first();
  if (exists) return c.json({ error: "email already registered" }, 409);
  const { hash, salt } = await hashPassword(password);
  const uid = crypto.randomUUID();
  await c.env.DB.prepare("INSERT INTO users (id, email, pw_hash, pw_salt, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(uid, e, hash, salt, Date.now())
    .run();
  await startSession(c, uid);
  return c.json({ email: e });
});

app.post("/api/login", async (c) => {
  const { email, password } = await c.req.json<{ email?: string; password?: string }>();
  const e = (email ?? "").trim().toLowerCase();
  const u = await c.env.DB.prepare("SELECT id, pw_hash, pw_salt FROM users WHERE email = ?")
    .bind(e)
    .first<{ id: string; pw_hash: string; pw_salt: string }>();
  // Hash even when the user is missing so timing does not reveal which emails exist.
  const { hash } = await hashPassword(password ?? "", u?.pw_salt);
  if (!u || !safeEqual(hash, u.pw_hash)) return c.json({ error: "wrong email or password" }, 401);
  await startSession(c, u.id);
  return c.json({ email: e });
});

app.post("/api/logout", async (c) => {
  const t = getCookie(c, COOKIE);
  if (t) await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(t)).run();
  deleteCookie(c, COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.use("/api/*", async (c, next) => {
  const t = getCookie(c, COOKIE);
  if (!t) return c.json({ error: "unauthorized" }, 401);
  const row = await c.env.DB.prepare(
    "SELECT s.user_id AS uid FROM sessions s WHERE s.token_hash = ? AND s.expires_at > ?",
  )
    .bind(await sha256(t), Date.now())
    .first<{ uid: string }>();
  if (!row) return c.json({ error: "unauthorized" }, 401);
  c.set("uid", row.uid);
  await next();
});

app.get("/api/me", async (c) => {
  const u = await c.env.DB.prepare("SELECT email FROM users WHERE id = ?").bind(c.get("uid")).first<{ email: string }>();
  return c.json({ email: u?.email });
});

type ListRow = { id: string; name: string; color: string; sort: number; updated_at: number; deleted_at: number | null };
type TaskRow = {
  id: string; list_id: string | null; parent_id: string | null; title: string; notes: string;
  due: string | null; due_time: string | null; priority: number; tags: string; repeat: string | null;
  done_at: number | null; sort: number; updated_at: number; deleted_at: number | null; remind: number | null;
};

const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);
const strOrNull = (v: unknown, max: number) => (v == null || v === "" ? null : String(v).slice(0, max));
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// One endpoint: push local changes, pull everything the server changed since `since`.
// Conflicts resolve per row: the higher updated_at wins.
app.post("/api/sync", async (c) => {
  const uid = c.get("uid");
  const db = c.env.DB;
  const body = await c.req.json<{ since?: number; lists?: ListRow[]; tasks?: TaskRow[] }>();
  const lists = (body.lists ?? []).slice(0, MAX_CHANGES);
  const tasks = (body.tasks ?? []).slice(0, MAX_CHANGES);
  const now = Date.now();
  const stmts: D1PreparedStatement[] = [];

  for (const l of lists) {
    if (!l?.id) continue;
    stmts.push(
      db.prepare(
        `INSERT INTO lists (id, user_id, name, color, sort, updated_at, deleted_at, synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color, sort = excluded.sort,
           updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, synced_at = excluded.synced_at
         WHERE lists.user_id = excluded.user_id AND excluded.updated_at > lists.updated_at`,
      ).bind(str(l.id, 64), uid, str(l.name, 200), str(l.color, 16), num(l.sort), Math.min(num(l.updated_at), now), numOrNull(l.deleted_at), now),
    );
  }
  for (const t of tasks) {
    if (!t?.id) continue;
    stmts.push(
      db.prepare(
        `INSERT INTO tasks (id, user_id, list_id, parent_id, title, notes, due, due_time, priority, tags, repeat, done_at, sort, updated_at, deleted_at, remind, synced_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET list_id = excluded.list_id, parent_id = excluded.parent_id, title = excluded.title,
           notes = excluded.notes, due = excluded.due, due_time = excluded.due_time, priority = excluded.priority,
           tags = excluded.tags, repeat = excluded.repeat, done_at = excluded.done_at, sort = excluded.sort,
           updated_at = excluded.updated_at, deleted_at = excluded.deleted_at, remind = excluded.remind, synced_at = excluded.synced_at
         WHERE tasks.user_id = excluded.user_id AND excluded.updated_at > tasks.updated_at`,
      ).bind(
        str(t.id, 64), uid, strOrNull(t.list_id, 64), strOrNull(t.parent_id, 64), str(t.title, 500), str(t.notes, 20000),
        strOrNull(t.due, 10), strOrNull(t.due_time, 5), Math.max(0, Math.min(3, num(t.priority))), str(t.tags, 2000),
        strOrNull(t.repeat, 16), numOrNull(t.done_at), num(t.sort), Math.min(num(t.updated_at), now), numOrNull(t.deleted_at),
        t.remind == null ? null : Math.max(0, Math.min(1440, Math.round(num(t.remind)))), now,
      ),
    );
  }
  if (stmts.length) await db.batch(stmts);

  // Overlap by 1s so rows written in the same millisecond as the last pull are not missed.
  const since = Math.max(0, num(body.since) - 1000);
  const [l, t] = await db.batch([
    db.prepare("SELECT id, name, color, sort, updated_at, deleted_at FROM lists WHERE user_id = ? AND synced_at > ?").bind(uid, since),
    db.prepare(
      `SELECT id, list_id, parent_id, title, notes, due, due_time, priority, tags, repeat, done_at, sort, updated_at, deleted_at, remind
       FROM tasks WHERE user_id = ? AND synced_at > ?`,
    ).bind(uid, since),
  ]);
  return c.json({ now, lists: l.results, tasks: t.results });
});

app.get("/api/push/key", (c) => c.json({ key: c.env.VAPID_PUBLIC ?? null }));

app.post("/api/push/subscribe", async (c) => {
  const uid = c.get("uid");
  const { subscription, tz } = await c.req.json<{ subscription?: { endpoint?: string; keys?: { p256dh?: string; auth?: string } }; tz?: string }>();
  const sub = subscription;
  if (!sub?.endpoint || !sub.keys?.p256dh || !sub.keys.auth || !/^https:\/\//.test(sub.endpoint)) return c.json({ error: "bad subscription" }, 400);
  const stmts = [
    c.env.DB.prepare(
      `INSERT INTO push_subs (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    ).bind(sub.endpoint.slice(0, 1000), uid, sub.keys.p256dh, sub.keys.auth, Date.now()),
  ];
  if (tz) {
    try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); stmts.push(c.env.DB.prepare("UPDATE users SET tz = ? WHERE id = ?").bind(tz, uid)); } catch { /* ignore a bad zone */ }
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true });
});

app.post("/api/push/unsubscribe", async (c) => {
  const { endpoint } = await c.req.json<{ endpoint?: string }>();
  if (endpoint) await c.env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?").bind(endpoint, c.get("uid")).run();
  return c.json({ ok: true });
});

app.post("/api/push/test", async (c) => {
  if (!c.env.VAPID_PUBLIC || !c.env.VAPID_PRIVATE) return c.json({ error: "push is not configured on the server" }, 501);
  const { results } = await c.env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?").bind(c.get("uid")).all<{ endpoint: string; p256dh: string; auth: string }>();
  const statuses = await Promise.all(results.map((s) => sendPush(s, { title: "Reminders are on", body: "You will get a notification like this when a task is due.", tag: "test" }, c.env).catch(() => 0)));
  return c.json({ sent: statuses.filter((x) => x >= 200 && x < 300).length, devices: results.length });
});

// Called every minute by the cron trigger.
export async function runReminders(env: Env, now = Date.now()) {
  if (!env.VAPID_PUBLIC || !env.VAPID_PRIVATE) return { sent: 0, skipped: "no vapid keys" };
  const day = (offset: number) => new Date(now + offset * 864e5).toISOString().slice(0, 10);
  // Due dates are local to each user, so look at a window wide enough for any time zone.
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.user_id, t.title, t.due, t.due_time, t.remind, t.reminded, u.tz
     FROM tasks t JOIN users u ON u.id = t.user_id
     WHERE t.remind IS NOT NULL AND t.due BETWEEN ? AND ? AND t.done_at IS NULL AND t.deleted_at IS NULL
     LIMIT 1000`,
  ).bind(day(-2), day(3)).all<{ id: string; user_id: string; title: string; due: string; due_time: string | null; remind: number; reminded: string | null; tz: string | null }>();

  const due = results.filter((t) => shouldFire(t, t.tz || "UTC", now));
  if (!due.length) return { sent: 0 };

  const users = [...new Set(due.map((t) => t.user_id))];
  const subRows = (await env.DB.prepare(`SELECT endpoint, user_id, p256dh, auth FROM push_subs WHERE user_id IN (${users.map(() => "?").join(",")})`).bind(...users).all<{ endpoint: string; user_id: string; p256dh: string; auth: string }>()).results;

  const marks: D1PreparedStatement[] = [];
  const gone = new Set<string>();
  let sent = 0;
  for (const t of due) {
    const subs = subRows.filter((s) => s.user_id === t.user_id);
    const where = t.remind === 0 ? "now" : t.remind % 1440 === 0 ? `in ${t.remind / 1440} day` : t.remind % 60 === 0 ? `in ${t.remind / 60} h` : `in ${t.remind} min`;
    const message = { title: t.title, body: `Due ${where}${t.due_time ? ` · ${t.due_time}` : ` · ${t.due}`}`, tag: t.id, taskId: t.id };
    const statuses = await Promise.all(subs.map((s) => sendPush(s, message, env).catch(() => 0)));
    statuses.forEach((st, i) => { if (st === 404 || st === 410) gone.add(subs[i].endpoint); });
    sent += statuses.filter((st) => st >= 200 && st < 300).length;
    // Mark as handled if it reached a device, or if there is nowhere to send. Otherwise retry next minute until the grace window ends.
    if (!subs.length || statuses.some((st) => st >= 200 && st < 300) || statuses.every((st) => st === 404 || st === 410)) {
      marks.push(env.DB.prepare("UPDATE tasks SET reminded = ? WHERE id = ?").bind(reminderKey(t as Required<typeof t>), t.id));
    }
  }
  for (const e of gone) marks.push(env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(e));
  if (marks.length) await env.DB.batch(marks);
  return { sent };
}

export default {
  fetch: app.fetch,
  scheduled(_e: ScheduledController, env: Env, ctx: ExecutionContext) { ctx.waitUntil(runReminders(env)); },
};
