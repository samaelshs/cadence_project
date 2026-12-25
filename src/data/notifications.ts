import { isOpen, projectObligations } from "@/engine/progress";
import type { AppState } from "./state";

/**
 * Closing notifications that are no longer needed (ADR 0004, "Clearing
 * resolved notifications"). The service worker stores this on each
 * notification (`notification.data`); the app checks it against the state
 * and closes what has been dealt with. Conservative: anything it doesn't
 * recognise, or that lacks the fields, stays open.
 */
export interface NotificationData {
  url?: string;
  key?: string;
  /** When the state behind the reminder was read (ISO instant). */
  sentAt?: string;
  water?: { key?: string };
  dose?: { ids?: string[]; date?: string };
  overrun?: { startedAt?: string };
  deadlines?: { ids?: string[] };
  /** It says more than its doses (tomorrow's appointments), so logging them doesn't close it. */
  rest?: string;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isString = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isTime = (x: unknown): x is string => isString(x) && !Number.isNaN(Date.parse(x));

/** True only when the thing the notification is about has been done. */
export function isResolved(data: unknown, state: AppState): boolean {
  if (!isObject(data)) return false;
  const { water, dose, overrun, deadlines, rest, sentAt } = data as NotificationData;

  // Hydration: any glass or skip logged after the nudge was sent.
  if (isObject(water)) {
    if (!isTime(sentAt)) return false;
    const sent = Date.parse(sentAt);
    return (state.waterLog ?? []).some((e) => Date.parse(e.at) > sent);
  }

  // Medication (timed, focus or the evening check): every dose it covers is logged as taken for its date.
  if (isObject(dose)) {
    if (isString(rest)) return false; // the evening check also lists an appointment
    const { ids, date } = dose;
    if (!isString(date) || !Array.isArray(ids) || ids.length === 0 || !ids.every(isString)) return false;
    const taken = state.doseLog?.[date] ?? {};
    return ids.every((id) => !!taken[id]);
  }

  // Block overrun: that block is no longer running.
  if (isObject(overrun)) {
    if (!isTime(overrun.startedAt)) return false;
    return !state.active || state.active.startedAt !== overrun.startedAt;
  }

  // Deadlines: every obligation it lists is finished or no longer active. One
  // that isn't in the state at all proves nothing, so it stays open.
  if (isObject(deadlines)) {
    const { ids } = deadlines;
    if (!Array.isArray(ids) || ids.length === 0) return false;
    const known = new Map(
      projectObligations(state.obligations, state.steps, state.sessions).map((o) => [o.id, o]),
    );
    return ids.every((id) => {
      const o = known.get(id);
      return !!o && !isOpen(o);
    });
  }

  // Everything else stays, the summary card included: it's refreshed, never closed.
  return false;
}
