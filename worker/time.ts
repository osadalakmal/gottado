/** Offset (ms) of `tz` from UTC at the given instant. */
export function tzOffsetMs(epoch: number, tz: string) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(new Date(epoch))) p[x.type] = x.value;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(epoch / 1000) * 1000;
}

/** Wall-clock date ("YYYY-MM-DD") and time ("HH:MM") in `tz` to a UTC epoch. Falls back to UTC for an unknown zone. */
export function zonedToEpoch(date: string, time: string, tz: string) {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  try {
    // Two passes settle the offset when the guess lands on the other side of a DST change.
    const first = guess - tzOffsetMs(guess, tz);
    return guess - tzOffsetMs(first, tz);
  } catch {
    return guess;
  }
}

export const DEFAULT_REMINDER_TIME = "09:00";
export const GRACE_MS = 12 * 3600 * 1000;

export type Remindable = { due: string; due_time: string | null; remind: number; reminded: string | null };

export const reminderKey = (t: Pick<Remindable, "due" | "due_time" | "remind">) => `${t.due}|${t.due_time ?? ""}|${t.remind}`;

export function reminderFireAt(t: Remindable, tz: string) {
  return zonedToEpoch(t.due, t.due_time ?? DEFAULT_REMINDER_TIME, tz) - t.remind * 60_000;
}

/** True when the reminder is due now, has not fired for this due/remind combination, and is not stale. */
export function shouldFire(t: Remindable, tz: string, now: number) {
  if (t.reminded === reminderKey(t)) return false;
  const at = reminderFireAt(t, tz);
  return now >= at && now - at < GRACE_MS;
}
