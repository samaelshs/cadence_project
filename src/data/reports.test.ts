import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Obligation, Seed } from "@/domain/types";
import {
  academicReport,
  routineReport,
  timeReport,
  trackBreakdown,
  trackingStart,
  waterReport,
} from "./reports";
import { initState, type AppState, type SessionLog } from "./state";

// Today is Monday 2026-12-14. Example routines: r1 water, r2 medication, r3 screens off.
const seed = example as Seed;
const T = "2026-12-14";
const days = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `2026-12-${String(from + i).padStart(2, "0")}`);

function withRoutines(): AppState {
  const s = initState(seed);
  const log: Record<string, string[]> = {};
  for (const d of days(8, 13)) log[d] = ["r1"];
  for (const d of ["2026-12-08", "2026-12-09", "2026-12-10"]) log[d].push("r2");
  for (const d of ["2026-12-08", "2026-12-10", "2026-12-12"]) log[d].push("r3");
  return { ...s, routineLog: log };
}

describe("routine report", () => {
  const r = routineReport(withRoutines(), T);
  const row = (id: string) => r.rows.find((x) => x.id === id)!;

  it("starts counting at the first logged day, never before", () => {
    expect(r.trackingSince).toBe("2026-12-08");
    expect(r.daily.find((d) => d.date === "2026-12-07")?.pct).toBeNull();
    expect(row("r1").cells.find((c) => c.date === "2026-12-07")?.state).toBe("none");
  });

  it("gives each day's share and marks today as open", () => {
    expect(r.daily.find((d) => d.date === "2026-12-11")?.pct).toBeCloseTo(1 / 3);
    expect(r.daily.at(-1)).toMatchObject({ date: T, partial: true });
    expect(row("r2").cells.at(-1)?.state).toBe("open");
  });

  it("raises skip alerts: a streak, or too many misses in a week", () => {
    expect(row("r1").alert).toBeUndefined();
    expect(row("r2").alert).toBe("missed 3 days in a row");
    expect(row("r3")).toMatchObject({ missStreak: 1, last7: { done: 3, expected: 6 } });
    expect(row("r3").alert).toBe("missed 3 of the last 6 days");
  });

  it("doesn't count days a routine isn't scheduled", () => {
    const s = withRoutines();
    // Medication only on weekdays (Mon–Fri): the weekend gap isn't a miss.
    const weekdaysOnly = {
      ...s,
      routines: s.routines.map((x) => (x.id === "r2" ? { ...x, days: [1, 2, 3, 4, 5] } : x)),
      routineLog: { ...s.routineLog, "2026-12-11": [...s.routineLog["2026-12-11"], "r2"] },
    };
    const row2 = routineReport(weekdaysOnly, T).rows.find((x) => x.id === "r2")!;
    expect(row2.missStreak).toBe(0); // Fri done, Sat/Sun not scheduled
    expect(row2.cells.find((c) => c.date === "2026-12-13")?.state).toBe("none");
  });

  it("averages complete days for this week and the week before", () => {
    expect(r.last7Pct).toBeCloseTo((1 + 2 / 3 + 1 + 1 / 3 + 2 / 3 + 1 / 3) / 6);
    expect(r.prev7Pct).toBeNull();
  });
});

const session = (date: string, trackId: string, minutes: number): SessionLog => ({
  stepId: "x",
  trackId,
  startedAt: `${date}T10:00:00+02:00`,
  endedAt: `${date}T12:00:00+02:00`,
  minutes,
  finished: false,
});

describe("time report", () => {
  it("sums this week per track and compares with earlier weeks", () => {
    const s = {
      ...initState(seed),
      sessions: [
        session("2026-11-20", "web", 120),
        session("2026-12-09", "algo", 90),
        session("2026-12-14", "algo", 30),
      ],
    };
    const r = timeReport(s, T);
    const algo = r.tracks.find((t) => t.trackId === "algo")!;
    const web = r.tracks.find((t) => t.trackId === "web")!;
    expect(algo).toMatchObject({ weekMinutes: 120, sessions: 2 });
    // 120 min over the 18 tracked days from Nov 20 to Dec 7, per 7 days.
    expect(web.avgWeekMinutes).toBe(47);
    expect(r.totalWeekMinutes).toBe(120);
  });

  it("has no average without a week of history", () => {
    const s = { ...initState(seed), sessions: [session("2026-12-13", "algo", 60)] };
    expect(timeReport(s, T).tracks[0].avgWeekMinutes).toBeNull();
  });
});

describe("water report", () => {
  it("totals water days, counts days on target and nudge answers", () => {
    const at = (d: string, t: string) => new Date(`${d}T${t}:00+02:00`).toISOString();
    const s: AppState = {
      ...initState(seed),
      waterLog: [
        { id: "a", at: at("2026-12-12", "10:00"), ml: 2000 },
        { id: "b", at: at("2026-12-13", "10:00"), ml: 500, reminderKey: "water:x" },
        { id: "c", at: at("2026-12-13", "11:00"), ml: 0, reminderKey: "water:y" },
        { id: "d", at: at("2026-12-14", "01:00"), ml: 250 }, // still the 13th's water day
        { id: "e", at: at("2026-12-14", "10:00"), ml: 250 },
      ],
    };
    const r = waterReport(s, at(T, "12:00"));
    expect(r.daily.slice(-3).map((d) => d.ml)).toEqual([2000, 750, 250]);
    expect(r.daily.find((d) => d.date === "2026-12-11")?.ml).toBeNull(); // before tracking
    expect(r).toMatchObject({
      avg7Ml: 1375,
      daysOnTarget: 1,
      completeDays: 2,
      nudges: { drank: 1, skipped: 1 },
    });
  });
});

describe("academic report", () => {
  const ob = (o: Partial<Obligation> & { id: string }): Obligation => ({
    trackId: "algo",
    title: o.id,
    deadlines: [{ kind: "official", date: "2027-01-20" }],
    estimateHours: 10,
    doneHours: 0,
    status: "active",
    startDate: "2026-11-01",
    ...o,
  });
  const s: AppState = {
    ...initState(seed),
    tracks: seed.tracks.map((t) => (t.id === "algo" ? { ...t, semester: "2026-fall" } : t)),
    obligations: [
      ob({ id: "behind", doneHours: 0 }),
      ob({ id: "fine", doneHours: 9 }),
      ob({ id: "huge", estimateHours: 900, doneHours: 0, deadlines: [{ kind: "hard", date: "2026-12-20" }] }),
      ob({ id: "closed", status: "done" }),
      ob({
        id: "other-sem",
        trackId: "home",
        doneHours: 9,
        deadlines: [{ kind: "soft", date: "2027-03-01" }],
      }),
    ],
  };
  const all = { semester: "all", withinDays: null, showClosed: false };

  it("labels each obligation and sorts by deadline", () => {
    const feasible = { ...s, obligations: s.obligations.filter((o) => o.id !== "huge") };
    // "behind": 54 % of its time gone and ~5 h behind pace → red.
    expect(academicReport(feasible, T, all).map((r) => [r.id, r.status])).toEqual([
      ["behind", "at-risk"],
      ["fine", "on-track"],
      ["other-sem", "on-track"],
    ]);
    // Colour is about each item's own pace: an impossible item elsewhere in
    // the plan no longer turns everything red (the header says "over capacity").
    const rows = academicReport(s, T, all);
    expect(rows[0]).toMatchObject({ id: "huge", status: "at-risk" });
    expect(rows.find((r) => r.id === "fine")?.status).toBe("on-track");
    const behind = rows.find((r) => r.id === "behind")!;
    expect(behind.expectedFraction).toBeGreaterThan(0.3);
    expect(behind.deadline?.daysLeft).toBe(37);
  });

  it("filters by semester, by deadline window, and hides closed ones", () => {
    expect(academicReport(s, T, { ...all, semester: "2026-fall" }).map((r) => r.id)).not.toContain(
      "other-sem",
    );
    expect(academicReport(s, T, { ...all, semester: "none" }).map((r) => r.id)).toEqual(["other-sem"]);
    expect(academicReport(s, T, { ...all, withinDays: 14 }).map((r) => r.id)).toEqual(["huge"]);
    expect(academicReport(s, T, { ...all, showClosed: true }).map((r) => r.id)).toContain("closed");
  });

  it("orange when over 2 h behind, yellow only after a quarter of the time, done at 100 %", () => {
    // 60 days, 10 days gone (17 %): 3 h behind is orange, 1.8 h is not yet yellow.
    const young = (doneHours: number, estimateHours: number) =>
      ob({ id: "y", doneHours, estimateHours, startDate: "2026-12-04", deadlines: [{ kind: "soft", date: "2027-02-02" }] });
    const st = (o: Obligation) => academicReport({ ...s, obligations: [o] }, T, all)[0].status;
    expect(st(young(0, 18))).toBe("behind");
    expect(st(young(0, 11))).toBe("on-track");
    // 54 % gone: 1.8 h behind is yellow… (5 h estimate, expected ~2.7, done 0.9)
    expect(st(ob({ id: "m", estimateHours: 5, doneHours: 0.9 }))).toBe("slipping");
    // …and complete is done, however the dates look.
    expect(st(ob({ id: "c", estimateHours: 5, doneHours: 5 }))).toBe("done");
  });

  it("a paused obligation with no estimate is paused, not done", () => {
    const paused = { ...s, obligations: [ob({ id: "frozen", status: "paused", estimateHours: 0 })] };
    expect(academicReport(paused, T, all)[0]).toMatchObject({ status: "paused", fraction: 0 });
  });

  it("tracking starts at the first activity", () => {
    expect(trackingStart(initState(seed), T)).toBe(T);
  });
});

describe("track breakdown", () => {
  it("splits a track into parts weighted by hours, with steps", () => {
    const base = initState(example as Seed);
    const algo = base.obligations.find((o) => o.id === "algo-guide")!;
    const extra: Obligation = {
      ...algo,
      id: "algo-exam",
      title: "Exam prep",
      estimateHours: 4,
      doneHours: 4,
      deadlines: [],
    };
    const s: AppState = { ...base, obligations: [...base.obligations, extra] };
    const b = trackBreakdown(s, "2026-12-14", "algo");
    expect(b.parts.map((p) => p.id).sort()).toEqual(["algo-exam", "algo-guide"]);
    // The guide has 0 of 2 parts done (12 h projected), the exam prep is complete (4 h).
    expect(b.fraction).toBeCloseTo(4 / 16);
    expect(b.leftHours).toBeCloseTo(12);
    expect(b.loggedHours).toBe(6);
    expect(b.parts.find((p) => p.id === "algo-exam")!.status).toBe("done");
    const guide = b.parts.find((p) => p.id === "algo-guide")!;
    expect(guide.steps.length).toBe(s.steps.filter((x) => x.obligationId === "algo-guide").length);
    expect(trackBreakdown(s, "2026-12-14", "nope").parts).toEqual([]);
  });
});
