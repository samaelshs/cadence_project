import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Obligation, Seed, Step } from "@/domain/types";
import { projectObligations } from "@/engine/progress";
import { orderedParts } from "./parts";
import { initState, mergeSeed, reduce, type AppState } from "./state";

const base = example as Seed;
const guide: Obligation = {
  id: "guide",
  trackId: base.tracks[0].id,
  title: "Study guide",
  deadlines: [{ kind: "personal", date: "2027-01-10" }],
  estimateHours: 14,
  doneHours: 0,
  status: "active",
  startDate: "2026-12-01",
  partsInOrder: true,
};
const part = (i: number, status: Step["status"] = "todo"): Step => ({
  id: `g${i}`,
  obligationId: "guide",
  title: `Part ${i}`,
  firstAction: `Open part ${i}.`,
  minutes: 84,
  load: "medium",
  status,
  blockedBy: i > 1 ? [`g${i - 1}`] : [],
  resources: [],
});
const withGuide = (steps: Step[], ob: Obligation = guide): Seed => ({
  ...base,
  obligations: [...base.obligations, ob],
  steps: [...base.steps, ...steps],
});
const T = "2026-12-17T10:00:00.000Z";
const run = (s: AppState, stepId: string, end: { reachedStepId?: string | null; finished?: boolean }) =>
  reduce(reduce(s, { type: "startSession", stepId, instant: T }), {
    type: "endSession",
    instant: "2026-12-17T11:30:00.000Z",
    today: "2026-12-17",
    minutes: 90,
    finished: end.finished ?? false,
    breadcrumb: "half of part 3",
    ...("reachedStepId" in end ? { reachedStepId: end.reachedStepId } : {}),
  });
const status = (s: AppState) =>
  s.steps.filter((x) => x.obligationId === "guide").map((x) => `${x.id}:${x.status}`);

describe("obligations done in parts", () => {
  it("are ordered when flagged, or when each step waits for the one before", () => {
    const s = initState(withGuide([1, 2, 3].map((i) => part(i))));
    expect(orderedParts(s, "guide")?.map((p) => p.id)).toEqual(["g1", "g2", "g3"]);
    const loose = initState(
      withGuide(
        [1, 2].map((i) => ({ ...part(i), blockedBy: [] })),
        { ...guide, partsInOrder: undefined },
      ),
    );
    expect(orderedParts(loose, "guide")).toBeNull();
  });

  it("ending a block marks the chosen part and everything before it done; the rest stays open", () => {
    const s = run(initState(withGuide([1, 2, 3, 4].map((i) => part(i)))), "g1", { reachedStepId: "g2" });
    expect(status(s)).toEqual(["g1:done", "g2:done", "g3:todo", "g4:todo"]);
    expect(s.sessions.at(-1)?.finished).toBe(true);
    expect(s.obligations.find((o) => o.id === "guide")?.doneHours).toBe(1.5);
  });

  it("“none yet” keeps the part open with its breadcrumb", () => {
    const s = run(initState(withGuide([1, 2].map((i) => part(i)))), "g1", { reachedStepId: null });
    expect(status(s)).toEqual(["g1:doing", "g2:todo"]);
    expect(s.steps.find((x) => x.id === "g1")?.breadcrumb).toBe("half of part 3");
  });

  it("a one-step guide finished in one block, re-seeded as parts with part 1 done, is no longer 100%", () => {
    const old: Step = { ...part(1), id: "g", title: "Study guide: next section" };
    const before = run(initState(withGuide([old], { ...guide, partsInOrder: undefined })), "g", {
      finished: true,
    });
    const credit = (s: AppState) =>
      projectObligations(s.obligations, s.steps, s.sessions).find((o) => o.id === "guide")!;
    expect(credit(before).doneHours).toBe(14);

    const after = mergeSeed(before, withGuide([part(1, "done"), ...[2, 3].map((i) => part(i))]));
    expect(status(after)).toEqual(["g1:done", "g2:todo", "g3:todo"]);
    // One of three equal parts of 14 h; the 1.5 h logged on the old step stay for reference.
    expect(credit(after)).toMatchObject({ parts: { done: 1, total: 3 }, loggedHours: 1.5 });
    expect(credit(after).doneHours).toBeCloseTo(14 / 3);
  });
});
