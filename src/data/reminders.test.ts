import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Deadline, Seed } from "@/domain/types";
import { localToISO } from "./appointments";
import type { Medication } from "./meds";
import { dueReminders, type Reminder } from "./reminders";
import { initState, reduce, type AppState } from "./state";

// Example seed windows (Athens, UTC+2 in December): warm-up 08–10, peak 10–14,
// dip 14–16, afternoon 16–20, evening 20–23, rest 23–08.
// Routines: water 08:00, medication 08:30, screens off 23:00.
const seed = example as Seed;
const at = (local: string) => new Date(`2026-12-14T${local}:00+02:00`).toISOString();
const keys = (s: AppState, local: string, sent: string[] = []) =>
  dueReminders(s, at(local), new Set(sent)).map((r) => r.key);

describe("reminders", () => {
  it("sends nothing during quiet hours", () => {
    expect(keys(initState(seed), "02:00")).toEqual([]);
  });

  it("announces the focus window with the first action", () => {
    const s = initState(seed);
    const r = dueReminders(s, at("10:05"), new Set());
    const w = r.find((x) => x.key === "window:peak1:2026-12-14")!;
    expect(w.title).toMatch(/^peak starts: /);
    expect(w.body).toMatch(/^First action: /);
    expect(keys(s, "10:30")).not.toContain("window:peak1:2026-12-14"); // too late in the window
  });

  it("escalates a block that runs over (hyperfocus guard)", () => {
    // a1 is planned for 90 min.
    const s = reduce(initState(seed), { type: "startSession", stepId: "a1", instant: at("10:00") });
    expect(keys(s, "11:35")).not.toContain(`overrun0:${at("10:00")}`);
    expect(keys(s, "11:41")).toContain(`overrun0:${at("10:00")}`);
    const late = dueReminders(s, at("12:11"), new Set([`overrun0:${at("10:00")}`]));
    expect(late[0].key).toBe(`overrun1:${at("10:00")}`);
    expect(late[0].urgent).toBe(true);
  });
});

// ---------------------------------------------------------------- ADR 0021

const DAY = "2026-12-14"; // a Monday
const on = (d: string, hm: string) => localToISO(d, hm, "Europe/Athens");
const addMed = (s: AppState, m: Medication) => reduce(s, { type: "upsertMedication", medication: m });
const take = (s: AppState, id: string, d: string, hm: string) =>
  reduce(s, { type: "setDoses", ids: [id], date: d, at: on(d, hm) });
const withDeadlines = (s: AppState, id: string, deadlines: Deadline[]): AppState => ({
  ...s,
  obligations: s.obligations.map((o) => (o.id === id ? { ...o, deadlines } : o)),
});

/** Every tick of a day, logging what was sent as the server does. `after` may answer what arrived. */
function simulate(
  start: AppState,
  date: string,
  after: (s: AppState, sent: Reminder[], instant: string) => AppState = (s) => s,
) {
  let s = start;
  const log = new Set<string>();
  const ticks: { hm: string; sent: Reminder[] }[] = [];
  for (let m = 0; m < 1440; m += 15) {
    const hm = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const instant = on(date, hm);
    const sent = dueReminders(s, instant, log);
    sent.forEach((r) => log.add(r.key));
    ticks.push({ hm, sent });
    s = after(s, sent, instant);
  }
  const times = (prefix: string) =>
    ticks.filter((t) => t.sent.some((r) => r.key.startsWith(prefix))).map((t) => t.hm);
  return { ticks, times, all: ticks.flatMap((t) => t.sent) };
}

/** A crowded, invented day: everything around noon. */
function busyDay() {
  let s = initState(seed);
  s = addMed(s, { id: "focus", name: "Focusin", focusAnchor: true, time: "12:00" });
  s = addMed(s, { id: "strict", name: "Punctualol", time: "12:00", strict: true });
  s = addMed(s, { id: "loose", name: "Whenever", time: "12:00" });
  s = addMed(s, { id: "opt", name: "Maybe", time: "12:00", optional: true });
  s = reduce(s, { type: "upsertTodo", todo: { id: "t", title: "Call", date: DAY, time: "12:00", done: false } });
  s = reduce(s, { type: "upsertTodo", todo: { id: "u", title: "Untimed", date: DAY, done: false } });
  s = reduce(s, {
    type: "upsertDoctor",
    doctor: { id: "d", name: "Dr. Test", durationMinutes: 30, travelMinutes: 15, prep: [] },
  });
  for (const [id, date, hm] of [
    ["today", DAY, "15:00"],
    ["next", "2026-12-15", "10:00"],
  ])
    s = reduce(s, {
      type: "upsertAppointment",
      appointment: {
        id,
        doctorId: "d",
        start: on(date, hm),
        durationMinutes: 30,
        travelMinutes: 15,
        prep: [
          { id: "p1", text: "bring results", done: false },
          { id: "p2", text: "already packed", done: true },
        ],
        status: "planned",
      },
    });
  return withDeadlines(s, "web-app", [{ kind: "official", date: DAY }]);
}

const answer = (s: AppState, sent: Reminder[], instant: string) =>
  sent.reduce((x, r) => {
    if (r.water)
      return reduce(x, { type: "logWater", entry: { id: r.key, at: instant, ml: 250, reminderKey: r.key } });
    if (r.dose) return reduce(x, { type: "setDoses", ids: r.dose.ids, date: r.dose.date, at: instant });
    if (r.key.startsWith("todo:t:")) return reduce(x, { type: "setTodoDone", id: "t", done: true });
    return x;
  }, s);

describe("a full day of ticks", () => {
  for (const [name, after] of [
    ["ignored", undefined],
    ["answered", answer],
  ] as const) {
    it(`${name}: one sound per tick at most, the top one; nothing for the checklist or while asleep`, () => {
      const { ticks, all } = simulate(busyDay(), DAY, after);
      for (const { hm, sent } of ticks) {
        const loud = sent.filter((r) => !r.silent);
        expect(loud.length, hm).toBeLessThanOrEqual(1);
        if (loud.length) expect(sent[0], hm).toBe(loud[0]);
        if (hm < "08:00") expect(sent, hm).toEqual([]);
      }
      expect(new Set(all.map((r) => r.key)).size).toBe(all.length);
      for (const r of seed.routines) expect(all.some((x) => x.title.includes(r.title))).toBe(false);
      const kinds = new Set(all.map((r) => r.key.split(":")[0]));
      for (const old of ["routine", "todos", "chase", "overcap", "weekly", "med-eve", "appt-eve"])
        expect(kinds).not.toContain(old);
    });
  }

  it("sends everything due in the same tick, in priority order", () => {
    const noon = simulate(busyDay(), DAY).ticks.find((t) => t.hm === "12:00")!.sent;
    expect(noon.map((r) => [r.key.split(":")[0], !!r.silent])).toEqual([
      ["focus-dose", false],
      ["med", true],
      ["todo", true],
      ["water", true],
    ]);
  });

  it("repeats a strict dose until it's logged", () => {
    expect(simulate(busyDay(), DAY).times("med:")).toEqual(["12:00", "13:00", "14:00", "15:00", "16:00", "17:00"]);
    expect(simulate(busyDay(), DAY, answer).times("med:")).toEqual(["12:00"]);
  });
});

describe("deadlines", () => {
  const s0 = initState(seed);
  const due = (s: AppState, d: string) => simulate(s, d).all.filter((r) => r.key.startsWith("deadlines:"));

  it("ping 2 days before, 1 day before and on the day, from 11:00, never earlier", () => {
    const s = withDeadlines(s0, "web-app", [{ kind: "hard", date: "2026-12-17" }]);
    expect(due(s, "2026-12-14")).toEqual([]);
    expect(due(s, "2026-12-15")).toMatchObject([{ title: "Group web app: hard deadline in 2 days" }]);
    expect(due(s, "2026-12-16")).toMatchObject([{ title: "Group web app: hard deadline tomorrow" }]);
    expect(due(s, "2026-12-17")).toMatchObject([{ title: "Group web app: hard deadline today", urgent: true }]);
    expect(due(s, "2026-12-18")).toEqual([]);
    expect(simulate(s, "2026-12-16").times("deadlines:")).toEqual(["11:00"]);
  });

  it("are combined into one", () => {
    let s = withDeadlines(s0, "web-app", [{ kind: "official", date: "2026-12-16", label: "portal" }]);
    s = withDeadlines(s, "algo-guide", [{ kind: "hard", date: DAY }]);
    const [r, ...more] = due(s, DAY);
    expect(more).toEqual([]);
    expect(r.title).toBe("2 deadlines close, the first today");
    expect(r.body.split("\n")[0]).toContain("Algorithms revision: hard, today");
    expect(r.body.split("\n")[1]).toMatch(/^Group web app: official, in 2 days, .* \(portal\)$/);
    expect(r.deadlines?.ids).toEqual(["algo-guide", "web-app"]);
  });

  it("skip personal and soft ones, and work that's finished or not active", () => {
    for (const kind of ["personal", "soft"] as const)
      expect(due(withDeadlines(s0, "web-app", [{ kind, date: DAY }]), DAY)).toEqual([]);
    const s = withDeadlines(s0, "web-app", [{ kind: "official", date: DAY }]);
    const finished = { ...s, steps: s.steps.map((x) => ({ ...x, status: "done" as const })) };
    expect(due(finished, DAY)).toEqual([]);
    for (const status of ["paused", "done", "dropped"] as const)
      expect(due({ ...s, obligations: s.obligations.map((o) => ({ ...o, status })) }, DAY)).toEqual([]);
  });
});

describe("peak 1 and the focus dose", () => {
  const s = addMed(initState(seed), { id: "focus", name: "Focusin", focusAnchor: true, time: "12:00" });

  it("waits for the dose, then pings once, at the shifted time", () => {
    expect(simulate(s, DAY).times("window:peak1")).toEqual([]);
    // Taken at 13:20, so peak 1 starts at 14:00.
    const r = simulate(s, DAY, (x, _, instant) => (instant === on(DAY, "13:30") ? take(x, "focus", DAY, "13:20") : x));
    expect(r.times("window:peak1")).toEqual(["14:00"]);
  });

  it("doesn't wait on a day the dose isn't scheduled", () => {
    const weekend = addMed(s, { id: "focus", name: "Focusin", focusAnchor: true, time: "12:00", days: [0, 6] });
    expect(simulate(weekend, DAY).times("window:peak1")).toEqual(["12:45"]);
  });
});

describe("evening check", () => {
  // State saved before `strict` existed looks exactly like this.
  const old = addMed(initState(seed), { id: "loose", name: "Whenever", dose: "1 tablet", time: "12:00", repeatMinutes: 60 });
  const doses = (s: AppState, d: string) => simulate(s, d).ticks.flatMap((t) => t.sent.filter((r) => r.dose).map(() => t.hm));

  it("is the only ping for a dose that isn't strict, and not if it's logged", () => {
    expect(doses(old, DAY)).toEqual(["20:00"]);
    expect(dueReminders(old, on(DAY, "20:00"), new Set())[0]).toMatchObject({
      title: "Evening check",
      body: "Not logged: Whenever (1 tablet).",
      dose: { ids: ["loose"], date: DAY },
    });
    expect(simulate(take(old, "loose", DAY, "19:00"), DAY).times("evening:")).toEqual([]);
  });

  it("leaves out strict, focus and optional medication", () => {
    const r = simulate(busyDay(), DAY).all.find((x) => x.key === `evening:${DAY}`)!;
    expect(r.dose?.ids).toEqual(["loose"]);
    expect(r.body).toBe(
      "Not logged: Whenever.\nTomorrow 10:00: Dr. Test. Leave by 09:45. Prep: bring results.",
    );
    expect(r.rest).toBe("Tomorrow 10:00: Dr. Test. Leave by 09:45. Prep: bring results.");
  });

  it("lists an untimed weekly dose on its day only", () => {
    const s = addMed(initState(seed), { id: "w", name: "Weekly", days: [1] });
    expect(doses(s, "2026-12-13")).toEqual([]);
    expect(doses(s, DAY)).toEqual(["20:00"]);
    expect(doses(s, "2026-12-15")).toEqual([]);
  });

  it("says when a dose is still to come", () => {
    const s = addMed(initState(seed), { id: "late", name: "Bedtime", time: "22:00" });
    expect(dueReminders(s, on(DAY, "20:00"), new Set())[0].body).toBe("Not logged: Bedtime, at 22:00.");
  });
});
