import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Obligation, Seed, Step } from "@/domain/types";
import { projectObligations } from "@/engine/progress";
import { trackBreakdown } from "./reports";
import { initState, type AppState } from "./state";
import { neglectText, trackTile } from "./track-tiles";

// One invented track, "garden" (goal: twice a week), on Monday 2026-12-14, with 4 h of capacity a day.
const T = "2026-12-14";
const track = { id: "garden", name: "Garden", domain: "life", position: 9, quotaPerWeek: 2 } as const;
const base = initState(example as Seed);

/** 10 h, started today, due in 3 weeks: on pace with nothing done. */
const ob = (id: string, patch: Partial<Obligation> = {}): Obligation => ({
  id,
  trackId: "garden",
  title: id,
  deadlines: [{ kind: "personal", date: "2027-01-04" }],
  estimateHours: 10,
  doneHours: 0,
  status: "active",
  startDate: T,
  ...patch,
});
const step = (id: string, obligationId: string, status: Step["status"] = "todo"): Step => ({
  id,
  obligationId,
  title: id,
  firstAction: "Go.",
  load: "medium",
  minutes: 60,
  status,
  blockedBy: [],
  resources: [],
});
const world = (obligations: Obligation[], steps: Step[] = [], touched?: string): AppState => ({
  ...base,
  settings: {
    ...base.settings,
    capacity: { weekday: [4, 4, 4, 4, 4, 4, 4], overrides: {} },
  },
  tracks: [track],
  obligations,
  steps,
  lastTouched: touched ? { garden: touched } : {},
});
const tile = (s: AppState) =>
  trackTile(
    track,
    projectObligations(s.obligations, s.steps, s.sessions),
    s.settings.capacity,
    s.lastTouched,
    T,
  );
/** Started 3 weeks ago, due in 3 weeks, nothing done: 5 of 10 h behind. */
const late = { startDate: "2026-11-23" };

describe("tile percentage", () => {
  it("leaves dropped work out, counts work marked done as complete, keeps paused work in", () => {
    const steps = [step("a1", "a", "done"), step("a2", "a"), step("b1", "b", "done"), step("b2", "b")];
    const a = ob("a");
    // a: 1 of 2 parts. b: the same, but closed one way or another.
    expect(tile(world([a, ob("b")], steps)).pct).toBe(50);
    expect(tile(world([a, ob("b", { status: "dropped", estimateHours: 90 })], steps)).pct).toBe(50);
    expect(tile(world([a, ob("b", { status: "done" })], steps)).pct).toBe(75);
    expect(tile(world([a, ob("c", { status: "paused" })], steps)).pct).toBe(25);
  });

  it("a large finished item with one step weighs its estimate and adds no logged time", () => {
    const s = world(
      [ob("big", { status: "done", estimateHours: 40 }), ob("small")],
      [step("b1", "big", "done")],
    );
    expect(tile(s).pct).toBe(80);
    const b = trackBreakdown(s, T, "garden");
    expect(b.loggedHours).toBe(0);
    expect(b.leftHours).toBe(10);
    expect(b.parts.find((p) => p.id === "big")).toMatchObject({ status: "done", loggedHours: 0 });
  });

  it("matches the detail header in every mix of statuses", () => {
    const steps = [step("a1", "a", "done"), step("a2", "a"), step("a3", "a")];
    const statuses = ["active", "paused", "done", "dropped"] as const;
    for (const x of statuses)
      for (const y of statuses) {
        const s = world([ob("a", { status: x }), ob("b", { status: y, doneHours: 4 })], steps);
        const b = trackBreakdown(s, T, "garden");
        expect(tile(s).pct, `${x} + ${y}`).toBe(Math.round(b.fraction * 100));
        expect(tile(s).health === "done", `${x} + ${y}`).toBe(b.complete);
      }
  });
});

describe("tile colour and highlight", () => {
  it("an untouched track on pace stays green and is highlighted", () => {
    expect(tile(world([ob("a")], [], "2026-12-05"))).toMatchObject({
      health: "ok",
      since: 9,
      neglected: true,
    });
    // Twice a week allows 3.5 days.
    expect(tile(world([ob("a")], [], "2026-12-11")).neglected).toBe(false);
    expect(tile(world([ob("a")], [], "2026-12-10")).neglected).toBe(true);
    // Never worked on: "not started", not neglected.
    expect(tile(world([ob("a")]))).toMatchObject({ since: undefined, neglected: false });
  });

  it("the colour is the worst open obligation's pace, touched or not", () => {
    // 10 h over 3 weeks before and 3 after: exactly half the time gone, so orange.
    const obs = [ob("a"), ob("b", late)];
    expect(tile(world(obs, [], T))).toMatchObject({ health: "behind", neglected: false });
    expect(tile(world(obs, [], "2026-12-01"))).toMatchObject({ health: "behind", neglected: true });
    // Closed and paused work gives no colour.
    for (const status of ["done", "dropped", "paused"] as const)
      expect(tile(world([ob("a"), ob("b", { ...late, status })], [], T)).health).toBe("ok");
  });

  it("complete and paused tracks are never highlighted", () => {
    const long = "2026-10-01";
    const finished = ob("a", { doneHours: 10 });
    const paused = ob("b", { status: "paused" });
    expect(tile(world([finished], [], long))).toMatchObject({ health: "done", neglected: false });
    expect(tile(world([paused], [], long))).toMatchObject({ health: "frozen", neglected: false });
    // Only paused work left: paused, not complete.
    expect(tile(world([finished, paused], [], long))).toMatchObject({ health: "frozen", neglected: false });
    expect(tile(world([], [], long))).toMatchObject({ health: "frozen", neglected: false });
  });

  it("explains the highlight in words", () => {
    expect(neglectText(9, 2)).toBe("Not worked on for 9 days (goal: 2 times a week)");
    expect(neglectText(8, 1)).toBe("Not worked on for 8 days (goal: 1 time a week)");
  });
});
