import type { EnergyWindow, ISODate, ISODateTime, LoadClass } from "@/domain/types";
import { addDays, isSleep, parseClock, toLocal } from "@/engine/time";
import { localToISO } from "./appointments";
import type { Medication } from "./meds";
import type { AppState } from "./state";

/**
 * Focus peaks timed from the focus medication (ADR 0014). The seed's
 * windows are a fixed clock; with a medication marked `focusAnchor`
 * (Concerta), the day's windows follow when it was actually taken:
 *
 *   wake → dose            pre-activation (the seed's "pre" rules)
 *   dose → +onset          kicking in: bathroom, breakfast, other meds; no tasks
 *   then peak 1 → dip → peak 2, each with its own length
 *   peak 2 end → screens off   low load
 *   screens off → wake     sleep
 *
 * Until the dose is logged, the planned time is used (the medication's time,
 * else 12:00). Screens off is soft: a peak 2 that would run past it by less
 * than `screensOffGraceMinutes` ends at screens off; by more, screens off
 * moves to the end of peak 2.
 */

export interface FocusPlan {
  /** Planned dose time when the medication has none. */
  defaultDose: string;
  /** Peak 1 starts this long after the dose (unless the medication says otherwise). */
  onsetMinutes: number;
  peak1Minutes: number;
  dipMinutes: number;
  peak2Minutes: number;
  /** Peak 2 past screens off by less than this ends at screens off; by more, it pushes screens off. */
  screensOffGraceMinutes: number;
}

export const FOCUS_DEFAULTS: FocusPlan = {
  defaultDose: "12:00",
  onsetMinutes: 40,
  peak1Minutes: 270,
  dipMinutes: 90,
  peak2Minutes: 270,
  screensOffGraceMinutes: 60,
};

/** The medication that times the peaks, if one is marked. */
export const focusMed = (state: AppState): Medication | undefined =>
  state.medications?.find((m) => m.focusAnchor && !m.archived);

const hhmm = (m: number) => {
  const x = ((Math.round(m) % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
};

const DEFAULT_RULES: Record<string, { allowed: LoadClass[]; preferred: LoadClass[]; label: string }> = {
  pre: { allowed: ["light", "physical"], preferred: ["physical"], label: "pre-activation" },
  peak1: { allowed: ["heavy", "medium", "light", "physical"], preferred: ["heavy"], label: "peak 1" },
  dip: { allowed: ["light", "physical"], preferred: ["light"], label: "dip" },
  peak2: { allowed: ["medium", "light", "physical"], preferred: ["medium"], label: "peak 2" },
  low: { allowed: ["light"], preferred: ["light"], label: "low load" },
};

export interface FocusDay {
  /** The day the plan belongs to (before waking, still yesterday's). */
  day: ISODate;
  /** When the dose was taken, or undefined if not logged yet. */
  takenAt?: ISODateTime;
  /** The dose time the windows are built from (taken, else planned), as an instant. */
  doseAt: ISODateTime;
  /** Peak 1 start, as an instant. */
  peakAt: ISODateTime;
  /** Windows for that day, as clock times. */
  windows: EnergyWindow[];
}

/** The windows in force now, with the dose they're timed from (undefined: fixed seed windows). */
export function focusDay(state: AppState, instant: ISODateTime): FocusDay | undefined {
  const med = focusMed(state);
  const base = state.settings.windows;
  const sleep = base.find(isSleep);
  if (!med || !sleep) return undefined;
  const plan = { ...FOCUS_DEFAULTS, ...state.focusPlan };
  const onset = med.onsetMinutes ?? plan.onsetMinutes;
  const tz = state.settings.timeZone;

  const wake = parseClock(sleep.end);
  let screensOff = parseClock(sleep.start);
  if (screensOff <= wake) screensOff += 1440;

  const local = toLocal(new Date(instant), tz);
  const day = local.minutes < wake ? addDays(local.date, -1) : local.date;
  const takenAt = state.doseLog?.[day]?.[med.id];
  const dayStart = Date.parse(localToISO(day, "00:00", tz));
  const dose = takenAt
    ? Math.round((Date.parse(takenAt) - dayStart) / 60_000)
    : parseClock(med.time ?? plan.defaultDose);

  const p1 = dose + onset;
  const p1e = p1 + plan.peak1Minutes;
  const de = p1e + plan.dipMinutes;
  let p2e = de + plan.peak2Minutes;
  if (p2e > screensOff) {
    if (p2e - screensOff < plan.screensOffGraceMinutes) p2e = Math.max(de, screensOff);
    else screensOff = p2e;
  }

  const rules = (id: string) => {
    const w = base.find((x) => x.id === id);
    const d = DEFAULT_RULES[id];
    return { label: w?.label ?? d.label, allowed: w?.allowed ?? d.allowed, preferred: w?.preferred ?? d.preferred };
  };
  const out: EnergyWindow[] = [];
  const add = (id: string, from: number, to: number, r: Omit<EnergyWindow, "id" | "start" | "end">) => {
    if (to - from >= 1) out.push({ id, start: hhmm(from), end: hhmm(to), ...r });
  };
  add("kick", dose, p1, {
    label: `${med.name} kicking in`,
    allowed: [],
    preferred: [],
    awake: true,
  });
  add("peak1", p1, p1e, rules("peak1"));
  add("dip", p1e, de, rules("dip"));
  add("peak2", de, p2e, rules("peak2"));
  add("low", p2e, screensOff, rules("low"));
  add("pre", wake, dose, rules("pre"));
  add(sleep.id, screensOff, wake + 1440, {
    label: sleep.label,
    allowed: [],
    preferred: [],
  });

  return {
    day,
    takenAt,
    doseAt: new Date(dayStart + dose * 60_000).toISOString(),
    peakAt: new Date(dayStart + p1 * 60_000).toISOString(),
    // Earlier entries win where clock times wrap, so the dose-timed windows come first.
    windows: out,
  };
}

/** The energy windows in force at `instant`: dose-timed if a focus medication is set, else the seed's. */
export const liveWindows = (state: AppState, instant: ISODateTime): EnergyWindow[] =>
  focusDay(state, instant)?.windows ?? state.settings.windows;

/** Notifications about the focus dose not logged yet: at the planned time, then 45 min and 2 h later. */
export const FOCUS_NUDGES_MIN = [0, 45, 120];

export function focusDoseNudge(
  state: AppState,
  instant: ISODateTime,
): { round: number; day: ISODate; med: Medication; planned: string } | undefined {
  const med = focusMed(state);
  const f = focusDay(state, instant);
  if (!med || !f || f.takenAt) return undefined;
  const tz = state.settings.timeZone;
  const { date, minutes } = toLocal(new Date(instant), tz);
  if (date !== f.day) return undefined;
  if (med.days && !med.days.includes(new Date(`${date}T12:00:00Z`).getUTCDay())) return undefined;
  const planned = med.time ?? { ...FOCUS_DEFAULTS, ...state.focusPlan }.defaultDose;
  const since = minutes - parseClock(planned);
  if (since < 0 || since >= 180) return undefined;
  let round = 0;
  FOCUS_NUDGES_MIN.forEach((m, i) => {
    if (since >= m) round = i;
  });
  return { round, day: date, med, planned };
}
