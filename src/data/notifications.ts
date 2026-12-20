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
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isString = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isTime = (x: unknown): x is string => isString(x) && !Number.isNaN(Date.parse(x));

/** True only when the thing the notification is about has been done. */
export function isResolved(data: unknown, state: AppState): boolean {
  if (!isObject(data)) return false;
  const { water, dose, overrun, sentAt } = data as NotificationData;

  // Hydration: any glass or skip logged after the nudge was sent.
  if (isObject(water)) {
    if (!isTime(sentAt)) return false;
    const sent = Date.parse(sentAt);
    return (state.waterLog ?? []).some((e) => Date.parse(e.at) > sent);
  }

  // Medication (timed or focus): every dose it covers is logged as taken for its date.
  if (isObject(dose)) {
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

  return false;
}
