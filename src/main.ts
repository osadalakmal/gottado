import "./style.css";
import { label, today, addDays } from "./dates";
import { parseQuickAdd } from "./parse";
import { describeRepeat, nextAfter } from "./recur";
import * as S from "./store";
import * as P from "./push";
import type { Task, List } from "./store";

// ---- tiny DOM helper ----
type Attrs = Record<string, any>;
function h(tag: string, attrs: Attrs | null, ...kids: (Node | string | null | false)[]): any {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") (el as HTMLInputElement).value = v;
    else if (k === "style") el.setAttribute("style", v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids) if (k) el.append(k);
  return el;
}

const app = document.getElementById("app")!;
const EMAIL_KEY = "gottado:email";
const COLORS = ["#4f7cff", "#e8932f", "#2fa36b", "#d94b4b", "#9b59d0", "#1fa5b8", "#c2569a"];

// ---- boot / auth ----
S.setUnauthorizedHandler(() => { S.resetLocal(); localStorage.removeItem(EMAIL_KEY); showAuth(); });

async function boot() {
  try {
    const r = await fetch("/api/me");
    if (r.status === 401) return showAuth();
    if (r.ok) localStorage.setItem(EMAIL_KEY, (await r.json()).email);
  } catch {
    if (!localStorage.getItem(EMAIL_KEY)) return showAuth("You are offline. Connect once to sign in.");
  }
  showApp();
}

function showAuth(msg = "") {
  let mode: "login" | "register" = "login";
  const err = h("div", { class: "err" }, msg);
  const email = h("input", { type: "email", placeholder: "Email", autocomplete: "email", required: true }) as HTMLInputElement;
  const pw = h("input", { type: "password", placeholder: "Password (8+ characters)", autocomplete: "current-password", required: true }) as HTMLInputElement;
  const go = h("button", { class: "btn primary", type: "submit" }, "Sign in");
  const sw = h("button", { class: "link", type: "button" }, "Create an account");
  sw.onclick = () => {
    mode = mode === "login" ? "register" : "login";
    go.textContent = mode === "login" ? "Sign in" : "Create account";
    sw.textContent = mode === "login" ? "Create an account" : "I already have an account";
    pw.autocomplete = mode === "login" ? "current-password" : "new-password";
  };
  const form = h("form", { class: "auth" }, h("h1", null, "Gottado"), email, pw, err, go, sw);
  form.onsubmit = async (e: Event) => {
    e.preventDefault();
    err.textContent = "";
    go.setAttribute("disabled", "");
    try {
      const r = await fetch(mode === "login" ? "/api/login" : "/api/register", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.value, password: pw.value }),
      });
      const j = await r.json();
      if (!r.ok) { err.textContent = j.error ?? "Something went wrong"; return; }
      localStorage.setItem(EMAIL_KEY, j.email);
      showApp();
    } catch { err.textContent = "Cannot reach the server."; }
    finally { go.removeAttribute("disabled"); }
  };
  app.replaceChildren(form);
}

// ---- state ----
let view = localStorage.getItem("gottado:view") || "inbox";
let query = "";
let showDone = false;
let drawer = false;
let pushSt: P.PushState = "unsupported";
let pushMsg = "";

const live = (t: Task) => !t.deleted_at;
const allTasks = () => Object.values(S.tasks);
const allLists = () => Object.values(S.lists).filter((l) => !l.deleted_at).sort((a, b) => a.sort - b.sort);
const tops = () => allTasks().filter((t) => live(t) && !t.parent_id);
const open = (t: Task) => !t.done_at;

function cmp(a: Task, b: Task) {
  if (a.due !== b.due) return a.due == null ? 1 : b.due == null ? -1 : a.due < b.due ? -1 : 1;
  const at = a.due_time ?? "", bt = b.due_time ?? "";
  if (at !== bt) return at < bt ? -1 : 1;
  return b.priority - a.priority || a.sort - b.sort;
}

function select(v: string): Task[] {
  const t = today();
  const base = tops();
  if (query) {
    const q = query.toLowerCase();
    return base.filter((x) => (x.title + " " + x.notes + " " + S.tagsOf(x).join(" ")).toLowerCase().includes(q));
  }
  if (v === "trash") return allTasks().filter((x) => x.deleted_at && !x.parent_id).sort((a, b) => b.deleted_at! - a.deleted_at!);
  if (v === "done") return base.filter((x) => x.done_at).sort((a, b) => b.done_at! - a.done_at!);
  const o = base.filter(open);
  if (v === "today") return o.filter((x) => x.due && x.due <= t);
  if (v === "week") return o.filter((x) => x.due && x.due <= addDays(t, 6));
  if (v === "all") return base;
  if (v === "inbox") return base.filter((x) => !x.list_id || !S.lists[x.list_id] || S.lists[x.list_id].deleted_at);
  if (v.startsWith("list:")) return base.filter((x) => x.list_id === v.slice(5));
  if (v.startsWith("tag:")) return base.filter((x) => S.tagsOf(x).includes(v.slice(4)));
  return [];
}

const subsOf = (id: string) => allTasks().filter((x) => x.parent_id === id && live(x)).sort((a, b) => a.sort - b.sort);

function title(v: string) {
  if (query) return `Search: ${query}`;
  const named: Record<string, string> = { inbox: "Inbox", today: "Today", week: "Next 7 Days", all: "All", done: "Completed", trash: "Trash" };
  if (named[v]) return named[v];
  if (v.startsWith("list:")) return S.lists[v.slice(5)]?.name ?? "List";
  if (v.startsWith("tag:")) return "#" + v.slice(4);
  return "";
}

const REMINDERS: [string, string][] = [["", "None"], ["0", "At due time"], ["5", "5 minutes before"], ["10", "10 minutes before"], ["30", "30 minutes before"], ["60", "1 hour before"], ["1440", "1 day before"]];
const remindLabel = (m: number) => (m === 0 ? "At due time" : m % 1440 === 0 ? `${m / 1440} day before` : m % 60 === 0 ? `${m / 60} h before` : `${m} min before`);

// ---- actions ----
function toggle(t: Task) {
  if (t.done_at) return S.saveTask({ id: t.id, done_at: null });
  if (t.repeat && t.due && !t.parent_id) {
    const t0 = today();
    return S.saveTask({ id: t.id, due: nextAfter(t.due, t.repeat, t.due > t0 ? t.due : t0) });
  }
  S.saveTask({ id: t.id, done_at: Date.now() });
}

function addTask(text: string) {
  const p = parseQuickAdd(text);
  if (!p.title) return;
  let list_id: string | null = null;
  if (p.list) {
    const found = allLists().find((l) => l.name.toLowerCase() === p.list!.toLowerCase());
    list_id = found ? found.id : S.saveList({ id: S.uid(), name: p.list, color: COLORS[allLists().length % COLORS.length] }).id;
  } else if (view.startsWith("list:")) list_id = view.slice(5);
  const tags = [...p.tags];
  if (view.startsWith("tag:") && !tags.includes(view.slice(4))) tags.push(view.slice(4));
  let due = p.due;
  if (!due && view === "today") due = today();
  // With notifications on, a task that has a time reminds you at that time unless you said otherwise.
  const remind = due ? p.remind ?? (p.due_time && pushSt === "on" ? 0 : null) : null;
  S.saveTask({ id: S.uid(), title: p.title, list_id, due, due_time: p.due_time, priority: p.priority, tags: JSON.stringify(tags), repeat: p.repeat, remind });
}

function go(v: string) {
  view = v; query = ""; drawer = false;
  localStorage.setItem("gottado:view", v);
  searchInput.value = "";
  render();
}

// ---- shell ----
let side: HTMLElement, titleEl: HTMLElement, listEl: HTMLElement, statusEl: HTMLElement, hint: HTMLElement, shell: HTMLElement, searchInput: HTMLInputElement, addInput: HTMLInputElement, headBtns: HTMLElement;

function showApp() {
  side = h("nav", { class: "side" });
  titleEl = h("h1", null);
  statusEl = h("span", { class: "status" });
  headBtns = h("span", null);
  listEl = h("div", { class: "wrap" });
  hint = h("div", { class: "hint" });
  searchInput = h("input", { type: "search", placeholder: "Search", style: "width:160px", "aria-label": "Search" }) as HTMLInputElement;
  searchInput.oninput = () => { query = searchInput.value.trim(); render(); };
  addInput = h("input", { placeholder: "Add task: Pay rent fri 5pm #Home !1", enterkeyhint: "done", "aria-label": "Add task" }) as HTMLInputElement;
  addInput.onkeydown = (e) => {
    if (e.key === "Enter" && addInput.value.trim()) { addTask(addInput.value); addInput.value = ""; hint.textContent = ""; }
  };
  addInput.oninput = () => {
    const p = parseQuickAdd(addInput.value);
    const bits = [p.due && `📅 ${label(p.due)}`, p.due_time && `⏰ ${p.due_time}`, p.repeat && `🔁 ${describeRepeat(p.repeat)}`, p.remind != null && `🔔 ${remindLabel(p.remind)}`, p.list && `#${p.list}`, ...p.tags.map((x) => `@${x}`), p.priority && `!${4 - p.priority}`].filter(Boolean);
    hint.textContent = bits.join("  ·  ");
  };
  const menu = h("button", { class: "icon menu", "aria-label": "Menu", onclick: () => { drawer = !drawer; shell.classList.toggle("open", drawer); } }, "☰");
  const main = h("div", { class: "main" },
    h("div", { class: "top" }, menu, titleEl, headBtns, statusEl, searchInput),
    h("div", { class: "scroll" }, h("div", { class: "wrap" }, h("div", { class: "add" }, addInput, hint)), listEl),
  );
  shell = h("div", { class: "shell" }, side, main, h("div", { class: "scrim", onclick: () => { drawer = false; shell.classList.remove("open"); } }));
  app.replaceChildren(shell);
  S.subscribe(render);
  render();
  S.sync().then(() => {
    const id = new URLSearchParams(location.search).get("task");
    if (id && S.tasks[id]) { history.replaceState(null, "", "/"); openDetail(id); }
  });
  P.pushState().then((st) => { pushSt = st; renderSide(); }).catch(() => {});
  P.refreshPush();
}

function renderSide() {
  const t = today();
  const base = tops();
  const count = (v: string) => { const n = select_(v).length; return n ? String(n) : ""; };
  const select_ = (v: string) => { const q = query; query = ""; const r = select(v); query = q; return r; };
  const item = (v: string, text: string, dot?: string) =>
    h("button", { class: "nav" + (view === v && !query ? " on" : ""), onclick: () => go(v) },
      dot ? h("span", { class: "dot", style: `background:${dot}` }) : null, text, h("span", { class: "n" }, v === "all" ? "" : count(v)));
  const tagSet = new Set<string>();
  for (const x of base) if (open(x)) S.tagsOf(x).forEach((g) => tagSet.add(g));
  const listInput = h("input", { placeholder: "New list…", style: "margin:4px 2px", "aria-label": "New list" }) as HTMLInputElement;
  listInput.onkeydown = (e) => {
    if (e.key === "Enter" && listInput.value.trim()) {
      const l = S.saveList({ id: S.uid(), name: listInput.value.trim(), color: COLORS[allLists().length % COLORS.length] });
      go("list:" + l.id);
    }
  };
  void t;
  const email = localStorage.getItem(EMAIL_KEY) ?? "";
  side.replaceChildren(
    item("inbox", "Inbox"), item("today", "Today"), item("week", "Next 7 Days"), item("all", "All"),
    h("h2", null, "Lists"),
    ...allLists().map((l) => item("list:" + l.id, l.name, l.color)),
    listInput,
    ...(tagSet.size ? [h("h2", null, "Tags"), ...[...tagSet].sort().map((g) => item("tag:" + g, "#" + g))] : []),
    h("h2", null, "More"), item("done", "Completed"), item("trash", "Trash"),
    pushRow(),
    h("div", { class: "foot" }, h("span", { style: "overflow:hidden;text-overflow:ellipsis" }, email),
      h("button", { onclick: async () => { await fetch("/api/logout", { method: "POST" }); S.resetLocal(); localStorage.removeItem(EMAIL_KEY); showAuth(); } }, "Sign out")),
  );
}

function pushRow() {
  const note = (text: string) => h("div", { class: "foot" }, h("span", null, text));
  if (pushSt === "needs-install") return note("🔔 To get reminders on iPhone or iPad, add Gottado to your Home Screen first (Share, then Add to Home Screen).");
  if (pushSt === "denied") return note("🔕 Notifications are blocked. Allow them in your browser or system settings to get reminders.");
  if (pushSt === "unsupported") return pushMsg ? note(pushMsg) : h("span", null);
  const on = pushSt === "on";
  return h("div", { class: "foot" },
    h("button", { onclick: async () => {
      pushMsg = "";
      try { if (on) await P.disablePush(); else pushMsg = await P.enablePush(); } catch { pushMsg = "Could not reach the push service. Try again later."; }
      pushSt = await P.pushState(); renderSide();
    } }, on ? "🔔 Reminders on (turn off)" : "🔔 Turn on reminders"),
    pushMsg ? h("span", null, pushMsg) : null);
}

function taskRow(t: Task) {
  const kids = subsOf(t.id);
  const doneKids = kids.filter((k) => k.done_at).length;
  const tags = S.tagsOf(t);
  const t0 = today();
  const over = t.due && !t.done_at && t.due < t0;
  const meta = [
    t.due && h("span", { class: over ? "over" : "" }, "📅 " + label(t.due) + (t.due_time ? " " + t.due_time : "")),
    t.repeat && h("span", null, "🔁 " + describeRepeat(t.repeat)),
    t.remind != null && t.due && !t.done_at ? h("span", null, "🔔") : null,
    kids.length ? h("span", null, `☑ ${doneKids}/${kids.length}`) : null,
    t.list_id && S.lists[t.list_id] && !view.startsWith("list:") ? h("span", null, S.lists[t.list_id].name) : null,
    ...tags.map((g) => h("span", { class: "tag" }, "#" + g)),
    t.notes ? h("span", null, "📝") : null,
  ];
  if (t.deleted_at) {
    return h("div", { class: "task" }, h("div", { class: "body" }, h("div", { class: "t" }, t.title)),
      h("button", { class: "btn", onclick: () => S.saveTask({ id: t.id, deleted_at: null }) }, "Restore"));
  }
  return h("div", { class: "task" + (t.done_at ? " done" : "") },
    h("button", { class: `check p${t.priority}` + (t.done_at ? " on" : ""), "aria-label": t.done_at ? "Mark not done" : "Complete", onclick: () => toggle(t) }, "✓"),
    h("div", { class: "body", onclick: () => openDetail(t.id) }, h("div", { class: "t" }, t.title), h("div", { class: "meta" }, ...meta)),
  );
}

function renderList() {
  const items = select(view);
  const t0 = today();
  const nodes: Node[] = [];
  const dated = ["today", "week"].includes(view) || (view === "all" && false);
  if (dated) {
    const groups = new Map<string, Task[]>();
    items.sort(cmp).forEach((x) => { const k = x.due! < t0 ? "Overdue" : x.due!; (groups.get(k) ?? groups.set(k, []).get(k)!).push(x); });
    for (const [k, v] of groups) {
      nodes.push(h("div", { class: "group" + (k === "Overdue" ? " over" : "") }, k === "Overdue" ? "Overdue" : label(k), h("span", null, String(v.length))));
      v.forEach((x) => nodes.push(taskRow(x)));
    }
  } else if (view === "done" || view === "trash" || query) {
    items.forEach((x) => nodes.push(taskRow(x)));
  } else {
    const o = items.filter(open).sort(cmp), d = items.filter((x) => x.done_at).sort((a, b) => b.done_at! - a.done_at!);
    o.forEach((x) => nodes.push(taskRow(x)));
    if (d.length) {
      nodes.push(h("button", { class: "more", onclick: () => { showDone = !showDone; renderList(); } }, `${showDone ? "▾" : "▸"} Completed (${d.length})`));
      if (showDone) d.forEach((x) => nodes.push(taskRow(x)));
    }
  }
  if (!nodes.length) nodes.push(h("div", { class: "empty" }, view === "trash" ? "Trash is empty" : "Nothing here"));
  listEl.replaceChildren(...nodes);
}

function renderHeader() {
  titleEl.textContent = title(view);
  const btns: Node[] = [];
  if (view.startsWith("list:") && S.lists[view.slice(5)] && !query) {
    const l = S.lists[view.slice(5)];
    btns.push(
      h("button", { class: "icon", title: "Rename list", "aria-label": "Rename list", onclick: () => { const n = prompt("List name", l.name)?.trim(); if (n) S.saveList({ id: l.id, name: n }); } }, "✎"),
      h("button", { class: "icon", title: "Delete list", "aria-label": "Delete list", onclick: () => {
        if (!confirm(`Delete list “${l.name}”? Its tasks move to the Inbox.`)) return;
        allTasks().filter((x) => x.list_id === l.id).forEach((x) => S.saveTask({ id: x.id, list_id: null }));
        S.saveList({ id: l.id, deleted_at: Date.now() });
        go("inbox");
      } }, "🗑"),
    );
  }
  headBtns.replaceChildren(...btns);
  statusEl.className = "status" + (S.net.error ? " err" : "");
  statusEl.textContent = !navigator.onLine ? "Offline" : S.net.error ? "Sync error" : S.net.syncing ? "Syncing…" : "";
  document.title = title(view) ? `${title(view)} · Gottado` : "Gottado";
}

function render() {
  renderSide();
  renderHeader();
  renderList();
}

// ---- detail dialog ----
const dlg = h("dialog", null) as HTMLDialogElement;
document.body.append(dlg);
dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
let detailId = "";

function openDetail(id: string) { detailId = id; renderDetail(); if (!dlg.open) dlg.showModal(); }

function renderDetail() {
  const t = S.tasks[detailId];
  if (!t) return dlg.close();
  const save = (p: Partial<Task>) => S.saveTask({ id: t.id, ...p });
  const titleIn = h("input", { class: "title", value: t.title, "aria-label": "Title" }) as HTMLInputElement;
  titleIn.onchange = () => { if (titleIn.value.trim()) save({ title: titleIn.value.trim() }); else titleIn.value = t.title; };
  const notes = h("textarea", { rows: 4, placeholder: "Notes", "aria-label": "Notes" }) as HTMLTextAreaElement;
  notes.value = t.notes; notes.onchange = () => save({ notes: notes.value });
  const due = h("input", { type: "date", value: t.due ?? "" }) as HTMLInputElement;
  due.onchange = () => save({ due: due.value || null, due_time: due.value ? t.due_time : null, repeat: due.value ? t.repeat : null, remind: due.value ? t.remind : null });
  const time = h("input", { type: "time", value: t.due_time ?? "" }) as HTMLInputElement;
  time.onchange = () => save({ due_time: time.value || null, due: t.due ?? (time.value ? today() : null) });
  const prio = h("select", null, ...[["0", "None"], ["1", "Low"], ["2", "Medium"], ["3", "High"]].map(([v, n]) => h("option", { value: v, selected: String(t.priority) === v }, n))) as HTMLSelectElement;
  prio.onchange = () => save({ priority: Number(prio.value) });
  const listSel = h("select", null, h("option", { value: "" }, "Inbox"), ...allLists().map((l) => h("option", { value: l.id, selected: t.list_id === l.id }, l.name))) as HTMLSelectElement;
  listSel.onchange = () => save({ list_id: listSel.value || null });
  const reps: [string, string][] = [["", "Never"], ["d1", "Every day"], ["x1", "Every weekday"], ["w1", "Every week"], ["w2", "Every 2 weeks"], ["m1", "Every month"], ["y1", "Every year"]];
  if (t.repeat && !reps.some(([v]) => v === t.repeat)) reps.push([t.repeat, describeRepeat(t.repeat)]);
  const rep = h("select", null, ...reps.map(([v, n]) => h("option", { value: v, selected: (t.repeat ?? "") === v }, n))) as HTMLSelectElement;
  rep.onchange = () => save({ repeat: rep.value || null, due: rep.value && !t.due ? today() : t.due });
  const rm = h("select", { disabled: !t.due }, ...REMINDERS.map(([v, n]) => h("option", { value: v, selected: (t.remind == null ? "" : String(t.remind)) === v }, n))) as HTMLSelectElement;
  if (t.remind != null && !REMINDERS.some(([v]) => v === String(t.remind))) rm.append(h("option", { value: String(t.remind), selected: true }, remindLabel(t.remind)));
  rm.onchange = () => save({ remind: rm.value === "" ? null : Number(rm.value) });
  const tags = h("input", { value: S.tagsOf(t).join(", "), placeholder: "tag1, tag2" }) as HTMLInputElement;
  tags.onchange = () => save({ tags: JSON.stringify([...new Set(tags.value.split(/[,\s]+/).map((x) => x.replace(/^[#@]/, "")).filter(Boolean))]) });

  const subs = subsOf(t.id).map((k) => {
    const inp = h("input", { class: "s", value: k.title, "aria-label": "Subtask" }) as HTMLInputElement;
    inp.onchange = () => { if (inp.value.trim()) S.saveTask({ id: k.id, title: inp.value.trim() }); else S.saveTask({ id: k.id, deleted_at: Date.now() }); renderDetail(); };
    return h("div", { class: "sub" + (k.done_at ? " done" : "") },
      h("button", { class: "check" + (k.done_at ? " on" : ""), "aria-label": "Toggle subtask", onclick: () => { S.saveTask({ id: k.id, done_at: k.done_at ? null : Date.now() }); renderDetail(); } }, "✓"), inp,
      h("button", { class: "icon", "aria-label": "Delete subtask", onclick: () => { S.saveTask({ id: k.id, deleted_at: Date.now() }); renderDetail(); } }, "×"));
  });
  const addSub = h("input", { placeholder: "Add subtask", "aria-label": "Add subtask" }) as HTMLInputElement;
  addSub.onkeydown = (e) => {
    if (e.key === "Enter" && addSub.value.trim()) {
      S.saveTask({ id: S.uid(), parent_id: t.id, title: addSub.value.trim(), list_id: t.list_id });
      renderDetail();
      (dlg.querySelector('input[aria-label="Add subtask"]') as HTMLInputElement)?.focus();
    }
  };
  const f = (name: string, el: Node) => h("label", { class: "f" }, name, el);
  dlg.replaceChildren(h("div", { class: "dlg" },
    titleIn, notes,
    h("div", { class: "row2" }, f("Due date", due), f("Time", time)),
    h("div", { class: "row2" }, f("Priority", prio), f("List", listSel)),
    h("div", { class: "row2" }, f("Repeat", rep), f("Reminder", rm)),
    f("Tags", tags),
    h("div", null, ...subs, addSub),
    h("div", { class: "actions" },
      h("button", { class: "btn danger", onclick: () => { save({ deleted_at: Date.now() }); subsOf(t.id).forEach((k) => S.saveTask({ id: k.id, deleted_at: Date.now() })); dlg.close(); } }, "Delete"),
      h("button", { class: "btn primary", onclick: () => dlg.close() }, "Done")),
  ));
}
// Pull-in changes from other devices update the open dialog only when no field is being typed in.
S.subscribe(() => { if (dlg.open && !dlg.contains(document.activeElement)) renderDetail(); });

// ---- PWA ----
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js");
  // Tapping a reminder while the app is open asks it to show that task.
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.openTask && S.tasks[e.data.openTask]) openDetail(e.data.openTask); });
}

boot();
