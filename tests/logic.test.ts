import { describe, it, expect } from "vitest";
import { parseQuickAdd } from "../src/parse";
import { nextDue, nextAfter, describeRepeat } from "../src/recur";
import { addMonths } from "../src/dates";

// Wed 2026-12-30, local time
const NOW = new Date(2026, 11, 30, 9, 0);

describe("parseQuickAdd", () => {
  it("leaves plain text alone", () => {
    const p = parseQuickAdd("Buy milk", NOW);
    expect(p).toMatchObject({ title: "Buy milk", due: null, priority: 0, tags: [], list: null });
  });
  it("parses date, time, list, tag, priority", () => {
    const p = parseQuickAdd("Pay rent tomorrow 5pm #Home @bills !1", NOW);
    expect(p).toMatchObject({ title: "Pay rent", due: "2026-12-31", due_time: "17:00", list: "Home", tags: ["bills"], priority: 3 });
  });
  it("parses weekday names as the next occurrence", () => {
    expect(parseQuickAdd("Gym on friday", NOW).due).toBe("2027-01-01");
    expect(parseQuickAdd("Gym wednesday", NOW).due).toBe("2027-01-06");
  });
  it("parses in N days and M/D", () => {
    expect(parseQuickAdd("x in 3 days", NOW).due).toBe("2027-01-02");
    expect(parseQuickAdd("x 1/5", NOW).due).toBe("2027-01-05");
  });
  it("parses repeats", () => {
    expect(parseQuickAdd("Water plants every 2 days", NOW)).toMatchObject({ title: "Water plants", repeat: "d2", due: "2026-12-30" });
    expect(parseQuickAdd("Review every monday", NOW)).toMatchObject({ title: "Review", repeat: "w1", due: "2027-01-04" });
    expect(parseQuickAdd("Standup every weekday 9:30", NOW)).toMatchObject({ repeat: "x1", due_time: "09:30" });
  });
  it("parses reminders", () => {
    expect(parseQuickAdd("Call mom tomorrow 9am remind 30m", NOW)).toMatchObject({ title: "Call mom", remind: 30, due_time: "09:00" });
    expect(parseQuickAdd("Call mom 9am remind 2h before", NOW).remind).toBe(120);
    expect(parseQuickAdd("Call mom 9am remind", NOW).remind).toBe(0);
    expect(parseQuickAdd("Call mom remind 5d", NOW).remind).toBe(1440);
    expect(parseQuickAdd("Reminder to call", NOW)).toMatchObject({ remind: null, title: "Reminder to call" });
  });
  it("handles 12am/12pm", () => {
    expect(parseQuickAdd("a 12am", NOW).due_time).toBe("00:00");
    expect(parseQuickAdd("a 12pm", NOW).due_time).toBe("12:00");
  });
  it("replaces underscores in list names", () => {
    expect(parseQuickAdd("a #side_project", NOW).list).toBe("side project");
  });
  it("does not eat words that merely contain keywords", () => {
    expect(parseQuickAdd("Call Monica", NOW)).toMatchObject({ title: "Call Monica", due: null });
  });
});

describe("recurrence", () => {
  it("advances days/weeks", () => {
    expect(nextDue("2026-12-30", "d2")).toBe("2027-01-01");
    expect(nextDue("2026-12-30", "w1")).toBe("2027-01-06");
  });
  it("clamps month ends", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(nextDue("2027-01-31", "m1")).toBe("2027-02-28");
  });
  it("skips weekends", () => {
    expect(nextDue("2027-01-01", "x1")).toBe("2027-01-04");
  });
  it("lands in the future when overdue", () => {
    expect(nextAfter("2026-12-01", "w1", "2026-12-30")).toBe("2027-01-05");
  });
  it("describes", () => {
    expect(describeRepeat("w2")).toBe("Every 2 weeks");
    expect(describeRepeat("d1")).toBe("Every day");
  });
});
