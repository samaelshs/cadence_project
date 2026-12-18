import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { dueReminders } from "./reminders";
import { initState, mergeSeed, reduce, type AppState } from "./state";
import { mondayOf, weeklyReview } from "./weekly";

// Week under review: Monday 2026-12-14 to Sunday 2026-12-20 (Athens, UTC+2).
// Example obligations: algo-guide (steps a1, a2; personal deadline 2027-01-08),
// web-app (w1, w2; official 2027-01-15), dentist (d1; soft 2026-12-20).
const seed = example as Seed;
const SUN = "2026-12-20";
const at = (date: string, local: string) => new Date(`${date}T${local}:00+02:00`).toISOString();

function work(s: AppState, stepId: string, date: string, minutes: number, finished: boolean): AppState {
  const start = at(date, "11:00");
  s = reduce(s, { type: "startSession", stepId, instant: start });
  const end = new Date(Date.parse(start) + minutes * 60_000).toISOString();
  return reduce(s, { type: "endSession", instant: end, today: date, minutes, finished });
}

describe("weekly review", () => {
  it("weeks run Monday to Sunday", () => {
    expect(mondayOf("2026-12-14")).toBe("2026-12-14");
    expect(mondayOf("2026-12-20")).toBe("2026-12-14");
    expect(mondayOf("2026-12-21")).toBe("2026-12-21");
  });

  const s = work(work(initState(seed), "a1", "2026-12-10", 30, false), "w1", "2026-12-15", 60, true);
  const r = weeklyReview(s, "2026-12-14", SUN, at(SUN, "16:00"));

  it("lists what got time this week, with steps finished", () => {
    expect(r.totalMinutes).toBe(60);
    expect(r.sessions).toBe(1);
    expect(r.worked.map((x) => x.id)).toEqual(["web-app"]);
    expect(r.worked[0].progress).toEqual({ kind: "parts", label: "steps", doneThisWeek: 1, done: 1, total: 2 });
    expect(r.partial).toBe(true);
  });

  it("flags a close deadline that got no time, with how long since it was touched", () => {
    expect(r.needsAttention.map((x) => x.id)).toEqual(["dentist", "algo-guide"]);
    const algo = r.needsAttention[1];
    expect(algo.lastTouched).toBe("2026-12-10");
    expect(algo.daysSince).toBe(10);
    expect(r.needsAttention[0].daysSince).toBeUndefined();
  });

  it("lists long-term work that got no time", () => {
    const quiet = weeklyReview(initState(seed), "2026-12-14", SUN, at(SUN, "16:00"));
    expect(quiet.untouched.map((x) => x.id)).toEqual(["web-app"]);
    expect(quiet.untouched[0].longTerm).toBe(true);
  });

  it("counts a part-by-part obligation as long-term whatever its deadline", () => {
    const guide = {
      ...initState(seed),
      obligations: initState(seed).obligations.map((o) => (o.id === "algo-guide" ? { ...o, partsInOrder: true } : o)),
    };
    const q = weeklyReview(guide, "2026-12-14", "2026-12-14", at("2026-12-14", "12:00"));
    expect(q.untouched.find((x) => x.id === "algo-guide")?.progress).toMatchObject({ label: "parts" });
  });

  it("reviews a past week on its own", () => {
    const last = weeklyReview(s, "2026-12-07", SUN, at(SUN, "16:00"));
    expect(last.partial).toBe(false);
    expect(last.worked.map((x) => [x.id, x.minutes])).toEqual([["algo-guide", 30]]);
  });

  it("keeps the day a step was done, also through edits", () => {
    const w1 = s.steps.find((x) => x.id === "w1")!;
    expect(w1.doneOn).toBe("2026-12-15");
    const edited = reduce(s, { type: "upsertStep", step: { ...w1, title: "renamed", doneOn: undefined } });
    expect(edited.steps.find((x) => x.id === "w1")!.doneOn).toBe("2026-12-15");
    const reopened = reduce(s, { type: "upsertStep", step: { ...w1, status: "todo" } });
    expect(reopened.steps.find((x) => x.id === "w1")!.doneOn).toBeUndefined();
  });
});

describe("weekly review notification", () => {
  const keys = (date: string, local: string, sent: string[] = []) =>
    dueReminders(initState(seed), at(date, local), new Set(sent));

  it("goes out once on Sunday from 16:00 and opens the review", () => {
    const r = keys(SUN, "16:10").find((x) => x.key === "weekly:2026-12-14");
    expect(r?.url).toBe("/?review=week");
    expect(keys(SUN, "15:50").some((x) => x.key.startsWith("weekly:"))).toBe(false);
    expect(keys("2026-12-19", "16:10").some((x) => x.key.startsWith("weekly:"))).toBe(false);
    expect(keys(SUN, "17:00", ["weekly:2026-12-14"]).some((x) => x.key.startsWith("weekly:"))).toBe(false);
  });
});

describe("weekly review: blocks on steps that were removed", () => {
  const SUN = "2026-12-20";
  const without = (id: string): Seed => ({ ...seed, steps: seed.steps.filter((x) => x.id !== id) });
  const row = (s: AppState, id: string) =>
    weeklyReview(s, "2026-12-14", SUN, at(SUN, "16:00")).worked.find((r) => r.id === id);

  it("a block keeps its obligation when a seed merge drops the step", () => {
    const s = mergeSeed(work(initState(seed), "a1", "2026-12-15", 45, true), without("a1"));
    expect(s.steps.some((x) => x.id === "a1")).toBe(false);
    expect(row(s, "algo-guide")?.minutes).toBe(45);
  });

  it("an older block without one gets it from the step before the merge removes it", () => {
    const old = work(initState(seed), "a1", "2026-12-15", 45, true);
    const legacy = { ...old, sessions: old.sessions.map((x) => ({ ...x, obligationId: undefined })) };
    expect(row(mergeSeed(legacy, without("a1")), "algo-guide")?.minutes).toBe(45);
  });

  it("a block whose step is already gone still counts in the week's total", () => {
    const old = work(initState(seed), "a1", "2026-12-15", 45, true);
    const orphan = {
      ...old,
      steps: old.steps.filter((x) => x.id !== "a1"),
      sessions: old.sessions.map((x) => ({ ...x, obligationId: undefined })),
    };
    const r = weeklyReview(orphan, "2026-12-14", SUN, at(SUN, "16:00"));
    expect(r.totalMinutes).toBe(45);
    expect(r.unmatchedMinutes).toBe(45);
    expect(r.sessions).toBe(1);
  });
});
