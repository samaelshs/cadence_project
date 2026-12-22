import type { ISODate, ISODateTime, Routine } from "@/domain/types";
import { dispatch as rank } from "@/engine/dispatch";
import { parseClock, toLocal } from "@/engine/time";
import { groupSteps, nextOrder } from "./checklist";
import { focusDay } from "./focus";
import { scheduleGate } from "./schedule";
import { breakDue, toDispatchInput, type Action, type AppState } from "./state";

/**
 * The bathroom routine (ADR 0019): a few checklist items shown together in
 * their own view, opened by a QR code (/?routine=bathroom). They are ordinary
 * app-made checklist items with `group: "bathroom"`, ticked with `setRoutine`.
 */

/** Fixed ids: setting up twice, or on two devices, gives the same steps. */
const DEFAULT_STEPS: { id: string; title: string; optional?: true }[] = [
  { id: "bathroom-toilet", title: "Toilet" },
  { id: "bathroom-shower", title: "Shower", optional: true },
  { id: "bathroom-wash", title: "Wash face and hands" },
  { id: "bathroom-teeth", title: "Brush teeth" },
  { id: "bathroom-deodorant", title: "Deodorant" },
];

/** The "Set up" button: every day, no times, so no reminders. */
export function setUpBathroom(state: AppState, today: ISODate): Extract<Action, { type: "setUpGroup" }> {
  const first = nextOrder(state);
  return {
    type: "setUpGroup",
    group: "bathroom",
    routines: DEFAULT_STEPS.map((s, i) => ({ ...s, group: "bathroom", order: first + i, addedOn: today })),
  };
}

export const bathroomSteps = (state: AppState): Routine[] => groupSteps(state, "bathroom");

export interface Progress {
  /** Required steps only. */
  done: number;
  total: number;
  /** Every required step is done (with only optional steps: every one of those). */
  complete: boolean;
}

export function progressOf(steps: Routine[], ticked: string[]): Progress {
  const required = steps.filter((r) => !r.optional);
  const done = required.filter((r) => ticked.includes(r.id)).length;
  const needed = required.length ? required : steps;
  return {
    done,
    total: required.length,
    complete: needed.length > 0 && needed.every((r) => ticked.includes(r.id)),
  };
}

export interface FirstTask {
  title: string;
  /** Peak 1's start, if it's still ahead. Missing: this is the suggestion for right now. */
  peakAt?: ISODateTime;
}

/**
 * What the dispatcher would suggest when peak 1 starts, from the state as it
 * is now; once peak 1 has started, the current suggestion. Undefined without
 * a focus plan, or when Cadence would suggest nothing then (busy, on a break,
 * a block already running). A preview only: nothing is stored or reserved.
 */
export function firstTask(state: AppState, instant: ISODateTime): FirstTask | undefined {
  const plan = focusDay(state, instant);
  if (!plan) return undefined;
  const ahead = Date.parse(instant) < Date.parse(plan.peakAt);
  const at = ahead ? plan.peakAt : instant;
  if (scheduleGate(state, at).paused) return undefined;
  if (!ahead && (state.active || breakDue(state, instant))) return undefined;

  const local = toLocal(new Date(at), state.settings.timeZone);
  const peak1 = plan.windows.find((w) => w.id === "peak1");
  const now = rank(
    toDispatchInput(state, {
      instant: at,
      today: local.date,
      // The window's own clock time: on clock-change days it can differ from `peakAt` by an hour.
      minutes: ahead && peak1 ? parseClock(peak1.start) : local.minutes,
    }),
  ).now;
  return now && { title: now.step.title, ...(ahead ? { peakAt: plan.peakAt } : {}) };
}
