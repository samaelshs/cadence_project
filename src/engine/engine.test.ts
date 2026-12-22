import { describe, expect, it } from "vitest";
import type {
  CapacityConfig,
  EnergyWindow,
  FillerTask,
  Obligation,
  Resource,
  Step,
  Track,
} from "@/domain/types";
import {
  applyCantNow,
  companionFor,
  dispatch,
  fillersFor,
  pickFiller,
  type DispatchInput,
} from "./dispatch";
import { computePace, siblingLag } from "./pacing";
import { projectObligations } from "./progress";
import { computeSlack, drivingDeadline } from "./slack";
import { capacityBetween, currentWindow, parseClock, toLocal } from "./time";

// ---------- fixture: a small, fake version of a real semester ----------

const capacity: CapacityConfig = {
  // Sun..Sat: classes on Mon & Fri leave ~2 h.
  weekday: [4, 2, 4, 4, 4, 2, 4],
  overrides: { "2026-12-17": 0, "2026-12-25": 1 },
};

const windows: EnergyWindow[] = [
  { id: "pre", label: "pre-activation", start: "09:00", end: "13:00", allowed: ["light", "physical"], preferred: ["physical"] },
  { id: "peak1", label: "peak 1", start: "13:00", end: "17:30", allowed: ["heavy", "medium", "light", "physical"], preferred: ["heavy"] },
  { id: "dip", label: "dip", start: "17:30", end: "19:30", allowed: ["light", "physical"], preferred: ["light", "physical"] },
  { id: "peak2", label: "peak 2", start: "19:30", end: "21:00", allowed: ["medium", "light", "physical"], preferred: ["medium"] },
  { id: "low", label: "low load", start: "21:00", end: "01:00", allowed: ["light"], preferred: ["light"] },
];

const tracks: Track[] = [
  { id: "thesis", name: "Thesis", domain: "academic", position: 0, quotaPerWeek: 5 },
  { id: "study", name: "Study guides", domain: "academic", position: 1, quotaPerWeek: 5 },
  { id: "group", name: "Group project", domain: "academic", position: 2, quotaPerWeek: 2 },
];

const ob = (o: Partial<Obligation> & Pick<Obligation, "id" | "trackId">): Obligation => ({
  title: o.id,
  deadlines: [],
  estimateHours: 10,
  doneHours: 0,
  status: "active",
  startDate: "2026-12-14",
  ...o,
});

const st = (s: Partial<Step> & Pick<Step, "id" | "obligationId">): Step => ({
  title: s.id,
  firstAction: "open the file",
  load: "heavy",
  minutes: 60,
  status: "todo",
  blockedBy: [],
  resources: [],
  ...s,
});

const obligations: Obligation[] = [
  ob({ id: "build", trackId: "thesis", estimateHours: 30, deadlines: [{ kind: "personal", date: "2027-01-10" }, { kind: "official", date: "2027-01-22" }] }),
  ob({ id: "guideA", trackId: "study", estimateHours: 13, doneHours: 6, siblingGroupId: "guides", deadlines: [{ kind: "personal", date: "2027-01-10" }] }),
  ob({ id: "guideB", trackId: "study", estimateHours: 13, doneHours: 0, siblingGroupId: "guides", deadlines: [{ kind: "personal", date: "2027-01-10" }] }),
  ob({ id: "proj", trackId: "group", estimateHours: 4, deadlines: [{ kind: "official", date: "2027-01-15" }] }),
];

const steps: Step[] = [
  st({ id: "stage5", obligationId: "build", resources: ["azure"], waitMinutes: 40 }),
  st({ id: "stage6", obligationId: "build", blockedBy: ["stage5"], resources: ["azure"] }),
  st({ id: "a-next", obligationId: "guideA", load: "medium", minutes: 30 }),
  st({ id: "b-next", obligationId: "guideB", load: "medium", minutes: 30 }),
  st({ id: "proj-scope", obligationId: "proj", load: "medium", minutes: 45 }),
  st({ id: "scan-docs", obligationId: "proj", load: "light", minutes: 20 }),
];

const resources: Resource[] = [{ id: "azure", name: "Azure" }];

const base = (over: Partial<DispatchInput> = {}): DispatchInput => ({
  instant: "2026-12-15T14:00:00+02:00",
  today: "2026-12-15",
  minutes: parseClock("14:00"),
  tracks,
  obligations,
  steps,
  resources,
  snoozes: [],
  windows,
  capacity,
  lastTouched: { thesis: "2026-12-14", study: "2026-12-14", group: "2026-12-14" },
  ...over,
});

// ---------- time ----------

describe("time", () => {
  it("sums capacity with weekday template and overrides", () => {
    // Tue 15 (4) + Wed 16 (4) + Thu 17 (override 0) + Fri 18 (2)
    expect(capacityBetween(capacity, "2026-12-15", "2026-12-18")).toBe(10);
  });

  it("finds windows, including one that crosses midnight", () => {
    expect(currentWindow(windows, parseClock("14:00"))?.id).toBe("peak1");
    expect(currentWindow(windows, parseClock("23:30"))?.id).toBe("low");
    expect(currentWindow(windows, parseClock("00:30"))?.id).toBe("low");
    expect(currentWindow(windows, parseClock("03:00"))).toBeUndefined();
  });

  it("converts an instant to local Athens date and time", () => {
    const l = toLocal(new Date("2026-12-14T22:30:00Z"), "Europe/Athens");
    expect(l).toEqual({ date: "2026-12-15", minutes: parseClock("00:30") });
  });
});

// ---------- slack ----------

describe("slack (earliest deadline first)", () => {
  it("uses the earliest deadline as the driving one", () => {
    expect(drivingDeadline(obligations[0])?.kind).toBe("personal");
  });

  it("charges later obligations for the work due before them", () => {
    const s = computeSlack(obligations, capacity, "2026-12-15");
    const jan10 = s.get("build")!;
    const jan15 = s.get("proj")!;
    // Everything due Jan 10: 30 + 7 + 13 = 50 h remaining.
    expect(jan10.slackHours).toBe(jan10.availableHours - 50);
    // Jan 15 also carries the 50 h due before it, plus its own 4.
    expect(jan15.slackHours).toBe(jan15.availableHours - 54);
    expect(jan10.startBy).toBeDefined();
  });

  it("an early deadline inherits the tightness of later ones", () => {
    const tight = [
      ob({ id: "early", trackId: "thesis", estimateHours: 2, deadlines: [{ kind: "personal", date: "2026-12-31" }] }),
      // Needs almost all capacity until Jan 2: there is no real slack for "early" either.
      ob({ id: "late", trackId: "study", estimateHours: 70, deadlines: [{ kind: "soft", date: "2027-01-02" }] }),
    ];
    const s = computeSlack(tight, capacity, "2026-12-15");
    expect(s.get("early")!.slackHours).toBe(s.get("late")!.slackHours);
    expect(s.get("early")!.slackHours).toBeLessThan(10);
  });

  it("reports negative slack and no start-by date when infeasible", () => {
    const huge = [ob({ id: "x", trackId: "thesis", estimateHours: 500, deadlines: [{ kind: "hard", date: "2026-12-20" }] })];
    const s = computeSlack(huge, capacity, "2026-12-15").get("x")!;
    expect(s.slackHours).toBeLessThan(0);
    expect(s.startBy).toBeUndefined();
  });
});

// ---------- pacing ----------

describe("pacing", () => {
  it("is behind the pace line after days pass with no progress", () => {
    const p = computePace(obligations[0], capacity, "2026-12-22")!;
    expect(p.expectedDoneHours).toBeGreaterThan(0);
    expect(p.behindHours).toBe(p.expectedDoneHours);
  });

  it("does not owe progress for zero-capacity days", () => {
    const o = ob({ id: "y", trackId: "study", startDate: "2026-12-17", deadlines: [{ kind: "personal", date: "2026-12-20" }] });
    // Dec 17 has 0 capacity, so on Dec 18 nothing is expected yet.
    expect(computePace(o, capacity, "2026-12-18")!.expectedDoneHours).toBe(0);
  });

  it("flags the sibling that lags its group", () => {
    const lag = siblingLag(obligations);
    expect(lag.get("guideB")).toBeCloseTo(6 / 13 / 2, 5);
    expect(lag.get("guideA")).toBe(0);
  });
});

// ---------- dispatch ----------

describe("dispatch", () => {
  it("suggests heavy work in peak 1 and explains why", () => {
    const r = dispatch(base());
    expect(r.window?.id).toBe("peak1");
    expect(r.now?.step.id).toBe("stage5");
    expect(r.now?.reasons.map((x) => x.factor)).toContain("windowFit");
    expect(r.now?.reasons.every((x) => x.text.length > 0)).toBe(true);
  });

  it("never offers heavy work before Concerta activation", () => {
    const r = dispatch(base({ minutes: parseClock("11:30") }));
    expect(r.ranked.every((s) => ["light", "physical"].includes(s.step.load))).toBe(true);
  });

  it("excludes blocked steps", () => {
    const r = dispatch(base());
    expect(r.ranked.find((s) => s.step.id === "stage6")).toBeUndefined();
  });

  it("hides everything needing a resource that is down", () => {
    const state = applyCantNow(
      { resources, snoozes: [], constraints: {} },
      { kind: "resource_down", resourceId: "azure", forHours: 3 },
      "2026-12-15T14:00:00+02:00",
    );
    const r = dispatch(base({ resources: state.resources }));
    expect(r.ranked.some((s) => s.step.resources.includes("azure"))).toBe(false);
    // Three hours later, Azure work comes back.
    const later = dispatch(base({ resources: state.resources, instant: "2026-12-15T17:01:00+02:00" }));
    expect(later.ranked.some((s) => s.step.id === "stage5")).toBe(true);
  });

  it("pushes the lagging study guide above its sibling", () => {
    const r = dispatch(base());
    const a = r.ranked.find((s) => s.step.id === "a-next")!;
    const b = r.ranked.find((s) => s.step.id === "b-next")!;
    expect(b.score).toBeGreaterThan(a.score);
    expect(b.reasons.map((x) => x.factor)).toContain("siblingLag");
  });

  it("keeps the drawer varied across tracks", () => {
    const r = dispatch(base(), 2);
    const tracksShown = new Set([r.now!, ...r.alternatives].map((s) => s.track.id));
    expect(tracksShown.size).toBe(3);
  });

  it("raises neglect for a track untouched past its quota", () => {
    const r = dispatch(base({ lastTouched: { thesis: "2026-12-14", study: "2026-12-14", group: "2026-12-01" } }));
    const proj = r.ranked.find((s) => s.step.id === "proj-scope")!;
    expect(proj.reasons.map((x) => x.factor)).toContain("neglect");
  });
});

// ---------- can't now ----------

describe("can't now", () => {
  const s0 = { resources, snoozes: [], constraints: {} };

  it("low energy lowers the load ceiling one step at a time", () => {
    const s1 = applyCantNow(s0, { kind: "low_energy" }, "2026-12-15T14:00:00+02:00");
    expect(s1.constraints.loadCeiling).toBe("medium");
    const r = dispatch(base({ constraints: s1.constraints }));
    expect(r.ranked.some((s) => s.step.load === "heavy")).toBe(false);
  });

  it("short on time filters by minutes", () => {
    const s1 = applyCantNow(s0, { kind: "short_on_time", minutes: 30 }, "2026-12-15T14:00:00+02:00");
    const r = dispatch(base({ constraints: s1.constraints }));
    expect(r.ranked.every((s) => s.step.minutes <= 30)).toBe(true);
  });

  it("not this one snoozes only that step", () => {
    const s1 = applyCantNow(s0, { kind: "not_this_one", stepId: "stage5", forMinutes: 60 }, "2026-12-15T14:00:00+02:00");
    const r = dispatch(base({ snoozes: s1.snoozes }));
    expect(r.now?.step.id).not.toBe("stage5");
    expect(r.ranked.find((s) => s.step.id === "stage5")).toBeUndefined();
  });

  it("nothing from this track snoozes every step of it, and only for a while", () => {
    const s1 = applyCantNow(s0, { kind: "not_this_track", trackId: "study", forMinutes: 120 }, "2026-12-15T14:00:00+02:00");
    const r = dispatch(base({ snoozes: s1.snoozes }));
    expect(r.ranked.some((s) => s.track.id === "study")).toBe(false);
    expect(r.ranked.some((s) => s.track.id === "thesis")).toBe(true);
    const later = dispatch(base({ snoozes: s1.snoozes, instant: "2026-12-15T16:30:00+02:00" }));
    expect(later.ranked.some((s) => s.track.id === "study")).toBe(true);
  });
});

describe("start dates and finished parts", () => {
  it("a part isn't suggested before its start date", () => {
    const future = obligations.map((o) => (o.id === "proj" ? { ...o, startDate: "2027-02-06" } : o));
    const r = dispatch(base({ obligations: future }));
    expect(r.ranked.some((s) => s.obligation.id === "proj")).toBe(false);
    const onTheDay = dispatch(base({ obligations: future, today: "2027-02-06" }));
    expect(onTheDay.ranked.some((s) => s.obligation.id === "proj")).toBe(true);
  });

  it("a part with every step done counts as complete, however few hours were logged", () => {
    const done = steps.map((s) => (s.obligationId === "proj" ? { ...s, status: "done" as const } : s));
    const credited = projectObligations(
      obligations.map((o) => (o.id === "proj" ? { ...o, doneHours: 1.4 } : o)),
      done,
      [],
    );
    expect(credited.find((o) => o.id === "proj")!.doneHours).toBe(4);
    // Open steps, or no steps at all: hours stay as logged.
    expect(credited.find((o) => o.id === "build")!.doneHours).toBe(0);
    const noSteps = projectObligations([ob({ id: "x", trackId: "thesis", doneHours: 2 })], done, []);
    expect(noSteps[0].doneHours).toBe(2);
    // Hours above the estimate don't change the projection; they stay as logged.
    const over = projectObligations(
      obligations.map((o) => (o.id === "proj" ? { ...o, doneHours: 5 } : o)),
      done,
      [],
    );
    expect(over.find((o) => o.id === "proj")).toMatchObject({ doneHours: 4, estimateHours: 4, loggedHours: 5 });
  });
});

// ---------- companions & fillers ----------

describe("wait-time companion", () => {
  it("suggests non-heavy work that fits the wait and doesn't need the same resource", () => {
    const r = dispatch(base());
    const c = companionFor(steps[0], r.ranked)!;
    expect(c.step.minutes).toBeLessThanOrEqual(40);
    expect(c.step.load).not.toBe("heavy");
    expect(c.step.resources).not.toContain("azure");
  });
});

describe("filler pool", () => {
  const fillers: FillerTask[] = [
    { id: "f1", title: "Clear shelf A", sizeMinutes: 15, location: "home", progress: 0 },
    { id: "f2", title: "Rearrange desk", sizeMinutes: 60, location: "home", progress: 50 },
    { id: "f3", title: "Clean earbuds", sizeMinutes: 5, location: "anywhere", progress: 100 },
  ];

  it("offers only unfinished fillers that fit the slot", () => {
    expect(fillersFor(fillers, 15).map((f) => f.id)).toEqual(["f1"]);
    expect(fillersFor(fillers, 60).map((f) => f.id)).toEqual(["f1", "f2"]);
  });

  it("picks one at random", () => {
    expect(pickFiller(fillers, 60, undefined, () => 0.99)?.id).toBe("f2");
  });
});
