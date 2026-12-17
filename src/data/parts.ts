import type { Step } from "@/domain/types";
import type { AppState } from "./state";

/**
 * Obligations worked through in order, part by part (a study guide's
 * chapters, a build's stages). At the end of a block the user says which
 * part they last finished completely; that part and every one before it
 * are marked done, the rest stay open.
 *
 * Ordered when the obligation says so (`partsInOrder`), or when each step
 * is blocked by the one before it. The order is the steps' order in the state.
 */
export function orderedParts(state: AppState, obligationId: string): Step[] | null {
  const ob = state.obligations.find((o) => o.id === obligationId);
  const steps = state.steps.filter((s) => s.obligationId === obligationId);
  if (!ob || steps.length < 2) return null;
  const chained = steps.every((s, i) => i === 0 || s.blockedBy.includes(steps[i - 1].id));
  return ob.partsInOrder || chained ? steps : null;
}

/** Ids marked done when `reachedId` is the last part fully done (null: none yet). */
export function partsDoneThrough(parts: Step[], reachedId: string | null): Set<string> {
  const i = reachedId ? parts.findIndex((p) => p.id === reachedId) : -1;
  return new Set(parts.slice(0, i + 1).map((p) => p.id));
}
