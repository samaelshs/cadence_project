import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Obligation, Seed, Step } from "@/domain/types";
import { validateObligation, validateStep } from "./edit";
import { initState, mergeSeed, reduce, stamp, type AppState } from "./state";

const seed = example as Seed;
const fresh = () => initState(seed);
const ob = (s: AppState, id: string) => s.obligations.find((o) => o.id === id)!;
const step = (s: AppState, id: string) => s.steps.find((x) => x.id === id);

const newOb: Obligation = {
  id: "o-new",
  trackId: "home",
  title: "  Renew passport ",
  deadlines: [
    { kind: "hard", date: "2027-02-01" },
    { kind: "personal", date: "2027-01-10" },
  ],
  estimateHours: 2,
  doneHours: 0,
  status: "active",
  startDate: "2026-12-13",
};

const newStep: Step = {
  id: "s-new",
  obligationId: "o-new",
  title: "Book appointment",
  firstAction: "Open the gov.gr booking page",
  load: "light",
  minutes: 15,
  status: "todo",
  blockedBy: [],
  resources: [],
};

describe("editing in the app", () => {
  it("adds an obligation and a step, tidied, and the engine sees them", () => {
    let s = reduce(fresh(), { type: "upsertObligation", obligation: newOb });
    s = reduce(s, { type: "upsertStep", step: newStep });
    expect(ob(s, "o-new").title).toBe("Renew passport");
    expect(ob(s, "o-new").deadlines.map((d) => d.date)).toEqual(["2027-01-10", "2027-02-01"]);
    expect(step(s, "s-new")?.obligationId).toBe("o-new");
    expect(s.edited).toEqual(["o-new", "s-new"]);
  });

  it("ignores invalid edits instead of corrupting the state", () => {
    const s = fresh();
    const bad = { ...newOb, title: " ", estimateHours: 0, trackId: "nope", deadlines: [] };
    expect(validateObligation(s, bad)).toHaveLength(4);
    expect(reduce(s, { type: "upsertObligation", obligation: bad })).toBe(s);
    const badStep = { ...newStep, obligationId: "algo-guide", firstAction: "", minutes: 2 };
    expect(validateStep(s, badStep)).toHaveLength(2);
    expect(reduce(s, { type: "upsertStep", step: badStep })).toBe(s);
  });

  it("is safe to replay (sync rebase)", () => {
    const a = { type: "upsertObligation" as const, obligation: newOb };
    const once = reduce(fresh(), a);
    expect(reduce(once, a)).toEqual(once);
  });

  it("deleting a step unblocks the steps that waited for it", () => {
    const s = reduce(fresh(), { type: "deleteStep", id: "w1" });
    expect(step(s, "w1")).toBeUndefined();
    expect(step(s, "w2")?.blockedBy).toEqual([]);
  });

  it("won't delete the step that's running", () => {
    const s = reduce(fresh(), { type: "startSession", stepId: "a1", instant: "2026-12-14T10:00:00Z" });
    expect(reduce(s, { type: "deleteStep", id: "a1" })).toBe(s);
  });
});

describe("seed merge respects app edits", () => {
  // The seed changes on the laptop: new estimate for algo-guide, w1 renamed.
  const changed: Seed = {
    ...seed,
    obligations: seed.obligations.map((o) => (o.id === "algo-guide" ? { ...o, estimateHours: 99 } : o)),
    steps: seed.steps.map((x) => (x.id === "w1" ? { ...x, title: "renamed in seed" } : x)),
  };

  it("keeps edited items as the app has them", () => {
    let s = reduce(fresh(), {
      type: "upsertObligation",
      obligation: { ...ob(fresh(), "algo-guide"), estimateHours: 15 },
    });
    s = mergeSeed(s, changed);
    expect(ob(s, "algo-guide").estimateHours).toBe(15);
    expect(step(s, "w1")?.title).toBe("renamed in seed"); // not edited: seed wins
    expect(s.seedStamp).toBe(stamp(changed));
  });

  it("keeps items created in the app and doesn't bring deleted ones back", () => {
    let s = reduce(fresh(), { type: "upsertObligation", obligation: newOb });
    s = reduce(s, { type: "upsertStep", step: newStep });
    s = reduce(s, { type: "deleteStep", id: "d1" });
    s = mergeSeed(s, changed);
    expect(ob(s, "o-new")).toBeDefined();
    expect(step(s, "s-new")).toBeDefined();
    expect(step(s, "d1")).toBeUndefined();
  });
});
