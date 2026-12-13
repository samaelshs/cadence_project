import type { ISODate } from "@/domain/types";
import { parseClock } from "@/engine/time";
import type { AppState } from "./state";

/**
 * Dated to-dos (ADR 0011): one-off things for a given day, like "call the
 * nutritionist to reschedule" on Monday. Not planned work (that's steps):
 * no estimate, no energy window. Shown on that day's panel, overdue until
 * done; a time makes them push-remind at that time.
 */

export interface Todo {
  id: string;
  title: string;
  date: ISODate;
  /** "HH:MM" local; with a time, a push goes out then. */
  time?: string;
  notes?: string;
  done: boolean;
  /** Linked appointment, e.g. "call to reschedule" (shown with it). */
  appointmentId?: string;
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export function validateTodo(t: Todo): string[] {
  const e: string[] = [];
  if (!t.id) e.push("missing id");
  if (!t.title.trim()) e.push("What to do is required");
  if (t.title.length > 300) e.push("Keep it under 300 characters");
  if (!isDate(t.date)) e.push("Pick a date");
  if (t.time !== undefined && !isTime(t.time)) e.push("Time must be HH:MM");
  return e;
}

export function upsertTodo(state: AppState, t: Todo): AppState {
  if (validateTodo(t).length) return state;
  const clean: Todo = { ...t, title: t.title.trim(), notes: t.notes?.trim() || undefined };
  const list = state.todos ?? [];
  return {
    ...state,
    todos: list.some((x) => x.id === t.id) ? list.map((x) => (x.id === t.id ? clean : x)) : [...list, clean],
  };
}

export function setTodoDone(state: AppState, id: string, done: boolean): AppState {
  const list = state.todos ?? [];
  if (!list.some((x) => x.id === id)) return state;
  return { ...state, todos: list.map((x) => (x.id === id ? { ...x, done } : x)) };
}

export function deleteTodo(state: AppState, id: string): AppState {
  const list = state.todos ?? [];
  if (!list.some((x) => x.id === id)) return state;
  return { ...state, todos: list.filter((x) => x.id !== id) };
}

const byWhen = (a: Todo, b: Todo) =>
  a.date.localeCompare(b.date) || (a.time ?? "99").localeCompare(b.time ?? "99");

/** Open to-dos: overdue, today, and the next `days` days. */
export function todoBuckets(state: AppState, today: ISODate, until: ISODate) {
  const open = (state.todos ?? []).filter((t) => !t.done).sort(byWhen);
  return {
    overdue: open.filter((t) => t.date < today),
    today: open.filter((t) => t.date === today),
    upcoming: open.filter((t) => t.date > today && t.date <= until),
    later: open.filter((t) => t.date > until).length,
    doneToday: (state.todos ?? []).filter((t) => t.done && t.date === today).length,
  };
}

/**
 * When the day's untimed to-dos are announced: the start of the first focus
 * window (when work starts), else 10:00. Minutes after midnight.
 */
export function todoDigestMinutes(state: AppState): number {
  const starts = state.settings.windows
    .filter((w) => w.allowed.includes("heavy") || w.allowed.includes("medium"))
    .map((w) => parseClock(w.start));
  return starts.length ? Math.min(...starts) : 600;
}
