import type { ISODate, ISODateTime } from "@/domain/types";
import { addDays } from "@/engine/time";
import { hydrationOf, waterDay } from "./hydration";
import type { AppState } from "./state";

/**
 * Tallies (ADR 0016): one-tap counters for habits to keep an eye on, such
 * as energy drinks or sugary food. Each tap is an entry with its own id and
 * time. A tally may have a daily limit and a streak threshold ("N days in a
 * row with at least one"); going past either shows in the panel and the
 * weekly review, never as a push. Days follow the water day (02:00 → 02:00).
 */

export interface Tally {
  id: string;
  name: string;
  /** More than this in a day is "over". Missing: no limit. */
  dailyLimit?: number;
  /** This many days in a row with at least one is flagged. Missing: no streak rule. */
  streakAt?: number;
  /** When it was added: earlier days count as not tracked, not as zero. */
  createdAt: ISODateTime;
}

export interface TallyEntry {
  /** A random UUID: a replayed action counts once. */
  id: string;
  tallyId: string;
  at: ISODateTime;
}

const MAX_ENTRIES = 5000;
const MAX_NAME = 60;

/** The tally day an instant belongs to: the same boundary as the water day. */
export function tallyDay(state: AppState, at: ISODateTime): ISODate {
  return waterDay(at, state.settings.timeZone, hydrationOf(state).dayStartsAt).day;
}

/** More than the limit; without a limit, never over. */
export const isOver = (count: number, limit: number | undefined) => limit !== undefined && count > limit;

/** Entries per tally day, for one tally. */
export function countsByDay(state: AppState, tallyId: string): Map<ISODate, number> {
  const out = new Map<ISODate, number>();
  for (const e of state.tallyLog ?? []) {
    if (e.tallyId !== tallyId) continue;
    const d = tallyDay(state, e.at);
    out.set(d, (out.get(d) ?? 0) + 1);
  }
  return out;
}

/** Days in a row with at least one, ending on `day` (0 if `day` has none). */
export function streakEndingOn(counts: Map<ISODate, number>, day: ISODate): number {
  let n = 0;
  for (let d = day; (counts.get(d) ?? 0) > 0; d = addDays(d, -1)) n++;
  return n;
}

/** The first tracked day: the day it was added, or its first entry if earlier. */
function firstDay(state: AppState, t: Tally, counts: Map<ISODate, number>): ISODate {
  const days = [tallyDay(state, t.createdAt), ...counts.keys()];
  return days.reduce((a, b) => (a < b ? a : b));
}

export interface TallyNow {
  tally: Tally;
  count: number;
  over: boolean;
  /**
   * Days in a row with at least one, through today, or through yesterday
   * while today has none yet: the streak only ends after a whole day at zero.
   */
  streak: number;
  /** The streak has reached the tally's threshold. */
  streakHit: boolean;
  /** The latest entry of today, for undo. */
  lastTodayId?: string;
}

/** Every tally as it stands today, in the user's order. */
export function talliesToday(state: AppState, instant: ISODateTime): TallyNow[] {
  const today = tallyDay(state, instant);
  return (state.tallies ?? []).map((tally) => {
    const counts = countsByDay(state, tally.id);
    const count = counts.get(today) ?? 0;
    const streak = streakEndingOn(counts, count > 0 ? today : addDays(today, -1));
    return {
      tally,
      count,
      over: isOver(count, tally.dailyLimit),
      streak,
      streakHit: tally.streakAt !== undefined && streak >= tally.streakAt,
      lastTodayId: latestToday(state, tally.id, instant),
    };
  });
}

/** Id of the most recent entry of today for a tally (what undo removes). */
export function latestToday(state: AppState, tallyId: string, instant: ISODateTime): string | undefined {
  const today = tallyDay(state, instant);
  let best: TallyEntry | undefined;
  for (const e of state.tallyLog ?? []) {
    if (e.tallyId !== tallyId || tallyDay(state, e.at) !== today) continue;
    if (!best || e.at >= best.at) best = e;
  }
  return best?.id;
}

// ---------------------------------------------------------------- weekly review

export interface TallyWeekRow {
  tally: Tally;
  total: number;
  /** Monday to Sunday; null before the tally existed or after today. */
  days: { date: ISODate; count: number | null; over: boolean }[];
  overDays: ISODate[];
  /**
   * Longest run of days with at least one that ends this week, counting
   * days before Monday too. Only for tallies with a streak threshold.
   */
  longestStreak?: { days: number; from: ISODate; to: ISODate; hit: boolean };
}

/**
 * Tallies for the week starting `weekStart` (a Monday), up to today's
 * tally day. Empty when there are no tallies or no entries that week.
 */
export function tallyWeek(state: AppState, weekStart: ISODate, instant: ISODateTime): TallyWeekRow[] {
  const weekEnd = addDays(weekStart, 6);
  const today = tallyDay(state, instant);
  const rows = (state.tallies ?? [])
    .map((tally): TallyWeekRow | undefined => {
      const counts = countsByDay(state, tally.id);
      const first = firstDay(state, tally, counts);
      if (first > weekEnd) return undefined; // added after this week
      const days = Array.from({ length: 7 }, (_, i) => {
        const date = addDays(weekStart, i);
        const count = date < first || date > today ? null : (counts.get(date) ?? 0);
        return { date, count, over: count !== null && isOver(count, tally.dailyLimit) };
      });
      let longestStreak: TallyWeekRow["longestStreak"];
      if (tally.streakAt !== undefined) {
        for (const d of days) {
          const n = d.count ? streakEndingOn(counts, d.date) : 0;
          if (n > 0 && n > (longestStreak?.days ?? 0))
            longestStreak = {
              days: n,
              from: addDays(d.date, -(n - 1)),
              to: d.date,
              hit: n >= tally.streakAt,
            };
        }
      }
      return {
        tally,
        total: days.reduce((s, d) => s + (d.count ?? 0), 0),
        days,
        overDays: days.filter((d) => d.over).map((d) => d.date),
        longestStreak,
      };
    })
    .filter((r): r is TallyWeekRow => r !== undefined);
  return rows.some((r) => r.total > 0) ? rows : [];
}

// ---------------------------------------------------------------- reports

/** Count per tally day for the last `days` days, in the style of the water report. */
export function tallyReport(state: AppState, instant: ISODateTime, days = 14) {
  const now = tallyDay(state, instant);
  return (state.tallies ?? []).map((tally) => {
    const counts = countsByDay(state, tally.id);
    const first = firstDay(state, tally, counts);
    const daily = Array.from({ length: days }, (_, i) => {
      const date = addDays(now, i - (days - 1));
      const count = date < first ? null : (counts.get(date) ?? 0);
      return { date, count, partial: date === now, over: count !== null && isOver(count, tally.dailyLimit) };
    });
    return {
      tally,
      daily,
      total: daily.reduce((s, d) => s + (d.count ?? 0), 0),
      overDays: daily.filter((d) => d.over).length,
    };
  });
}

// ---------------------------------------------------------------- actions

const wholeAtLeast = (n: number | undefined, min: number) =>
  n === undefined || (Number.isInteger(n) && n >= min);

export function validateTally(t: Tally): string[] {
  const e: string[] = [];
  if (!t.id) e.push("missing id");
  if (!t.name.trim()) e.push("Name is required");
  if (t.name.trim().length > MAX_NAME) e.push(`Keep the name under ${MAX_NAME} characters`);
  if (!wholeAtLeast(t.dailyLimit, 0)) e.push("The daily limit is a whole number, 0 or more");
  if (!wholeAtLeast(t.streakAt, 2)) e.push("The streak is a whole number of days, 2 or more");
  if (Number.isNaN(Date.parse(t.createdAt))) e.push("missing createdAt");
  return e;
}

/** Add a tally, or rename it / change its rules. Keeps its place and its original createdAt. */
export function upsertTally(state: AppState, t: Tally): AppState {
  if (validateTally(t).length) return state;
  const list = state.tallies ?? [];
  const old = list.find((x) => x.id === t.id);
  const clean: Tally = {
    id: t.id,
    name: t.name.trim(),
    createdAt: old?.createdAt ?? t.createdAt,
    ...(t.dailyLimit !== undefined ? { dailyLimit: t.dailyLimit } : {}),
    ...(t.streakAt !== undefined ? { streakAt: t.streakAt } : {}),
  };
  return { ...state, tallies: old ? list.map((x) => (x.id === t.id ? clean : x)) : [...list, clean] };
}

/** Remove a tally and all its entries. */
export function removeTally(state: AppState, id: string): AppState {
  const list = state.tallies ?? [];
  if (!list.some((x) => x.id === id)) return state;
  return {
    ...state,
    tallies: list.filter((x) => x.id !== id),
    tallyLog: (state.tallyLog ?? []).filter((e) => e.tallyId !== id),
  };
}

/**
 * Put tallies in the given order. Ids it doesn't know are ignored; tallies
 * it doesn't name (e.g. added on another device meanwhile) keep their
 * relative order at the end.
 */
export function reorderTallies(state: AppState, ids: string[]): AppState {
  const list = state.tallies ?? [];
  const byId = new Map(list.map((t) => [t.id, t]));
  const named = [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
  const seen = new Set(named.map((t) => t.id));
  return { ...state, tallies: [...named, ...list.filter((t) => !seen.has(t.id))] };
}

/** Add an entry. Idempotent by id; ignored if the tally doesn't exist (e.g. removed meanwhile). */
export function logTally(state: AppState, e: TallyEntry): AppState {
  const log = state.tallyLog ?? [];
  if (!e.id || Number.isNaN(Date.parse(e.at))) return state;
  if (log.some((x) => x.id === e.id) || !(state.tallies ?? []).some((t) => t.id === e.tallyId)) return state;
  return { ...state, tallyLog: [...log, e].slice(-MAX_ENTRIES) };
}

export function removeTallyEntry(state: AppState, id: string): AppState {
  const log = state.tallyLog ?? [];
  if (!log.some((x) => x.id === id)) return state;
  return { ...state, tallyLog: log.filter((x) => x.id !== id) };
}
