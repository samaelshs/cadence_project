import type { ISODate } from "@/domain/types";
import { parseClock, weekday } from "@/engine/time";
import type { AppState } from "./state";

/**
 * Medication (ADR 0012): like a checklist item, but a missed dose matters
 * and so does a double one. A strict dose nags until it's marked taken, every
 * `repeatMinutes`, until `untilMinutes` after its time; the others are on the
 * summary card and in the evening check (ADR 0021); optional ones are only
 * logged. The log keeps when each dose was taken ("did I already?").
 * App-owned: added and edited in the app, never in the seed.
 */

export interface Medication {
  id: string;
  name: string;
  /** e.g. "1 capsule", "2.5 mg" */
  dose?: string;
  /** Target time "HH:MM". Only a strict dose is reminded at it. */
  time?: string;
  /** Weekdays (0 = Sunday). Every day if omitted. */
  days?: number[];
  /** Taken when needed or when remembered: logged, never nagged, never "missed". */
  optional?: boolean;
  /** "Must be taken on time": reminded at its time and again until taken. Needs a time. */
  strict?: boolean;
  /** Strict only: re-remind this often while not taken. Default 60. */
  repeatMinutes?: number;
  /** Strict only: stop reminding this long after the time. Default 360 (6 h). */
  untilMinutes?: number;
  notes?: string;
  archived?: boolean;
  /** First day it's tracked: earlier days show as "not tracked", never "missed". */
  since?: ISODate;
  /** Times the focus peaks (Concerta): the day's energy windows follow when it's taken (ADR 0014). */
  focusAnchor?: boolean;
  /** For the focus medication: minutes from taking it to peak 1. Default 40. */
  onsetMinutes?: number;
}

/** date → medication id → when it was taken (ISO instant). */
export type DoseLog = Record<ISODate, Record<string, string>>;

export const MED_DEFAULTS = { repeatMinutes: 60, untilMinutes: 360 } as const;

const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

export function validateMedication(m: Medication): string[] {
  const e: string[] = [];
  if (!m.id) e.push("missing id");
  if (!m.name.trim()) e.push("Name is required");
  if (m.name.length > 120) e.push("Keep the name under 120 characters");
  if (m.time !== undefined && !isTime(m.time)) e.push("Time must be HH:MM");
  if (m.strict && !m.optional && !m.focusAnchor && !m.time) e.push("Must be taken on time: set the time");
  if (m.days && (!m.days.length || m.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)))
    e.push("Pick at least one day");
  if (m.repeatMinutes !== undefined && !(m.repeatMinutes >= 15 && m.repeatMinutes <= 240))
    e.push("Repeat every 15–240 minutes");
  if (m.untilMinutes !== undefined && !(m.untilMinutes >= 30 && m.untilMinutes <= 720))
    e.push("Keep reminding for 30 minutes to 12 hours");
  if (m.onsetMinutes !== undefined && !(m.onsetMinutes >= 0 && m.onsetMinutes <= 180))
    e.push("Kicks in after 0–180 minutes");
  return e;
}

export function upsertMedication(state: AppState, m: Medication): AppState {
  if (validateMedication(m).length) return state;
  const clean: Medication = {
    ...m,
    name: m.name.trim(),
    dose: m.dose?.trim() || undefined,
    notes: m.notes?.trim() || undefined,
    days: m.days && m.days.length < 7 ? [...new Set(m.days)].sort() : undefined,
  };
  // Only one medication times the peaks.
  const list = (state.medications ?? []).map((x) =>
    clean.focusAnchor && x.id !== m.id && x.focusAnchor ? { ...x, focusAnchor: undefined } : x,
  );
  return {
    ...state,
    medications: list.some((x) => x.id === m.id)
      ? list.map((x) => (x.id === m.id ? clean : x))
      : [...list, clean],
  };
}

/** Correct when a dose was taken (e.g. logged late). Only changes a dose already marked taken. */
export function setDoseTime(state: AppState, id: string, date: ISODate, at: string): AppState {
  const day = state.doseLog?.[date];
  if (!day?.[id] || day[id] === at || Number.isNaN(Date.parse(at))) return state;
  return { ...state, doseLog: { ...state.doseLog, [date]: { ...day, [id]: at } } };
}

/**
 * Mark doses taken (at = instant) or not (at = null). Taking an already
 * taken dose keeps the first time, so a replay or a double tap from the
 * notification changes nothing.
 */
export function setDoses(state: AppState, ids: string[], date: ISODate, at: string | null): AppState {
  const known = new Set((state.medications ?? []).map((m) => m.id));
  const day = { ...(state.doseLog?.[date] ?? {}) };
  let changed = false;
  for (const id of ids) {
    if (!known.has(id)) continue;
    if (at && !day[id]) {
      day[id] = at;
      changed = true;
    } else if (!at && day[id]) {
      delete day[id];
      changed = true;
    }
  }
  if (!changed) return state;
  return { ...state, doseLog: { ...(state.doseLog ?? {}), [date]: day } };
}

export const scheduledOn = (m: Medication, date: ISODate) =>
  !m.archived && (!m.days || m.days.includes(weekday(date)));

/**
 * Reminded at its own time: marked strict, or the focus medication (which has
 * its own nudges). The rest wait for the evening check.
 */
export const isTimeCritical = (m: Medication) => !m.optional && (!!m.focusAnchor || (!!m.strict && !!m.time));

/** Required doses scheduled on that day and not logged yet, in time order. */
export const dosesLeft = (state: AppState, date: ISODate): Medication[] =>
  medsForDay(state, date)
    .items.filter((x) => !x.med.optional && !x.takenAt)
    .map((x) => x.med);

/** Required doses taken on one weekday only (e.g. an injection) and scheduled on that day. */
export const weeklyDosesOn = (state: AppState, date: ISODate): Medication[] =>
  (state.medications ?? []).filter((m) => !m.optional && m.days?.length === 1 && scheduledOn(m, date));

/** Scheduled on that day and already being tracked then. */
export const trackedOn = (m: Medication, date: ISODate) =>
  scheduledOn(m, date) && (!m.since || date >= m.since);

const byTime = (a: Medication, b: Medication) =>
  (a.time ?? "99").localeCompare(b.time ?? "99") || a.name.localeCompare(b.name);

/** Today's list: scheduled ones (with when they were taken), then optional ones not scheduled today. */
export function medsForDay(state: AppState, date: ISODate) {
  const log = state.doseLog?.[date] ?? {};
  const active = (state.medications ?? []).filter((m) => !m.archived);
  const today = active.filter((m) => scheduledOn(m, date)).sort(byTime);
  return {
    items: today.map((m) => ({ med: m, takenAt: log[m.id] as string | undefined })),
    /** Count only the required ones: optional doses can't be "missed". */
    required: today.filter((m) => !m.optional).length,
    taken: today.filter((m) => !m.optional && log[m.id]).length,
  };
}

/** The last time a medication was taken, looking back up to `days` days. */
export function lastTaken(state: AppState, id: string): string | undefined {
  let best: string | undefined;
  for (const day of Object.values(state.doseLog ?? {})) {
    const at = day[id];
    if (at && (!best || at > best)) best = at;
  }
  return best;
}

/**
 * Strict doses due for a reminder now: scheduled today, with a time, not taken, and inside [time, time + until). Grouped by time, so pills
 * taken together come as one notification. `round` counts the repeats.
 */
export function dueDoses(state: AppState, date: ISODate, minutes: number) {
  const log = state.doseLog?.[date] ?? {};
  const groups = new Map<string, { time: string; round: number; meds: Medication[] }>();
  for (const m of state.medications ?? []) {
    // The focus medication has its own nudges (focus.ts), worded for it.
    if (!isTimeCritical(m) || m.focusAnchor || !m.time || !scheduledOn(m, date) || log[m.id]) continue;
    const since = minutes - parseClock(m.time);
    if (since < 0 || since >= (m.untilMinutes ?? MED_DEFAULTS.untilMinutes)) continue;
    const round = Math.floor(since / (m.repeatMinutes ?? MED_DEFAULTS.repeatMinutes));
    const g = groups.get(m.time) ?? { time: m.time, round, meds: [] };
    g.round = Math.min(g.round, round);
    g.meds.push(m);
    groups.set(m.time, g);
  }
  return [...groups.values()].sort((a, b) => a.time.localeCompare(b.time));
}
