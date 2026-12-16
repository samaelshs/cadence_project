import type { ISODate, Routine } from "@/domain/types";
import { weekday } from "@/engine/time";
import type { AppState } from "./state";

/**
 * The daily checklist. Items from the seed (`state.routines`) are replaced
 * on every seed merge, so items added in the app live apart, in
 * `state.myRoutines` (every day, some weekdays, or one date only), and seed
 * items removed in the app are listed in `state.hiddenRoutines`.
 */

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** Every checklist item, seed and app, minus the ones removed in the app. */
export function allRoutines(state: AppState): Routine[] {
  const hidden = new Set(state.hiddenRoutines ?? []);
  return [...state.routines.filter((r) => !hidden.has(r.id)), ...(state.myRoutines ?? [])];
}

export const appliesOn = (r: Routine, date: ISODate) =>
  r.date ? r.date === date : !r.days || r.days.includes(weekday(date));

/** The checklist for one day, in chain order, then by time. */
export function checklistFor(state: AppState, date: ISODate): Routine[] {
  return allRoutines(state)
    .filter((r) => appliesOn(r, date))
    .sort((a, b) => a.order - b.order || (a.time ?? "99").localeCompare(b.time ?? "99"));
}

export function validateRoutine(r: Routine): string[] {
  const e: string[] = [];
  if (!r.id) e.push("missing id");
  if (!r.title.trim()) e.push("What to tick is required");
  if (r.title.length > 200) e.push("Keep it under 200 characters");
  if (r.time !== undefined && !isTime(r.time)) e.push("Time must be HH:MM");
  if (r.date !== undefined && !isDate(r.date)) e.push("Pick a date");
  return e;
}

/** Add or change a checklist item made in the app. One-day items are dropped 60 days after their date. */
export function upsertMyRoutine(state: AppState, r: Routine): AppState {
  if (validateRoutine(r).length || state.routines.some((x) => x.id === r.id)) return state;
  const clean: Routine = { ...r, title: r.title.trim() };
  const cutoff = r.date ? new Date(Date.parse(r.date) - 60 * 86_400_000).toISOString().slice(0, 10) : "";
  const list = (state.myRoutines ?? []).filter((x) => x.id !== r.id && (!x.date || x.date >= cutoff));
  return { ...state, myRoutines: [...list, clean] };
}

/** Remove a checklist item: deleted if made in the app, hidden if it comes from the seed. */
export function removeRoutine(state: AppState, id: string): AppState {
  if (state.myRoutines?.some((x) => x.id === id))
    return { ...state, myRoutines: state.myRoutines.filter((x) => x.id !== id) };
  if (state.routines.some((x) => x.id === id) && !state.hiddenRoutines?.includes(id))
    return { ...state, hiddenRoutines: [...(state.hiddenRoutines ?? []), id] };
  return state;
}

/** Next `order` for a new item, so it goes to the end of the list. */
export const nextOrder = (state: AppState) => Math.max(0, ...allRoutines(state).map((r) => r.order)) + 1;
