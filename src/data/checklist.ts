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

/** Is it expected that day? Never before the day it was added. */
export const appliesOn = (r: Routine, date: ISODate) =>
  (!r.addedOn || date >= r.addedOn) &&
  (r.date ? r.date === date : !r.days || r.days.includes(weekday(date)));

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
  if (r.addedOn !== undefined && !isDate(r.addedOn)) e.push("addedOn must be a date");
  return e;
}

/**
 * Add or change a checklist item made in the app. An edit keeps the item's
 * original `addedOn` (or its absence). One-day items are dropped 60 days
 * after their date.
 */
export function upsertMyRoutine(state: AppState, r: Routine): AppState {
  if (validateRoutine(r).length || state.routines.some((x) => x.id === r.id)) return state;
  const old = state.myRoutines?.find((x) => x.id === r.id);
  const { addedOn: added, ...rest } = r;
  const addedOn = old ? old.addedOn : added;
  const clean: Routine = { ...rest, title: r.title.trim(), ...(addedOn ? { addedOn } : {}) };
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

/**
 * Create a group's first steps. Does nothing if the group already has any,
 * so repeating it, or doing it on two devices, neither duplicates steps nor
 * undoes edits made since.
 */
export function setUpGroup(
  state: AppState,
  group: NonNullable<Routine["group"]>,
  routines: Routine[],
): AppState {
  if (state.myRoutines?.some((r) => r.group === group)) return state;
  return routines.reduce((s, r) => upsertMyRoutine(s, { ...r, group }), state);
}

/**
 * Put a group's steps in the order of `ids`. Steps not named (added on
 * another device meanwhile) keep their order after the named ones. The group
 * reuses its own `order` values, so its place among other items stays.
 */
export function reorderGroup(
  state: AppState,
  group: NonNullable<Routine["group"]>,
  ids: string[],
): AppState {
  const steps = groupSteps(state, group);
  const byId = new Map(steps.map((r) => [r.id, r]));
  const named = [...new Set(ids)].filter((id) => byId.has(id));
  const wanted = [...named, ...steps.map((r) => r.id).filter((id) => !named.includes(id))];
  const orders = new Map<string, number>();
  let last = -Infinity;
  wanted.forEach((id, i) => {
    last = Math.max(steps[i].order, last + 1); // strictly rising, even if two devices used the same value
    orders.set(id, last);
  });
  return {
    ...state,
    myRoutines: state.myRoutines?.map((r) => ({ ...r, order: orders.get(r.id) ?? r.order })),
  };
}

/** A group's steps, in order. Groups hold only items made in the app. */
export const groupSteps = (state: AppState, group: NonNullable<Routine["group"]>): Routine[] =>
  (state.myRoutines ?? [])
    .filter((r) => r.group === group)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

/** Next `order` for a new item, so it goes to the end of the list. */
export const nextOrder = (state: AppState) => Math.max(0, ...allRoutines(state).map((r) => r.order)) + 1;
