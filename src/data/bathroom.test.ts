import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Routine, Seed } from "@/domain/types";
import { parseClock } from "@/engine/time";
import { dispatch as rank } from "@/engine/dispatch";
import { bathroomSteps, firstTask, progressOf, setUpBathroom } from "./bathroom";
import { toProposals } from "./capture";
import { checklistFor, nextOrder } from "./checklist";
import { dueReminders } from "./reminders";
import { routineReport } from "./reports";
import { initState, reduce, toDispatchInput, type AppState } from "./state";

// Example seed: Athens (UTC+2 in December), three routines r1–r3. Today is Monday 2026-12-14.
const seed = example as Seed;
const T = "2026-12-14";
const at = (local: string, d = T) => new Date(`${d}T${local}:00+02:00`).toISOString();
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}`;
const upsert = (s: AppState, routine: Routine) => reduce(s, { type: "upsertMyRoutine", routine });
const titles = (s: AppState) => bathroomSteps(s).map((r) => r.title);
const setUp = (s: AppState, today = T) => reduce(s, setUpBathroom(s, today));

/** Tracking since the 7th: every seed routine done every day up to yesterday. */
function tracked(): AppState {
  const s = initState(seed);
  const log: Record<string, string[]> = {};
  for (let n = 7; n <= 13; n++) log[day(n)] = s.routines.map((r) => r.id);
  return { ...s, routineLog: log };
}
const row = (s: AppState, id: string, today = T) => routineReport(s, today).rows.find((r) => r.id === id)!;
const pctOn = (s: AppState, date: string) => routineReport(s, T).daily.find((d) => d.date === date)!.pct;
const cellOn = (s: AppState, id: string, date: string) =>
  row(s, id).cells.find((c) => c.date === date)!.state;

describe("addedOn", () => {
  const item: Routine = { id: "n", title: "Stretch", order: 9, addedOn: day(12) };

  it("days before it are not expected: percentage, rows and miss streak", () => {
    const s = upsert(tracked(), item);
    expect(pctOn(s, day(11))).toBe(1);
    expect(pctOn(s, day(12))).toBeCloseTo(3 / 4);
    expect(cellOn(s, "n", day(11))).toBe("none");
    expect(cellOn(s, "n", day(12))).toBe("missed");
    expect(row(s, "n")).toMatchObject({ missStreak: 2, last7: { done: 0, expected: 2 } });
  });

  it("an item added today has no misses and no alert", () => {
    const s = upsert(tracked(), { ...item, addedOn: T });
    expect(row(s, "n")).toMatchObject({ missStreak: 0, last7: { expected: 0 }, alert: undefined });
    expect(routineReport(s, T).last7Pct).toBe(1);
    expect(checklistFor(s, T).map((r) => r.id)).toContain("n");
  });

  it("editing keeps the original, whatever the edit says", () => {
    let s = upsert(tracked(), item);
    s = upsert(s, { ...item, title: "Stretch more", addedOn: T });
    expect(s.myRoutines).toEqual([{ ...item, title: "Stretch more" }]);
    s = upsert(s, { id: "n", title: "Stretch", order: 9 });
    expect(s.myRoutines![0].addedOn).toBe(day(12));
  });

  it("older items without it behave as before, also after an edit", () => {
    const old: Routine = { id: "o", title: "Old", order: 9 };
    let s = upsert(tracked(), old);
    expect(row(s, "o")).toMatchObject({ missStreak: 7, alert: "missed 7 days in a row" });
    s = upsert(s, { ...old, title: "Renamed", addedOn: T });
    expect(s.myRoutines![0]).not.toHaveProperty("addedOn");
    expect(row(s, "o").missStreak).toBe(7);
  });

  it("rejects a malformed date, and quick capture sets it", () => {
    expect(upsert(tracked(), { ...item, addedOn: "yesterday" }).myRoutines).toBeUndefined();
    const [p] = toProposals(
      tracked(),
      [{ kind: "add_checklist_item", title: "Floss", repeat: "daily", date: null, time: null }],
      at("09:00"),
      (x) => `${x}-1`,
    );
    expect(p.actions[0]).toMatchObject({ type: "upsertMyRoutine", routine: { title: "Floss", addedOn: T } });
  });
});

describe("optional items", () => {
  const shower: Routine = { id: "sh", title: "Shower", order: 9, optional: true, addedOn: day(7) };

  it("never missed: no alert, no streak, no lower percentage", () => {
    const s = upsert(tracked(), shower);
    expect(row(s, "sh")).toMatchObject({ missStreak: 0, last7: { done: 0, expected: 0 }, alert: undefined });
    expect(cellOn(s, "sh", day(10))).toBe("skipped");
    expect(cellOn(s, "sh", T)).toBe("open");
    expect(pctOn(s, day(10))).toBe(1);
  });

  it("counted when done", () => {
    let s = upsert(tracked(), shower);
    s = reduce(s, { type: "setRoutine", id: "sh", today: day(10), done: true });
    expect(cellOn(s, "sh", day(10))).toBe("done");
    expect(routineReport(s, T).daily.find((d) => d.date === day(10))).toMatchObject({ done: 4, expected: 4 });
    expect(row(s, "sh")).toMatchObject({ missStreak: 0, last7: { done: 1, expected: 1 } });
  });
});

describe("bathroom steps", () => {
  it("sets up five steps in order, every day, without reminders", () => {
    const s = setUp(tracked());
    expect(titles(s)).toEqual(["Toilet", "Shower", "Wash face and hands", "Brush teeth", "Deodorant"]);
    expect(
      bathroomSteps(s)
        .filter((r) => r.optional)
        .map((r) => r.title),
    ).toEqual(["Shower"]);
    expect(bathroomSteps(s).every((r) => r.addedOn === T && !r.time && !r.date && !r.days)).toBe(true);
    const keys = dueReminders(s, at("12:00"), new Set()).map((r) => r.key);
    expect(keys.filter((k) => k.includes("bathroom"))).toEqual([]);
  });

  it("setting up twice, or on a second device, changes nothing", () => {
    const once = setUp(tracked());
    expect(setUp(once)).toBe(once);
    // The second device made its action before it saw the first one's steps and edits.
    const late = setUpBathroom(tracked(), day(15));
    let edited = upsert(once, { ...bathroomSteps(once)[3], title: "Teeth" });
    edited = reduce(edited, { type: "removeRoutine", id: "bathroom-shower" });
    expect(reduce(edited, late)).toBe(edited);
  });

  it("reorders, and keeps steps it doesn't know about at the end", () => {
    let s = setUp(tracked());
    const ids = bathroomSteps(s).map((r) => r.id);
    s = upsert(s, { id: "x", title: "Floss", order: nextOrder(s), group: "bathroom", addedOn: T });
    const move = { type: "reorderGroup", group: "bathroom", ids: [...ids].reverse() } as const;
    s = reduce(s, move);
    expect(titles(s)).toEqual([
      "Deodorant",
      "Brush teeth",
      "Wash face and hands",
      "Shower",
      "Toilet",
      "Floss",
    ]);
    expect(reduce(s, move)).toEqual(s);
    // The order survives an edit, and other items keep their place.
    s = upsert(s, { ...bathroomSteps(s)[0], title: "Deo" });
    expect(titles(s)[0]).toBe("Deo");
    expect(s.routines).toEqual(tracked().routines);
  });

  it("separates steps that were given the same order on two devices", () => {
    let s = tracked();
    for (const id of ["a", "b", "c"]) s = upsert(s, { id, title: id, order: 5, group: "bathroom" });
    s = reduce(s, { type: "reorderGroup", group: "bathroom", ids: ["c", "a", "b"] });
    expect(titles(s)).toEqual(["c", "a", "b"]);
  });

  it("progress counts required steps only", () => {
    const steps = bathroomSteps(setUp(tracked()));
    const required = steps.filter((r) => !r.optional).map((r) => r.id);
    expect(progressOf(steps, [])).toEqual({ done: 0, total: 4, complete: false });
    expect(progressOf(steps, ["bathroom-shower", ...required.slice(1)])).toMatchObject({
      done: 3,
      complete: false,
    });
    expect(progressOf(steps, required)).toEqual({ done: 4, total: 4, complete: true });
    const onlyOptional = steps.filter((r) => r.optional);
    expect(progressOf(onlyOptional, [])).toMatchObject({ total: 0, complete: false });
    expect(progressOf([], [])).toMatchObject({ complete: false });
  });
});

describe("first task preview", () => {
  const withMed = () =>
    reduce(tracked(), {
      type: "upsertMedication",
      medication: { id: "c", name: "Concerta", dose: "54 mg", focusAnchor: true },
    });
  const rankAt = (s: AppState, local: string) =>
    rank(toDispatchInput(s, { instant: at(local), today: T, minutes: parseClock(local) })).now?.step.title;

  it("uses the dispatcher at the peak 1 start and leaves the state unchanged", () => {
    const s = withMed();
    const before = structuredClone(s);
    const first = firstTask(s, at("09:00"));
    // Planned dose 12:00 + 40 min.
    expect(first).toEqual({ title: rankAt(s, "12:40"), peakAt: at("12:40") });
    // Before the peak only light work is allowed, so this isn't the suggestion for 09:00.
    expect(first!.title).not.toBe(rankAt(s, "09:00"));
    expect(s).toEqual(before);
  });

  it("follows the logged dose", () => {
    const s = reduce(withMed(), { type: "setDoses", ids: ["c"], date: T, at: at("10:00") });
    expect(firstTask(s, at("10:05"))?.peakAt).toBe(at("10:40"));
  });

  it("shows the current suggestion once peak 1 has started", () => {
    const s = withMed();
    expect(firstTask(s, at("12:40"))).toEqual({ title: rankAt(s, "12:40") });
    expect(firstTask(s, at("17:30"))).toEqual({ title: rankAt(s, "17:30") }); // dip
  });

  it("is hidden without a focus plan or a suggestion", () => {
    expect(firstTask(tracked(), at("09:00"))).toBeUndefined();
    expect(firstTask({ ...withMed(), steps: [] }, at("09:00"))).toBeUndefined();
    // Something in the calendar at the peak 1 start: Cadence would suggest nothing then.
    const busy = reduce(withMed(), {
      type: "upsertBusy",
      block: { id: "b", start: at("12:30"), end: at("14:00") },
    });
    expect(firstTask(busy, at("09:00"))).toBeUndefined();
    // A block is already running.
    const s = withMed();
    const running = reduce(s, { type: "startSession", stepId: s.steps[0].id, instant: at("12:45") });
    expect(firstTask(running, at("13:00"))).toBeUndefined();
  });

  it("picks from peak 1's rules when the clocks change that day", () => {
    // Sunday 2026-10-25: Athens goes from UTC+3 to UTC+2 at 04:00.
    const s = withMed();
    const started = { ...s, obligations: s.obligations.map((o) => ({ ...o, startDate: "2026-10-01" })) };
    expect(firstTask(started, "2026-10-25T06:00:00.000Z")?.peakAt).toBeDefined();
  });
});
