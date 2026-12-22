import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed, Step } from "@/domain/types";
import { hoursLeft, projectObligations } from "@/engine/progress";
import { captureContext } from "./capture";
import { validateStep } from "./edit";
import { dueReminders } from "./reminders";
import { academicReport, leftText, trackBreakdown } from "./reports";
import { initState, mergeSeed, reduce, toDispatchInput, type AppState } from "./state";
import { weeklyReview } from "./weekly";

// The rule itself is tested in src/engine/progress.test.ts; here, that every
// part of the app uses it. Example seed: algo-guide has steps a1 (90 min) and
// a2 (60 min) for a 12 h estimate; dentist has one step.
const seed = example as Seed;
const T = "2026-12-14";
const at = (date: string, local: string) => new Date(`${date}T${local}:00+02:00`).toISOString();
const step = (s: AppState, id: string) => s.steps.find((x) => x.id === id)!;
const edit = (s: AppState, id: string, patch: Partial<Step>) =>
  reduce(s, { type: "upsertStep", step: { ...step(s, id), ...patch } });
const guide = (s: AppState) =>
  projectObligations(s.obligations, s.steps, s.sessions).find((o) => o.id === "algo-guide")!;
const row = (s: AppState) =>
  academicReport(s, T, { semester: "all", withinDays: null, showClosed: true }).find(
    (r) => r.id === "algo-guide",
  )!;
const work = (s: AppState, stepId: string, date: string, minutes: number, finished: boolean) =>
  reduce(reduce(s, { type: "startSession", stepId, instant: at(date, "11:00") }), {
    type: "endSession",
    instant: at(date, "13:00"),
    today: date,
    minutes,
    finished,
  });

describe("progress across the app", () => {
  it("a block adds logged hours and reduces the time left, not the percentage", () => {
    const before = initState(seed);
    const after = work(before, "a1", T, 60, false);
    expect(row(before)).toMatchObject({ fraction: 0, parts: { done: 0, total: 2 }, loggedHours: 2 });
    expect(row(after)).toMatchObject({ fraction: 0, loggedHours: 3 });
    expect(row(before).leftHours - row(after).leftHours).toBeCloseTo(1);
    // Finishing it moves the percentage: 90 of 150 min of blocks, 7.2 of 12 h.
    const finished = work(before, "a1", T, 60, true);
    expect(row(finished).fraction).toBe(0.5);
    expect(row(finished).leftHours).toBeCloseTo(4.8);
  });

  it("a report row with parts has no time-based expected percentage", () => {
    expect(row(initState(seed)).expectedFraction).toBeUndefined();
    const dentist = trackBreakdown(initState(seed), T, "home").parts[0];
    expect(dentist.parts).toBeUndefined();
    expect(dentist.expectedFraction).toBeDefined();
  });

  it("the dispatcher, capture context and deadline reminder use the time left", () => {
    let s = edit(initState(seed), "a1", { projectedMinutes: 120 });
    s = edit(s, "a2", { projectedMinutes: 60 });
    const input = toDispatchInput(s, { instant: at(T, "12:00"), today: T, minutes: 720 });
    expect(input.obligations.find((o) => o.id === "algo-guide")).toMatchObject({
      estimateHours: 3,
      doneHours: 0,
    });
    expect(captureContext(s, at(T, "12:00"))).toContain("| 0/2 parts · 0%, ~3 h left |");
    expect(captureContext(s, at(T, "12:00"))).toContain("| 0/0.5 h done |");
    // web-app is due 2027-01-15: 10 h over two blocks, the first one finished.
    s = work(s, "w1", T, 30, true);
    const due = dueReminders(s, at("2027-01-15", "13:00"), new Set()).find((r) =>
      r.key.startsWith("due0:web-app"),
    );
    expect(due?.body).toContain("2.7 h estimated left"); // 45 of 165 min of blocks
  });

  it("stored data stays as it is: done hours accumulate, the estimate is untouched", () => {
    const s = work(initState(seed), "a1", T, 60, true);
    expect(s.obligations.find((o) => o.id === "algo-guide")).toMatchObject({
      estimateHours: 12,
      doneHours: 3,
    });
  });

  it("deleting a step keeps its logged hours but not its part", () => {
    let s = work(initState(seed), "a1", T, 60, true);
    s = reduce(s, { type: "upsertStep", step: { ...step(s, "a2"), id: "a3", title: "Third" } });
    s = reduce(s, { type: "deleteStep", id: "a1" });
    expect(guide(s)).toMatchObject({ parts: { done: 0, total: 2 }, loggedHours: 3 });
    expect(hoursLeft(guide(s))).toBeCloseTo(12);
  });

  it("time left never reads as zero while something is open", () => {
    expect(leftText(8.44)).toBe("~8.4 h left");
    expect(leftText(0.01)).toBe("~0.1 h left");
    expect(leftText(0)).toBe("~0 h left");
  });
});

describe("the projected time field", () => {
  it("must be positive when given", () => {
    const s = initState(seed);
    const errors = (projectedMinutes?: number) => validateStep(s, { ...step(s, "a1"), projectedMinutes });
    expect(errors()).toEqual([]);
    expect(errors(0.5)).toEqual([]);
    for (const bad of [0, -5, NaN, Infinity]) expect(errors(bad)).toHaveLength(1);
    expect(edit(s, "a1", { projectedMinutes: -5 })).toBe(s);
  });

  it("can be set and cleared; an older action without it replays", () => {
    let s = edit(initState(seed), "a1", { projectedMinutes: 300 });
    expect(guide(s).estimateHours * 60).toBeCloseTo(300 + 60 * (720 / 150));
    s = edit(s, "a1", { projectedMinutes: undefined });
    expect(guide(s).estimateHours).toBeCloseTo(12);
    const old = { ...step(s, "a1") };
    delete old.projectedMinutes;
    expect(guide(reduce(s, { type: "upsertStep", step: old })).estimateHours).toBeCloseTo(12);
  });

  it("follows the seed until the step is edited in the app, then the app owns it", () => {
    const withTime = (n: number): Seed => ({
      ...seed,
      steps: seed.steps.map((x) => (x.id === "a1" ? { ...x, projectedMinutes: n } : x)),
    });
    const merged = mergeSeed(initState(seed), withTime(200));
    expect(step(merged, "a1").projectedMinutes).toBe(200);
    const mine = edit(merged, "a1", { projectedMinutes: 90 });
    expect(step(mergeSeed(mine, withTime(400)), "a1").projectedMinutes).toBe(90);
  });
});

describe("weekly progress comes from parts finished that week", () => {
  const review = (s: AppState, id: string) =>
    weeklyReview(s, "2026-12-14", "2026-12-20", at("2026-12-20", "16:00")).worked.find((r) => r.id === id);

  it("with the day it was done", () => {
    const s = work(initState(seed), "a1", "2026-12-15", 60, true);
    expect(review(s, "algo-guide")).toMatchObject({
      minutes: 60,
      progress: { doneThisWeek: 1, done: 1, total: 2 },
    });
  });

  it("without it, the part counts as finished before the week; the hours still show", () => {
    const s = work(initState(seed), "a1", "2026-12-15", 60, true);
    const old = { ...s, steps: s.steps.map((x) => ({ ...x, doneOn: undefined })) };
    expect(review(old, "algo-guide")).toMatchObject({ minutes: 60, progress: { doneThisWeek: 0, done: 1 } });
  });

  it("an only step without the day still counts by its finished block, as before", () => {
    const s = work(initState(seed), "d1", "2026-12-15", 10, true);
    const old = { ...s, steps: s.steps.map((x) => ({ ...x, doneOn: undefined })) };
    expect(review(old, "dentist")).toMatchObject({ progress: { doneThisWeek: 1, done: 1 } });
  });
});
