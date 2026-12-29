export const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseYmd = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (s: string, n: number) => {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
export const today = (now = new Date()) => ymd(now);

/** Add n months, clamping to the last day (Jan 31 + 1 month = Feb 28). */
export function addMonths(s: string, n: number) {
  const d = parseYmd(s);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return ymd(d);
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function dayIndex(word: string) {
  return DAYS.indexOf(word.slice(0, 3).toLowerCase());
}

export function label(due: string, now = new Date()) {
  const t = today(now);
  if (due === t) return "Today";
  if (due === addDays(t, 1)) return "Tomorrow";
  if (due === addDays(t, -1)) return "Yesterday";
  const d = parseYmd(due);
  const diff = (d.getTime() - parseYmd(t).getTime()) / 864e5;
  if (diff > 0 && diff < 7) return d.toLocaleDateString(undefined, { weekday: "long" });
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base}, ${d.getFullYear()}`;
}
