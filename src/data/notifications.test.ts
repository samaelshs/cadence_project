import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { isResolved } from "./notifications";
import { dueReminders } from "./reminders";
import { initState, reduce, type AppState } from "./state";

// Example seed: Athens (UTC+2 in December). 2026-12-14 is a Monday.
const seed = example as Seed;
const at = (date: string, local: string) => new Date(`${date}T${local}:00+02:00`).toISOString();
const D = "2026-12-14";

const withMeds = () =>
  ["concerta", "omega"].reduce(
    (s, id) => reduce(s, { type: "upsertMedication", medication: { id, name: id, time: "09:00" } }),
    initState(seed),
  );
const take = (s: AppState, ids: string[], date = D) =>
  reduce(s, { type: "setDoses", ids, date, at: at(date, "09:30") });
const drink = (s: AppState, local: string, ml = 250) =>
  reduce(s, { type: "logWater", entry: { id: `w-${local}`, at: at(D, local), ml } });

describe("hydration notifications", () => {
  const n = { key: `water:${D}:360:1`, sentAt: at(D, "10:00"), water: { key: `water:${D}:360:1` } };

  it("are resolved by a glass logged after they were sent, not before", () => {
    const s = initState(seed);
    expect(isResolved(n, drink(s, "09:50"))).toBe(false);
    expect(isResolved(n, drink(s, "10:05"))).toBe(true);
  });

  it("count a skip as an answer", () => {
    expect(isResolved(n, drink(initState(seed), "10:05", 0))).toBe(true);
  });

  it("stay open without a sentAt", () => {
    const s = drink(initState(seed), "10:05");
    expect(isResolved({ water: n.water }, s)).toBe(false);
    expect(isResolved({ ...n, sentAt: "not a date" }, s)).toBe(false);
  });
});

describe("medication notifications", () => {
  const timed = {
    key: `med:${D}:09:00:0`,
    sentAt: at(D, "09:00"),
    dose: { ids: ["concerta", "omega"], date: D },
  };
  const focus = { key: `focus-dose:${D}:0`, sentAt: at(D, "09:00"), dose: { ids: ["concerta"], date: D } };

  it("are resolved only once every dose they cover is taken", () => {
    const some = take(withMeds(), ["concerta"]);
    expect(isResolved(timed, some)).toBe(false);
    expect(isResolved(focus, some)).toBe(true);
    expect(isResolved(timed, take(some, ["omega"]))).toBe(true);
  });

  it("don't count a dose taken on another date", () => {
    const s = take(withMeds(), ["concerta", "omega"], "2026-12-13");
    expect(isResolved(timed, s)).toBe(false);
  });

  it("stay open without plain ids and date (sent before this change)", () => {
    const s = take(withMeds(), ["concerta", "omega"]);
    expect(isResolved({ key: timed.key, dose: { token: "x" } }, s)).toBe(false);
    expect(isResolved({ dose: { ids: [], date: D } }, s)).toBe(false);
    expect(isResolved({ dose: { ids: ["concerta"] } }, s)).toBe(false);
  });
});

describe("block overrun notifications", () => {
  const step = seed.steps[0].id;
  const startedAt = at(D, "10:00");
  const running = reduce(initState(seed), { type: "startSession", stepId: step, instant: startedAt });
  const n = { key: `overrun0:${startedAt}`, sentAt: at(D, "11:00"), overrun: { startedAt } };

  it("stay open while the same block is running", () => {
    expect(isResolved(n, running)).toBe(false);
  });

  it("are resolved once the block is closed, or a different one is running", () => {
    expect(isResolved(n, reduce(running, { type: "cancelSession" }))).toBe(true);
    const other = reduce(reduce(running, { type: "cancelSession" }), {
      type: "startSession",
      stepId: step,
      instant: at(D, "12:00"),
    });
    expect(isResolved(n, other)).toBe(true);
  });

  it("carry the block's start in the reminder", () => {
    const due = dueReminders(running, at(D, "14:00"), new Set());
    expect(due.find((r) => r.key.startsWith("overrun"))?.overrun).toEqual({ startedAt });
  });

  it("stay open without a startedAt", () => {
    expect(isResolved({ overrun: {} }, reduce(running, { type: "cancelSession" }))).toBe(false);
  });
});

describe("combined notifications", () => {
  const evening = { key: `evening:${D}`, sentAt: at(D, "20:00"), dose: { ids: ["concerta", "omega"], date: D } };

  it("the evening check closes once its doses are logged, unless it lists an appointment", () => {
    const done = take(withMeds(), ["concerta", "omega"]);
    expect(isResolved(evening, withMeds())).toBe(false);
    expect(isResolved(evening, done)).toBe(true);
    expect(isResolved({ ...evening, rest: "Tomorrow 10:00: Dr. Test." }, done)).toBe(false);
    expect(isResolved({ key: evening.key, sentAt: evening.sentAt }, done)).toBe(false); // appointments only
  });

  it("deadlines close once every obligation is finished or not active", () => {
    const n = { key: `deadlines:${D}`, deadlines: { ids: ["web-app", "algo-guide"] } };
    const set = (s: AppState, ids: string[]) => ({
      ...s,
      obligations: s.obligations.map((o) => (ids.includes(o.id) ? { ...o, status: "done" as const } : o)),
    });
    const s = initState(seed);
    expect(isResolved(n, set(s, ["web-app"]))).toBe(false);
    expect(isResolved(n, set(s, ["web-app", "algo-guide"]))).toBe(true);
    expect(isResolved({ deadlines: { ids: ["unknown"] } }, s)).toBe(false);
    expect(isResolved({ deadlines: { ids: [] } }, s)).toBe(false);
  });

  it("the summary card is never closed", () => {
    expect(isResolved({ url: "/", sentAt: at(D, "10:00") }, take(withMeds(), ["concerta", "omega"]))).toBe(false);
  });
});

describe("other notifications", () => {
  it("are never resolved: unknown kinds, missing or odd data", () => {
    const s = initState(seed);
    expect(isResolved({ key: "weekly:2026-12-14", sentAt: at(D, "16:00"), url: "/?review=week" }, s)).toBe(
      false,
    );
    expect(isResolved({ key: "routine:r1:2026-12-14" }, s)).toBe(false);
    expect(isResolved(undefined, s)).toBe(false);
    expect(isResolved(null, s)).toBe(false);
    expect(isResolved("water", s)).toBe(false);
  });
});
