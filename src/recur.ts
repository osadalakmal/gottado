import { addDays, addMonths, parseYmd } from "./dates";

/** Repeat rule format: "<unit><n>" where unit is d, w, m, y or "x" (weekdays only). e.g. "d1", "w2", "m1", "x1". */
export type Repeat = string;

export function describeRepeat(r: Repeat | null) {
  if (!r) return "";
  const unit = r[0];
  const n = Number(r.slice(1)) || 1;
  if (unit === "x") return "Every weekday";
  const names: Record<string, string> = { d: "day", w: "week", m: "month", y: "year" };
  const name = names[unit];
  if (!name) return "";
  return n === 1 ? `Every ${name}` : `Every ${n} ${name}s`;
}

export function nextDue(due: string, r: Repeat): string {
  const unit = r[0];
  const n = Math.max(1, Number(r.slice(1)) || 1);
  switch (unit) {
    case "d": return addDays(due, n);
    case "w": return addDays(due, 7 * n);
    case "m": return addMonths(due, n);
    case "y": return addMonths(due, 12 * n);
    case "x": {
      let next = addDays(due, 1);
      while ([0, 6].includes(parseYmd(next).getDay())) next = addDays(next, 1);
      return next;
    }
    default: return due;
  }
}

/** Next occurrence strictly after `from` (so finishing an overdue task lands in the future). */
export function nextAfter(due: string, r: Repeat, from: string): string {
  let next = nextDue(due, r);
  for (let i = 0; i < 1000 && next <= from; i++) next = nextDue(next, r);
  return next;
}
