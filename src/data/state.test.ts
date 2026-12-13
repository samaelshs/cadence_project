import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { dispatch } from "@/engine/dispatch";
import {
  activeConstraints,
  breakDue,
  skipBreak,
  cantNow,
  endSession,
  initState,
  mergeSeed,
  setFillerProgress,
  startSession,
  toDispatchInput,
  setRoutine,
} from "./state";

const seed = example as Seed;
const T0 = "2026-12-14T10:30:00+02:00";
const T1 = "2026-12-14T11:30:00+02:00";
const today = "2026-12-14";

describe("sessions", () => {
  it("logs hours, touches the track and saves the breadcrumb", () => {
    let s = initState(seed);
    s = startSession(s, "a1", T0);
    expect(s.active?.stepId).toBe("a1");
    expect(s.steps.find((x) => x.id === "a1")?.status).toBe("doing");

    s = endSession(s, { instant: T1, today, minutes: 60, finished: false, breadcrumb: "stopped at Dijkstra proof" });
    expect(s.active).toBeUndefined();
    expect(s.obligations.find((o) => o.id === "algo-guide")?.doneHours).toBe(3);
    expect(s.lastTouched.algo).toBe(today);
    expect(s.steps.find((x) => x.id === "a1")?.breadcrumb).toBe("stopped at Dijkstra proof");
    expect(s.sessions).toHaveLength(1);
  });

  it("finishing a step unblocks the steps waiting on it", () => {
    let s = initState(seed);
    s = startSession(s, "w1", T0);
    s = endSession(s, { instant: T1, today, minutes: 60, finished: true });
    const r = dispatch(toDispatchInput(s, { instant: T1, today, minutes: 11 * 60 }));
    expect(r.ranked.some((x) => x.step.id === "w2")).toBe(true);
  });
});

describe("breaks", () => {
  it("a long block earns a 45-minute break that can be skipped", () => {
    let s = initState(seed);
    s = startSession(s, "a1", T0);
    s = endSession(s, { instant: T1, today, minutes: 60, finished: false });
    expect(breakDue(s, "2026-12-14T11:40:00+02:00")).toBeDefined();
    expect(breakDue(s, "2026-12-14T12:16:00+02:00")).toBeUndefined();
    expect(breakDue(skipBreak(s, s.sessions[0].endedAt), "2026-12-14T11:40:00+02:00")).toBeUndefined();
  });

  it("short blocks don't", () => {
    let s = initState(seed);
    s = startSession(s, "d1", T0);
    s = endSession(s, { instant: T1, today, minutes: 10, finished: true });
    expect(breakDue(s, "2026-12-14T11:35:00+02:00")).toBeUndefined();
  });
});

describe("can't now", () => {
  it("constraints expire the next day", () => {
    let s = initState(seed);
    s = cantNow(s, { kind: "low_energy" }, T0, today);
    expect(activeConstraints(s, today).loadCeiling).toBe("medium");
    expect(activeConstraints(s, "2026-12-15")).toEqual({});
    expect(s.cantNowLog).toHaveLength(1);
  });
});

describe("seed merge", () => {
  it("keeps progress when the seed changes, adds new items, drops removed ones", () => {
    let s = initState(seed);
    s = startSession(s, "a1", T0);
    s = endSession(s, { instant: T1, today, minutes: 90, finished: true });
    s = setFillerProgress(s, "f1", 100);

    const updated: Seed = structuredClone(seed);
    updated.obligations[0].title = "Algorithms revision (renamed)";
    updated.steps = updated.steps.filter((x) => x.id !== "d1");
    updated.steps.push({ ...updated.steps[0], id: "a3", title: "New step", status: "todo" });

    const m = mergeSeed(s, updated);
    expect(m.obligations[0].title).toBe("Algorithms revision (renamed)");
    expect(m.obligations[0].doneHours).toBe(3.5);
    expect(m.steps.find((x) => x.id === "a1")?.status).toBe("done");
    expect(m.steps.find((x) => x.id === "a3")).toBeDefined();
    expect(m.steps.find((x) => x.id === "d1")).toBeUndefined();
    expect(m.fillers.find((f) => f.id === "f1")?.progress).toBe(100);
    expect(m.sessions).toHaveLength(1);
  });
});

describe("routines", () => {
  it("sets per day, idempotently", () => {
    let s = initState(seed);
    s = setRoutine(s, "r1", today, true);
    s = setRoutine(s, "r1", today, true);
    expect(s.routineLog[today]).toEqual(["r1"]);
    s = setRoutine(s, "r1", today, false);
    expect(s.routineLog[today]).toEqual([]);
  });
});

describe("personal seed shape", () => {
  it("every step points at a real obligation, blocker and resource", async () => {
    // Runs against the personal seed when present (never committed),
    // otherwise against the example.
    let data: Seed = seed;
    try {
      const fs = await import("node:fs");
      data = JSON.parse(fs.readFileSync("seed/personal.json", "utf8"));
    } catch {
      /* no personal seed: check the example */
    }
    const obligations = new Set(data.obligations.map((o) => o.id));
    const steps = new Set(data.steps.map((x) => x.id));
    const resources = new Set(data.resources.map((r) => r.id));
    const tracks = new Set(data.tracks.map((t) => t.id));
    for (const o of data.obligations) expect(tracks.has(o.trackId), o.id).toBe(true);
    for (const st of data.steps) {
      expect(obligations.has(st.obligationId), st.id).toBe(true);
      for (const b of st.blockedBy) expect(steps.has(b), `${st.id} → ${b}`).toBe(true);
      for (const r of st.resources) expect(resources.has(r), `${st.id} → ${r}`).toBe(true);
      expect(st.firstAction.length, st.id).toBeGreaterThan(0);
    }
  });
});
