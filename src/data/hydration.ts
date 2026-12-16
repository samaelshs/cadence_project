import type { EnergyWindow, ISODate, ISODateTime } from "@/domain/types";
import { addDays, currentWindow, isSleep, parseClock, toLocal } from "@/engine/time";
import { liveWindows } from "./focus";
import type { AppState } from "./state";

/**
 * Hydration: nudges every N minutes while awake, and a water log.
 * The "water day" starts at 02:00, not midnight, so a glass at 01:00
 * counts for the evening it belongs to.
 */

export interface HydrationSettings {
  enabled: boolean;
  /** Minutes between nudges, counted from the last glass (or skip). */
  intervalMinutes: number;
  targetMl: number;
  /** The one-tap amount. */
  glassMl: number;
  /** "HH:MM": when a new water day starts. */
  dayStartsAt: string;
}

export const DEFAULT_HYDRATION: HydrationSettings = {
  enabled: true,
  intervalMinutes: 60,
  targetMl: 2000,
  glassMl: 250,
  dayStartsAt: "02:00",
};

export interface WaterEntry {
  /** Unique; for an answer to a nudge it's the nudge's key, so a double tap counts once. */
  id: string;
  at: ISODateTime;
  /** 0 means "skipped this nudge". */
  ml: number;
  /** Set when this answers a nudge. */
  reminderKey?: string;
}

export const hydrationOf = (state: AppState): HydrationSettings => ({
  ...DEFAULT_HYDRATION,
  ...state.hydration,
});

/** The water day an instant belongs to, and minutes since that day started. */
export function waterDay(instant: ISODateTime, timeZone: string, dayStartsAt: string): { day: ISODate; minute: number } {
  const { date, minutes } = toLocal(new Date(instant), timeZone);
  const start = parseClock(dayStartsAt);
  return minutes < start
    ? { day: addDays(date, -1), minute: minutes + 1440 - start }
    : { day: date, minute: minutes - start };
}

export function waterToday(state: AppState, instant: ISODateTime) {
  const h = hydrationOf(state);
  const tz = state.settings.timeZone;
  const { day } = waterDay(instant, tz, h.dayStartsAt);
  const entries = (state.waterLog ?? []).filter((e) => waterDay(e.at, tz, h.dayStartsAt).day === day);
  const answers = entries.filter((e) => e.reminderKey);
  return {
    day,
    entries,
    totalMl: entries.reduce((sum, e) => sum + e.ml, 0),
    targetMl: h.targetMl,
    /** Nudges answered today: drank vs skipped. */
    drank: answers.filter((e) => e.ml > 0).length,
    skipped: answers.filter((e) => e.ml === 0).length,
  };
}

/**
 * When the waking day starts, in minutes since the water day began: the end
 * of the first window that allows nothing (sleep). 0 if there's none.
 */
function wakeMinute(windows: EnergyWindow[], dayStart: number): number {
  const sleep = windows.find(isSleep);
  return sleep ? (parseClock(sleep.end) - dayStart + 1440) % 1440 : 0;
}

/**
 * The hydration nudge due now, if any. Due once `interval` has passed since
 * the last glass or skip (or since waking); repeats every interval while
 * unanswered. The key makes each one fire once.
 */
export function waterNudge(
  state: AppState,
  instant: ISODateTime,
): { key: string; glassMl: number; sinceMinutes: number } | undefined {
  const h = hydrationOf(state);
  if (!h.enabled || !(h.intervalMinutes >= 15)) return undefined;
  const tz = state.settings.timeZone;
  const { minutes } = toLocal(new Date(instant), tz);
  const w = currentWindow(liveWindows(state, instant), minutes);
  if (!w || isSleep(w)) return undefined; // asleep

  const dayStart = parseClock(h.dayStartsAt);
  const now = waterDay(instant, tz, h.dayStartsAt);
  const today = waterToday(state, instant);
  const last = Math.max(
    wakeMinute(state.settings.windows, dayStart),
    ...today.entries.map((e) => waterDay(e.at, tz, h.dayStartsAt).minute),
  );
  const n = Math.floor((now.minute - last) / h.intervalMinutes);
  if (n < 1) return undefined;
  return { key: `water:${now.day}:${last}:${n}`, glassMl: h.glassMl, sinceMinutes: now.minute - last };
}

// ---------------------------------------------------------------- actions

/** Add a water entry. Idempotent by id: replays and double taps count once. */
export function logWater(state: AppState, e: WaterEntry): AppState {
  const log = state.waterLog ?? [];
  if (log.some((x) => x.id === e.id) || !(e.ml >= 0 && e.ml <= 3000)) return state;
  return { ...state, waterLog: [...log, e].slice(-2000) };
}

export function removeWater(state: AppState, id: string): AppState {
  return { ...state, waterLog: (state.waterLog ?? []).filter((x) => x.id !== id) };
}

export function setHydration(state: AppState, settings: HydrationSettings): AppState {
  const ok =
    settings.intervalMinutes >= 15 &&
    settings.targetMl > 0 &&
    settings.glassMl > 0 &&
    /^\d{2}:\d{2}$/.test(settings.dayStartsAt);
  return ok ? { ...state, hydration: settings } : state;
}
