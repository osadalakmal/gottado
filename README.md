# Gottado

A small to-do app. Plain TypeScript frontend (no framework, about 7 KB gzipped), a Hono Worker API, and D1 for storage. Installable as a PWA and works offline.

## Features (v0.1)
- Inbox, Today, Next 7 Days, All, Completed, Trash, custom lists, tags
- Quick add with natural language: `Pay rent fri 5pm every month #Home @bills !1`
- Priorities, due date and time, notes, subtasks, repeating tasks, search
- Offline-first: changes save locally and sync when you are back online (last write wins per task)
- Email and password accounts; set `ALLOW_SIGNUP` to `"false"` in `wrangler.jsonc` once you have registered

## Develop
```bash
npm install
npm run db:migrate:local
npm run dev
```

## Deploy
```bash
npx wrangler d1 create gottado          # copy the database_id into wrangler.jsonc
npm run db:migrate:remote
npm run deploy
```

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
Reminders and push notifications, calendar and kanban views, attachments, sharing, purging Trash on the server.
