# Gottado

A small to-do app. Plain TypeScript frontend (no framework, about 7 KB gzipped), a Hono Worker API, and D1 for storage. Installable as a PWA and works offline.

## Features (v0.1)
- Inbox, Today, Next 7 Days, All, Completed, Trash, custom lists, tags
- Quick add with natural language: `Pay rent fri 5pm every month #Home @bills !1`
- Priorities, due date and time, notes, subtasks, repeating tasks, search
- Offline-first: changes save locally and sync when you are back online (last write wins per task)
- Reminders as Web Push, delivered when the app is closed. Quick add: `Call mom 9am remind 30m`
- Email and password accounts; set `ALLOW_SIGNUP` to `"false"` in `wrangler.jsonc` once you have registered

## Develop
```bash
npm install
node scripts/vapid.mjs --dev    # writes .dev.vars with push keys
npm run db:migrate:local
npm run dev
```
Fire the reminder job by hand while `npm run dev` is running: `curl localhost:5173/cdn-cgi/handler/scheduled`

## Deploy
```bash
npx wrangler d1 create gottado          # copy the database_id into wrangler.jsonc
npm run db:migrate:remote
node scripts/vapid.mjs                  # prints the three `wrangler secret put` commands for push
npm run deploy
```

## Reminders
- A cron trigger runs every minute (`wrangler.jsonc`), finds tasks whose reminder time has arrived, and sends a Web Push to each registered device.
- Times are interpreted in the time zone of the device that last registered for notifications. Tasks with a date but no time remind at 09:00.
- A reminder missed for more than 12 hours (for example during an outage) is skipped.
- iPhone and iPad only support Web Push after the app is added to the Home Screen (iOS 16.4 or later).
- Push needs HTTPS, so test on the deployed URL or a tunnel. `localhost` also works in desktop browsers.

## Test
```bash
npm test
npm run typecheck
```

## Layout
- `worker/` API: auth and a single `/api/sync` endpoint
- `src/` frontend: `store.ts` (local state and sync), `parse.ts` (quick add), `recur.ts`, `main.ts` (UI)
- `public/sw.js` service worker, `public/manifest.webmanifest`
- `migrations/` D1 schema

## Not built yet
Snooze and complete from the notification, calendar and kanban views, attachments, sharing, purging Trash on the server.
