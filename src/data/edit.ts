import type { Obligation, Step } from "@/domain/types";
import type { AppState } from "./state";

/**
 * Editing obligations and steps inside the app.
 *
 * Every id the app creates, edits or deletes is recorded in `state.edited`:
 * from then on the app owns it, and a later seed merge leaves it alone
 * (see mergeSeed). Edits are "set" operations carrying the whole item, so
 * replaying one after a sync conflict gives the same result.
 */

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

export function validateObligation(state: AppState, o: Obligation): string[] {
  const errors: string[] = [];
  if (!o.id) errors.push("missing id");
  if (!o.title.trim()) errors.push("Title is required");
  if (!state.tracks.some((t) => t.id === o.trackId)) errors.push("Pick a track");
  if (!(o.estimateHours > 0)) errors.push("Estimate must be more than 0 h");
  if (!(o.doneHours >= 0)) errors.push("Done hours can't be negative");
  if (!isDate(o.startDate)) errors.push("Start date is invalid");
  if (o.deadlines.length === 0) errors.push("Add at least one deadline");
  o.deadlines.forEach((d, i) => {
    if (!isDate(d.date)) errors.push(`Deadline ${i + 1}: date is invalid`);
  });
  return errors;
}

export function validateStep(state: AppState, s: Step): string[] {
  const errors: string[] = [];
  if (!s.id) errors.push("missing id");
  if (!s.title.trim()) errors.push("Title is required");
  if (!s.firstAction.trim()) errors.push("First action is required: it's what makes starting easy");
  if (!state.obligations.some((o) => o.id === s.obligationId)) errors.push("Pick an obligation");
  if (!(s.minutes >= 5)) errors.push("At least 5 minutes");
  if (s.projectedMinutes !== undefined && !(Number.isFinite(s.projectedMinutes) && s.projectedMinutes > 0))
    errors.push("Projected time must be more than 0 minutes");
  if (s.waitMinutes !== undefined && !(s.waitMinutes >= 0 && s.waitMinutes < s.minutes))
    errors.push("Waiting time must be shorter than the step");
  if (s.blockedBy.includes(s.id)) errors.push("A step can't wait for itself");
  return errors;
}

const own = (state: AppState, id: string) =>
  state.edited?.includes(id) ? state.edited : [...(state.edited ?? []), id];

/** Create or replace an obligation. Invalid input leaves the state unchanged. */
export function upsertObligation(state: AppState, o: Obligation): AppState {
  if (validateObligation(state, o).length) return state;
  const clean: Obligation = {
    ...o,
    title: o.title.trim(),
    deadlines: [...o.deadlines].sort((a, b) => a.date.localeCompare(b.date)),
  };
  const exists = state.obligations.some((x) => x.id === o.id);
  return {
    ...state,
    edited: own(state, o.id),
    obligations: exists
      ? state.obligations.map((x) => (x.id === o.id ? clean : x))
      : [...state.obligations, clean],
  };
}

/** Create or replace a step. Invalid input leaves the state unchanged. */
export function upsertStep(state: AppState, s: Step): AppState {
  if (validateStep(state, s).length) return state;
  const clean: Step = {
    ...s,
    title: s.title.trim(),
    firstAction: s.firstAction.trim(),
    blockedBy: s.blockedBy.filter((id) => state.steps.some((x) => x.id === id)),
  };
  const prev = state.steps.find((x) => x.id === s.id);
  // Keep the day it was done while it stays done; the edit form doesn't carry it.
  if (clean.status === "done" && prev?.status === "done" && !clean.doneOn) clean.doneOn = prev.doneOn;
  if (clean.status !== "done") delete clean.doneOn;
  const exists = !!prev;
  return {
    ...state,
    edited: own(state, s.id),
    steps: exists ? state.steps.map((x) => (x.id === s.id ? clean : x)) : [...state.steps, clean],
  };
}

/**
 * Delete a step. Other steps stop waiting for it. The running step can't
 * be deleted (end the block first). Obligations aren't deleted: set their
 * status to "dropped", which keeps their history.
 */
export function deleteStep(state: AppState, id: string): AppState {
  if (state.active?.stepId === id || !state.steps.some((s) => s.id === id)) return state;
  return {
    ...state,
    edited: own(state, id),
    steps: state.steps
      .filter((s) => s.id !== id)
      .map((s) => (s.blockedBy.includes(id) ? { ...s, blockedBy: s.blockedBy.filter((b) => b !== id) } : s)),
    snoozes: state.snoozes.filter((z) => z.stepId !== id),
  };
}

/** Short random id for new items, e.g. "o-k3j9x2". Generated in the UI, carried by the action. */
export function newId(prefix: "o" | "s"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `${prefix}-${Array.from(bytes, (b) => (b % 36).toString(36)).join("")}`;
}
