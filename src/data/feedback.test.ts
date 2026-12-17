import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { feedbackMarkdown, feedbackText } from "./feedback";
import { toProposals } from "./capture";
import { initState, reduce } from "./state";

const s0 = () => initState(example as Seed);
const AT = "2026-12-17T10:00:00.000Z";

describe("app feedback", () => {
  it("recognises the prefix, and only at the start", () => {
    expect(feedbackText("feedback: water button missing")).toBe("water button missing");
    expect(feedbackText("  FB - peak 2 too early ")).toBe("peak 2 too early");
    expect(feedbackText("Feedback:")).toBeNull();
    expect(feedbackText("give feedback: to Maria")).toBeNull();
    expect(feedbackText("feedback session with Maria on Friday")).toBeNull();
  });

  it("adds, ticks off and deletes notes; copies only open ones", () => {
    let s = reduce(s0(), { type: "addFeedback", note: { id: "f1", at: AT, text: " first " } });
    s = reduce(s, { type: "addFeedback", note: { id: "f2", at: AT, text: "second" } });
    expect(reduce(s, { type: "addFeedback", note: { id: "f3", at: AT, text: "  " } })).toBe(s);
    s = reduce(s, { type: "setFeedbackDone", id: "f1", done: true });
    expect(feedbackMarkdown(s.feedback!, "Europe/Athens")).toBe("- 2026-12-17: second");
    s = reduce(s, { type: "deleteFeedback", id: "f2" });
    expect(s.feedback!.map((f) => f.text)).toEqual(["first"]);
  });

  it("Verse's add_feedback becomes a feedback note, not a to-do", () => {
    const s = s0();
    const [p] = toProposals(
      s,
      [{ kind: "add_feedback", text: "the picker hides long titles" }],
      AT,
      (x) => `${x}-1`,
    );
    expect(p.error).toBeUndefined();
    const after = p.actions.reduce(reduce, s);
    expect(after.feedback).toEqual([{ id: "f-1", at: AT, text: "the picker hides long titles" }]);
    expect(after.todos ?? []).toEqual(s.todos ?? []);
  });
});
