export type List = { id: string; name: string; color: string; sort: number; updated_at: number; deleted_at: number | null };
export type Task = {
  id: string; list_id: string | null; parent_id: string | null; title: string; notes: string;
  due: string | null; due_time: string | null; priority: number; tags: string; // tags: JSON array
  repeat: string | null; done_at: number | null; sort: number; updated_at: number; deleted_at: number | null;
  remind: number | null; // minutes before due, 0 = at due time
};

type Saved = { lists: Record<string, List>; tasks: Record<string, Task>; dl: string[]; dt: string[]; since: number };
const KEY = "gottado:v1";
const CHUNK = 200;

const saved: Saved = (() => {
  try { return { lists: {}, tasks: {}, dl: [], dt: [], since: 0, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; }
  catch { return { lists: {}, tasks: {}, dl: [], dt: [], since: 0 }; }
})();

export const lists = saved.lists;
export const tasks = saved.tasks;
const dirtyL = new Set(saved.dl);
const dirtyT = new Set(saved.dt);
let since = saved.since;

const subs = new Set<() => void>();
export const subscribe = (fn: () => void) => { subs.add(fn); return () => subs.delete(fn); };

let persistTimer = 0;
function changed() {
  subs.forEach((f) => f());
  clearTimeout(persistTimer);
  persistTimer = window.setTimeout(persist, 150);
}
function persist() {
  const data: Saved = { lists, tasks, dl: [...dirtyL], dt: [...dirtyT], since };
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage full: keep running in memory */ }
}
addEventListener("pagehide", persist);

export function resetLocal() {
  for (const k of Object.keys(lists)) delete lists[k];
  for (const k of Object.keys(tasks)) delete tasks[k];
  dirtyL.clear(); dirtyT.clear(); since = 0;
  localStorage.removeItem(KEY);
  changed();
}

export const uid = () => crypto.randomUUID();
export const tagsOf = (t: Task): string[] => { try { return JSON.parse(t.tags); } catch { return []; } };

export function saveTask(patch: Partial<Task> & { id: string }) {
  const old = tasks[patch.id];
  const next: Task = old
    ? { ...old, ...patch, updated_at: Date.now() }
    : {
        list_id: null, parent_id: null, title: "", notes: "", due: null, due_time: null, priority: 0, tags: "[]",
        repeat: null, done_at: null, sort: Date.now(), deleted_at: null, remind: null, ...patch, updated_at: Date.now(),
      };
  tasks[next.id] = next;
  dirtyT.add(next.id);
  changed();
  scheduleSync();
  return next;
}

export function saveList(patch: Partial<List> & { id: string }) {
  const old = lists[patch.id];
  const next: List = old
    ? { ...old, ...patch, updated_at: Date.now() }
    : { name: "", color: "#4f7cff", sort: Date.now(), deleted_at: null, ...patch, updated_at: Date.now() };
  lists[next.id] = next;
  dirtyL.add(next.id);
  changed();
  scheduleSync();
  return next;
}

// ---- sync ----
export const net = { online: navigator.onLine, syncing: false, error: "" };
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (f: () => void) => { onUnauthorized = f; };

let syncTimer = 0;
export function scheduleSync(delay = 500) {
  clearTimeout(syncTimer);
  syncTimer = window.setTimeout(sync, delay);
}

let running = false;
let again = false;

export async function sync() {
  if (running) { again = true; return; }
  if (!navigator.onLine) return;
  running = true;
  net.syncing = true; net.error = ""; subs.forEach((f) => f());
  try {
    do {
      again = false;
      const pushL = [...dirtyL].map((id) => lists[id]).filter(Boolean).slice(0, CHUNK);
      const pushT = [...dirtyT].map((id) => tasks[id]).filter(Boolean).slice(0, CHUNK);
      const sent = new Map<string, number>([...pushL, ...pushT].map((r) => [r.id, r.updated_at]));
      const res = await fetch("/api/sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ since, lists: pushL, tasks: pushT }),
      });
      if (res.status === 401) { onUnauthorized(); return; }
      if (!res.ok) throw new Error(`sync failed (${res.status})`);
      const data: { now: number; lists: List[]; tasks: Task[] } = await res.json();

      // Clear dirty flags only for rows that were not edited again while the request was in flight.
      for (const [id, ts] of sent) {
        if (lists[id] && lists[id].updated_at === ts) dirtyL.delete(id);
        if (tasks[id] && tasks[id].updated_at === ts) dirtyT.delete(id);
      }
      for (const r of data.lists) if (!(dirtyL.has(r.id) && lists[r.id]?.updated_at >= r.updated_at)) lists[r.id] = r;
      for (const r of data.tasks) if (!(dirtyT.has(r.id) && tasks[r.id]?.updated_at >= r.updated_at)) tasks[r.id] = r;
      since = data.now;
      if (dirtyL.size + dirtyT.size > 0) again = true;
      changed();
    } while (again);
  } catch (e) {
    net.error = e instanceof Error ? e.message : "sync failed";
  } finally {
    running = false;
    net.syncing = false;
    subs.forEach((f) => f());
  }
}

addEventListener("online", () => { net.online = true; sync(); });
addEventListener("offline", () => { net.online = false; subs.forEach((f) => f()); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
setInterval(() => { if (!document.hidden) sync(); }, 30_000);
