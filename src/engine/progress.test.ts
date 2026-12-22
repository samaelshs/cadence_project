import { describe, expect, it } from "vitest";
import type { CapacityConfig, Obligation, Step } from "@/domain/types";
import { computePace, siblingLag } from "./pacing";
import { hoursLeft, projectObligations, weightedCompletion, type LoggedTime } from "./progress";
import { computeSlack } from "./slack";

const ob = (o: Partial<Obligation> = {}): Obligation => ({
  id: "o",
  trackId: "t",
  title: "Guide",
  deadlines: [{ kind: "personal", date: "2026-12-24" }],
  estimateHours: 10,
  doneHours: 0,
  status: "active",
  startDate: "2026-12-15",
  ...o,
});
const st = (id: string, minutes: number, s: Partial<Step> = {}): Step => ({
  id,
  obligationId: "o",
  title: id,
  firstAction: "open it",
  load: "light",
  minutes,
  status: "todo",
  blockedBy: [],
  resources: [],
  ...s,
});
const project = (o: Obligation, steps: Step[], sessions: LoggedTime[] = []) =>
  projectObligations([o], steps, sessions)[0];
const done = { status: "done" as const };

describe("completion counts finished parts only", () => {
  it("is done / all, whatever the parts' sizes", () => {
    const p = project(ob(), [st("a", 10, done), st("b", 300), st("c", 60), st("d", 60)]);
    expect(p.parts).toEqual({ done: 1, total: 4 });
    expect(p.completion).toBe(0.25);
  });

  it("logged hours and a part in progress never change it", () => {
    const steps = [st("a", 60, done), st("b", 60, { status: "doing" })];
    const p = project(ob({ doneHours: 40 }), steps, [{ stepId: "b", minutes: 5000 }]);
    expect(p.completion).toBe(0.5);
    expect(p.loggedHours).toBe(40);
  });

  it("all done is complete: nothing left, however few hours were logged", () => {
    const p = project(ob({ doneHours: 1 }), [st("a", 60, done), st("b", 45, done)]);
    expect(p.completion).toBe(1);
    expect(p.doneHours).toBe(p.estimateHours);
    expect(hoursLeft(p)).toBe(0);
  });

  it("follows adding, deleting and reopening a step", () => {
    const steps = [st("a", 60, done), st("b", 60, done)];
    expect(project(ob(), [...steps, st("c", 60)]).completion).toBeCloseTo(2 / 3);
    expect(project(ob(), [steps[0], st("b", 60)]).completion).toBe(0.5);
    // Back to a single step: hours again.
    expect(project(ob({ doneHours: 5 }), [st("b", 60)])).toMatchObject({ completion: 0.5, estimateHours: 10 });
  });
});

describe("projected time", () => {
  it("scales blocks shorter than the estimate up to it", () => {
    // 60 + 120 min of blocks for a 10 h estimate.
    const p = project(ob(), [st("a", 60, done), st("b", 120)]);
    expect(p.estimateHours).toBeCloseTo(10);
    expect(p.doneHours).toBeCloseTo(10 / 3);
    expect(hoursLeft(p)).toBeCloseTo(20 / 3);
  });

  it("never projects less than the planned blocks", () => {
    const p = project(ob({ estimateHours: 1 }), [st("a", 60), st("b", 120)]);
    expect(p.estimateHours).toBe(3);
  });

  it("mixes own and automatic projections", () => {
    // Factor 10 h / 3 h of blocks: a is automatic (200 min), b has its own 90.
    const p = project(ob(), [st("a", 60), st("b", 120, { projectedMinutes: 90 })]);
    expect(p.estimateHours * 60).toBeCloseTo(290);
    // Every step has its own: the estimate isn't used.
    const own = [st("a", 60, { projectedMinutes: 30 }), st("b", 60, { projectedMinutes: 90 })];
    expect(project(ob({ estimateHours: 99 }), own).estimateHours).toBe(2);
  });

  it("time logged on an unfinished part reduces the time left, up to 80 %", () => {
    const steps = [st("a", 60, { projectedMinutes: 100 }), st("b", 60, { projectedMinutes: 100 })];
    const left = (...sessions: LoggedTime[]) => hoursLeft(project(ob(), steps, sessions)) * 60;
    expect(left()).toBeCloseTo(200);
    expect(left({ stepId: "a", minutes: 30 }, { stepId: "a", minutes: 20 })).toBeCloseTo(150);
    expect(left({ stepId: "a", minutes: 80 })).toBeCloseTo(120);
    expect(left({ stepId: "a", minutes: 1000 })).toBeCloseTo(120);
  });

  it("ignores time on finished and deleted steps", () => {
    const steps = [st("a", 60, { ...done, projectedMinutes: 60 }), st("b", 60, { projectedMinutes: 60 })];
    const p = project(ob({ doneHours: 5 }), steps, [
      { stepId: "a", minutes: 200 },
      { stepId: "deleted", minutes: 100 },
    ]);
    expect(hoursLeft(p)).toBe(1);
    expect(p.loggedHours).toBe(5);
  });

  it("nothing is left once it's marked done or dropped", () => {
    const steps = [st("a", 60), st("b", 60)];
    expect(hoursLeft(project(ob({ status: "done" }), steps))).toBe(0);
    expect(hoursLeft(project(ob({ status: "dropped" }), steps))).toBe(0);
  });
});

describe("work with 0 or 1 step is measured in hours, as before", () => {
  it("uses the stored hours and ignores the projection", () => {
    for (const steps of [[], [st("a", 60, { projectedMinutes: 999 })]]) {
      const p = project(ob({ doneHours: 4 }), steps, [{ stepId: "a", minutes: 60 }]);
      expect(p).toMatchObject({ estimateHours: 10, doneHours: 4, completion: 0.4, loggedHours: 4 });
      expect(p.parts).toBeUndefined();
    }
  });

  it("a finished only step counts as the whole estimate; more hours aren't cut", () => {
    expect(project(ob({ doneHours: 1 }), [st("a", 60, done)])).toMatchObject({ doneHours: 10, completion: 1 });
    expect(project(ob({ doneHours: 12 }), [st("a", 60, done)])).toMatchObject({ doneHours: 12, completion: 1 });
    expect(project(ob({ estimateHours: 0 }), []).completion).toBe(0);
  });
});

describe("pace, slack and sibling lag use the time left", () => {
  const capacity: CapacityConfig = { weekday: [2, 2, 2, 2, 2, 2, 2], overrides: {} };
  const steps = [st("a", 60, { projectedMinutes: 240, ...done }), st("b", 60, { projectedMinutes: 360 })];
  // 10 h projected over 10 days of 2 h; the stored numbers say something else on purpose.
  const o = ob({ estimateHours: 3, doneHours: 3 });

  it("slack", () => {
    const slack = (sessions: LoggedTime[]) =>
      computeSlack([project(o, steps, sessions)], capacity, "2026-12-20").get("o")!;
    // 5 days left x 2 h, 6 h to do.
    expect(slack([])).toMatchObject({ remainingHours: 6, slackHours: 4 });
    expect(slack([{ stepId: "b", minutes: 120 }]).slackHours).toBeCloseTo(6);
  });

  it("pace", () => {
    const pace = computePace(project(o, steps), capacity, "2026-12-20")!;
    // Half the capacity is gone: 5 of 10 h expected, 4 done.
    expect(pace.expectedDoneHours).toBeCloseTo(5);
    expect(pace.behindHours).toBeCloseTo(1);
  });

  it("sibling lag", () => {
    const other = ob({ id: "p", siblingGroupId: "g", doneHours: 0 });
    const lag = siblingLag(projectObligations([{ ...o, siblingGroupId: "g" }, other], steps, []));
    expect(lag.get("p")).toBeCloseTo(0.2); // 40 % and 0 %: 20 points below the average
  });
});

describe("a track's share", () => {
  it("weighs each obligation's completion by its projected total", () => {
    const big = ob({ id: "big", estimateHours: 30 });
    const small = ob({ id: "small", estimateHours: 1 });
    const steps = [
      st("b1", 60, { obligationId: "big", ...done }),
      st("b2", 600, { obligationId: "big" }),
      st("s1", 60, { obligationId: "small", ...done }),
    ];
    // Half of 30 h, all of 1 h.
    expect(weightedCompletion(projectObligations([big, small], steps, []))).toBeCloseTo(16 / 31);
    expect(weightedCompletion([])).toBe(0);
  });
});
