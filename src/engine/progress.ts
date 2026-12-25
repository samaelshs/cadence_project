import type { Obligation, Step } from "@/domain/types";
import { remainingHours } from "./slack";

/**
 * How far along an obligation is (ADR 0020). Two different questions:
 * - How much is finished? With 2 or more steps ("multi-part"), finished
 *   parts only: done steps / all steps. Logged hours never count.
 * - How much time is left? A projection in hours. Pace, slack and status
 *   use this one, through `estimateHours` and `doneHours`.
 * With 0 or 1 step, both come from the logged hours against the estimate.
 */

/** Logged time covers at most this share of an unfinished step's projection. */
export const LOGGED_CAP = 0.8;

/** An obligation with projected hours. For display and calculation: never save one as an edit. */
export interface ProjectedObligation extends Obligation {
  /** Finished and total parts; only for multi-part work. */
  parts?: { done: number; total: number };
  /** Share finished, 0..1: by parts for multi-part work, else by hours. */
  completion: number;
  /** Hours logged, as stored. `doneHours` is the projection's instead. */
  loggedHours: number;
}

/** The part of a session the projection needs. */
export type LoggedTime = { stepId: string; minutes: number };

const block = (s: Step) => Math.max(1, s.minutes);

/**
 * A step's projected minutes when it has none of its own: its block length,
 * scaled up so that blocks together shorter than the estimate add up to it.
 * Never less than the block. `steps` are all the obligation's steps.
 */
export function automaticMinutes(step: Step, estimateHours: number, steps: Step[]): number {
  const blocks = steps.reduce((sum, s) => sum + block(s), 0);
  return block(step) * Math.max(1, (estimateHours * 60) / blocks);
}

/**
 * Obligations as the engine and the screens should see them. Multi-part
 * work: `estimateHours` = its steps' projected total, `doneHours` = that
 * minus the time left. Otherwise the stored hours, where a finished only
 * step counts as the whole estimate (estimates are rough).
 */
export function projectObligations(
  obligations: Obligation[],
  steps: Step[],
  sessions: LoggedTime[],
): ProjectedObligation[] {
  const stepsOf = new Map<string, Step[]>();
  for (const s of steps) {
    const list = stepsOf.get(s.obligationId);
    if (list) list.push(s);
    else stepsOf.set(s.obligationId, [s]);
  }
  const logged = new Map<string, number>();
  for (const s of sessions) logged.set(s.stepId, (logged.get(s.stepId) ?? 0) + s.minutes);

  return obligations.map((o) => {
    const own = stepsOf.get(o.id) ?? [];
    const loggedHours = o.doneHours;

    if (own.length < 2) {
      const finished = own.length === 1 && own[0].status === "done";
      const doneHours = finished ? Math.max(o.doneHours, o.estimateHours) : o.doneHours;
      const completion = o.estimateHours > 0 ? Math.min(1, doneHours / o.estimateHours) : 0;
      return { ...o, doneHours, completion, loggedHours };
    }

    let total = 0;
    let left = 0;
    for (const s of own) {
      const projected = s.projectedMinutes ?? automaticMinutes(s, o.estimateHours, own);
      total += projected;
      if (s.status !== "done")
        left += projected - Math.min(logged.get(s.id) ?? 0, projected * LOGGED_CAP);
    }
    const done = own.filter((s) => s.status === "done").length;
    return {
      ...o,
      estimateHours: total / 60,
      doneHours: (total - left) / 60,
      parts: { done, total: own.length },
      completion: done / own.length,
      loggedHours,
    };
  });
}

/**
 * Several obligations as one share: each one's completion, weighted by its
 * projected total. Dropped ones are left out; one marked done is complete,
 * whatever its steps say.
 */
export function weightedCompletion(obligations: ProjectedObligation[]): number {
  const kept = obligations.filter((o) => o.status !== "dropped");
  const total = kept.reduce((sum, o) => sum + o.estimateHours, 0);
  const share = (o: ProjectedObligation) => (o.status === "done" ? 1 : o.completion);
  return total > 0 ? kept.reduce((sum, o) => sum + share(o) * o.estimateHours, 0) / total : 0;
}

/** Nothing left in a track: every obligation is finished, marked done or dropped. */
export const trackComplete = (obligations: ProjectedObligation[]): boolean =>
  obligations.length > 0 &&
  obligations.every((o) => o.status === "done" || o.status === "dropped" || o.completion >= 1);

/** Still to be done: active (not paused) and not complete. */
export const isOpen = (o: ProjectedObligation): boolean => o.status === "active" && o.completion < 1;

/** Projected hours still to do; none once it's done or dropped. */
export const hoursLeft = (o: ProjectedObligation): number =>
  o.status === "done" || o.status === "dropped" ? 0 : remainingHours(o);
