import { addDays, dayIndex, pad, parseYmd, today, ymd } from "./dates";

export type Parsed = {
  title: string;
  due: string | null;
  due_time: string | null;
  priority: number;
  tags: string[];
  list: string | null;
  repeat: string | null;
  remind: number | null; // minutes before due
};

const WD = "(mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";

function nextWeekday(from: string, target: number) {
  let d = addDays(from, 1);
  while (parseYmd(d).getDay() !== target) d = addDays(d, 1);
  return d;
}

/**
 * Quick-add syntax:  "Pay rent tomorrow 5pm every month #Home @bills !1"
 * Dates: today, tomorrow/tmr, mon..sun, next week, in N days, YYYY-MM-DD, M/D
 * Time: 5pm, 5:30pm, 17:30, "at 5pm"
 * Repeat: every day|week|month|year|weekday|N days|N weeks|<weekday>
 * Reminder: remind (at due time), remind 30m, remind 2h, remind 1d
 * Priority: !1 (high) !2 !3 or !high !med !low. #list, @tag.
 */
export function parseQuickAdd(input: string, now = new Date()): Parsed {
  let s = ` ${input} `;
  const t = today(now);
  const out: Parsed = { title: "", due: null, due_time: null, priority: 0, tags: [], list: null, repeat: null, remind: null };
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
    const m = s.match(re);
    if (!m) return false;
    fn(m);
    s = s.replace(re, " ");
    return true;
  };

  take(/\s!(1|2|3|high|med|medium|low)(?=\s)/i, (m) => {
    const v = m[1].toLowerCase();
    out.priority = v === "1" || v === "high" ? 3 : v === "2" || v.startsWith("med") ? 2 : 1;
  });
  for (let m; (m = s.match(/\s#([^\s#@!]+)(?=\s)/)); ) {
    out.list = m[1].replace(/_/g, " ");
    s = s.replace(m[0], " ");
  }
  for (let m; (m = s.match(/\s@([^\s#@!]+)(?=\s)/)); ) {
    out.tags.push(m[1]);
    s = s.replace(m[0], " ");
  }

  take(/\sremind(?:\s+me)?(?:\s+(\d+)\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?))?(?:\s+before)?(?=\s)/i, (m) => {
    const n = Number(m[1] ?? 0), u = (m[2] ?? "m")[0].toLowerCase();
    out.remind = Math.min(1440, n * (u === "h" ? 60 : u === "d" ? 1440 : 1));
  });

  // Repeat first so "every monday" is not read as a plain date.
  const rep = (r: string, due?: string) => {
    out.repeat = r;
    if (due && !out.due) out.due = due;
  };
  take(/\severy\s+weekday(?=\s)/i, () => rep("x1", nextWeekdayOrToday(t)));
  take(/\severy\s+(?:(\d+)\s+)?(day|week|month|year)s?(?=\s)/i, (m) => rep(m[2][0].toLowerCase() + (m[1] ?? 1), t));
  take(/\s(daily|weekly|monthly|yearly)(?=\s)/i, (m) => rep({ daily: "d1", weekly: "w1", monthly: "m1", yearly: "y1" }[m[1].toLowerCase() as "daily"], t));
  take(new RegExp(`\\severy\\s+${WD}(?=\\s)`, "i"), (m) => rep("w1", nextWeekday(t, dayIndex(m[1]) )));

  // Time
  take(/\s(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?=\s)/i, (m) => {
    let h = Number(m[1]) % 12;
    if (m[3].toLowerCase() === "pm") h += 12;
    out.due_time = `${pad(h)}:${m[2] ?? "00"}`;
  }) ||
    take(/\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/i, (m) => {
      out.due_time = `${pad(Number(m[1]))}:${m[2]}`;
    });

  // Date (only if a repeat did not already set one)
  const setDue = (d: string) => { out.due = d; };
  take(/\s(\d{4})-(\d{2})-(\d{2})(?=\s)/, (m) => setDue(`${m[1]}-${m[2]}-${m[3]}`)) ||
    take(/\s(today|tonight)(?=\s)/i, () => setDue(t)) ||
    take(/\s(tomorrow|tmr|tmrw)(?=\s)/i, () => setDue(addDays(t, 1))) ||
    take(/\snext\s+week(?=\s)/i, () => setDue(nextWeekday(t, 1))) ||
    take(/\sin\s+(\d+)\s+(day|week)s?(?=\s)/i, (m) => setDue(addDays(t, Number(m[1]) * (m[2].toLowerCase() === "week" ? 7 : 1)))) ||
    take(new RegExp(`\\s(?:on\\s+|next\\s+)?${WD}(?=\\s)`, "i"), (m) => setDue(nextWeekday(t, dayIndex(m[1])))) ||
    take(/\s(\d{1,2})\/(\d{1,2})(?=\s)/, (m) => {
      const mo = Number(m[1]), da = Number(m[2]);
      if (mo < 1 || mo > 12 || da < 1 || da > 31) { s = s.replace(" ", ` ${m[0].trim()} `); return; }
      let d = ymd(new Date(now.getFullYear(), mo - 1, da));
      if (d < t) d = ymd(new Date(now.getFullYear() + 1, mo - 1, da));
      setDue(d);
    });

  if (out.due_time && !out.due) out.due = t;
  if (out.remind != null && !out.due) out.due = t;
  out.title = s.replace(/\s+/g, " ").trim();
  return out;
}

function nextWeekdayOrToday(t: string) {
  const dow = parseYmd(t).getDay();
  return dow === 0 || dow === 6 ? nextWeekday(t, 1) : t;
}
