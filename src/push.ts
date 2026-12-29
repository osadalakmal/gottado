export type PushState = "unsupported" | "needs-install" | "denied" | "off" | "on";

const standalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
const b64uToBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const post = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export async function pushState(): Promise<PushState> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    // iPhone and iPad only expose push to apps added to the Home Screen.
    return /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone() ? "needs-install" : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "off";
  const reg = await navigator.serviceWorker.ready;
  return (await reg.pushManager.getSubscription()) ? "on" : "off";
}

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Must be called from a click: browsers only show the permission prompt after a user gesture. */
export async function enablePush(): Promise<string> {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return "Notifications were not allowed.";
  const key = (await (await fetch("/api/push/key")).json()).key as string | null;
  if (!key) return "The server has no push keys set up yet.";
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) }));
  const r = await post("/api/push/subscribe", { subscription: sub.toJSON(), tz: tz() });
  if (!r.ok) return "Could not register this device.";
  await post("/api/push/test", {});
  return "";
}

export async function disablePush() {
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!sub) return;
  await post("/api/push/unsubscribe", { endpoint: sub.endpoint });
  await sub.unsubscribe();
}

/** Keeps the server's copy of this device (and its time zone) fresh. Safe to call on every launch. */
export async function refreshPush() {
  if ((await pushState()) !== "on") return;
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (sub) await post("/api/push/subscribe", { subscription: sub.toJSON(), tz: tz() }).catch(() => {});
}
