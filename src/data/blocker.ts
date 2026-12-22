import type { ISODate, ISODateTime } from "@/domain/types";
import { addDays, parseClock, toLocal, weekday } from "@/engine/time";
import { localToISO } from "./appointments";
import { focusDay, focusMed, type FocusDay } from "./focus";
import { breakDue, type Action, type AppState } from "./state";
import { mondayOf } from "./weekly";

/**
 * Phone blocker (ADR 0018): when distracting apps are blocked on the phone.
 * Cadence can't block apps; it sends these times to MacroDroid, which does.
 * Everything here is pure: the plan is worked out from the synced state.
 *
 * Blocked now = now >= passUntil AND (peakFrom <= now < peakUntil OR now < studyUntil)
 */

/** Absolute times in epoch seconds; 0 = none. */
export interface BlockPlan {
  /** Peak 1 only. Peak 2 is blocked only through sessions and their breaks. */
  peakFrom: number;
  peakUntil: number;
  /** A running session (planned end + a cap), or the break after one. */
  studyUntil: number;
  /** End of the latest pass. */
  passUntil: number;
}

export const NO_BLOCK: BlockPlan = { peakFrom: 0, peakUntil: 0, studyUntil: 0, passUntil: 0 };

/** A session blocks until its planned end plus this: overruns count, a forgotten session doesn't block forever. */
export const SESSION_GRACE_MINUTES = 120;
export const PASS_MINUTES = 90;
export const PASSES_PER_WEEK = 2;
/** A day off set during peak 1 takes effect after this. */
export const DAY_OFF_DELAY_MINUTES = 10;
/** With a block now or coming up, the plan is sent again after this long. */
export const RESEND_AFTER_MINUTES = 60;

export interface BlockPass {
  /** A random id: a repeated action counts once. */
  id: string;
  at: ISODateTime;
}

const MIN = 60_000;
const DAY_MIN = 1440;
const secs = (ms: number) => Math.floor(ms / 1000);
export const epochSeconds = (instant: ISODateTime) => secs(Date.parse(instant));

// ---------------------------------------------------------------- the plan

/**
 * Peak 1 as epoch milliseconds. A logged dose is a real instant; a planned one is
 * a clock time, so it's converted on its own date (on the two clock-change
 * days "12:00" isn't 12 hours after midnight).
 */
function peakOne(f: FocusDay, timeZone: string): { from: number; until: number } | undefined {
  const w = f.windows.find((x) => x.id === "peak1");
  if (!w) return undefined;
  const length = (parseClock(w.end) - parseClock(w.start) + DAY_MIN) % DAY_MIN; // may cross midnight
  const doseAt = Date.parse(f.doseAt);
  let dose = doseAt;
  if (!f.takenAt) {
    const m = Math.round((doseAt - Date.parse(localToISO(f.day, "00:00", timeZone))) / MIN);
    const clock = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    dose = Date.parse(localToISO(f.day, clock, timeZone));
  }
  const from = dose + (Date.parse(f.peakAt) - doseAt);
  return { from, until: from + length * MIN };
}

/** When the apps are blocked, seen from `instant`. */
export function blockPlan(state: AppState, instant: ISODateTime): BlockPlan {
  const plan = { ...NO_BLOCK };

  const f = focusDay(state, instant);
  const peak = f && peakOne(f, state.settings.timeZone);
  if (f && peak) {
    const off = state.daysOff?.[f.day];
    const offAt = off === undefined ? Infinity : Date.parse(off);
    if (offAt >= peak.from) {
      plan.peakFrom = secs(peak.from);
      plan.peakUntil = secs(Math.min(peak.until, offAt + DAY_OFF_DELAY_MINUTES * MIN));
    }
  }

  const { active } = state;
  if (active) {
    // A session whose step was deleted isn't shown as running, so it doesn't block either.
    const step = state.steps.find((s) => s.id === active.stepId);
    if (step)
      plan.studyUntil = secs(Date.parse(active.startedAt) + (step.minutes + SESSION_GRACE_MINUTES) * MIN);
  } else {
    const pause = breakDue(state, instant);
    if (pause) plan.studyUntil = epochSeconds(pause.until);
  }

  for (const p of state.blockPasses ?? []) plan.passUntil = Math.max(plan.passUntil, passEnd(p.at));
  return plan;
}

/** When a pass used at `at` ends (epoch seconds). */
export const passEnd = (at: ISODateTime) => secs(Date.parse(at) + PASS_MINUTES * MIN);

export const isBlocked = (p: BlockPlan, now: number) =>
  now >= p.passUntil && ((p.peakFrom <= now && now < p.peakUntil) || now < p.studyUntil);

/** For display: the end of the block running now, across overlapping or touching ones. 0 = not blocked. */
export function blockedUntil(p: BlockPlan, now: number): number {
  if (!isBlocked(p, now)) return 0;
  const study = Math.max(now, p.studyUntil);
  // The peak carries on from the session if it started by then.
  return p.peakFrom <= study ? Math.max(study, p.peakUntil) : study;
}

export type BlockStatus =
  | { kind: "blocked"; until: number }
  /** `resumes`: something is still blocked when the pass ends. */
  | { kind: "pass"; until: number; resumes: boolean }
  /** `next`: the start of a peak still to come, if any. */
  | { kind: "free"; next?: number };

export function blockStatus(p: BlockPlan, now: number): BlockStatus {
  const until = blockedUntil(p, now);
  if (until) return { kind: "blocked", until };
  if (now < p.passUntil) return { kind: "pass", until: p.passUntil, resumes: isBlocked(p, p.passUntil) };
  return { kind: "free", ...(p.peakFrom > now ? { next: p.peakFrom } : {}) };
}

// ---------------------------------------------------------------- when to send

/** Times already over count as none, so the end of a block isn't a "change". */
function live(p: BlockPlan, now: number): BlockPlan {
  const peak = p.peakUntil > now;
  return {
    peakFrom: peak ? p.peakFrom : 0,
    peakUntil: peak ? p.peakUntil : 0,
    studyUntil: p.studyUntil > now ? p.studyUntil : 0,
    passUntil: p.passUntil > now ? p.passUntil : 0,
  };
}

const samePlan = (a: BlockPlan, b: BlockPlan) =>
  a.peakFrom === b.peakFrom &&
  a.peakUntil === b.peakUntil &&
  a.studyUntil === b.studyUntil &&
  a.passUntil === b.passUntil;

/** What the server remembers about sending (its own table, never the synced state). */
export interface SendRecord {
  enabled: boolean;
  /** The last plan MacroDroid's server accepted, and when. */
  lastPlan: BlockPlan | null;
  lastSentAt: ISODateTime | null;
  /** Why the latest attempt failed; null after a success. */
  lastError: string | null;
}

/**
 * Whether `plan` needs sending. On: when it differs from the last accepted one,
 * the last attempt failed, or a block is running or coming up and the last
 * send was over an hour ago. Off: only while the phone may still hold a block.
 */
export function shouldSend(plan: BlockPlan, r: SendRecord, now: number): boolean {
  const last = r.lastPlan && live(r.lastPlan, now);
  if (!r.enabled) return !!last && (last.peakUntil > 0 || last.studyUntil > 0);
  if (!last || !r.lastSentAt || r.lastError) return true;
  const next = live(plan, now);
  if (!samePlan(next, last)) return true;
  return (
    (next.peakUntil > 0 || next.studyUntil > 0) &&
    now - epochSeconds(r.lastSentAt) > RESEND_AFTER_MINUTES * 60
  );
}

/**
 * Whether an action can change the plan, so the client asks the server to
 * look after saving it. The server decides; the tick catches anything else.
 */
export function mayChangePlan(a: Action, state: AppState): boolean {
  switch (a.type) {
    case "startSession":
    case "endSession":
    case "cancelSession":
    case "skipBreak":
    case "setDayOff":
    case "clearDayOff":
      return true;
    case "setDoses":
      return a.ids.includes(focusMed(state)?.id ?? "");
    case "setDoseTime":
      return a.id === focusMed(state)?.id;
    default:
      return false;
  }
}

// ---------------------------------------------------------------- the webhook address

export const WEBHOOK_HOST = "trigger.macrodroid.com";

/**
 * The address MacroDroid's webhook trigger shows, checked: https, that host
 * only, two path segments (device id, identifier) and nothing else. The
 * server fetches it, so nothing else may get through. Null if not valid.
 */
export function parseWebhookUrl(input: string): URL | null {
  if (input.length > 300) return null;
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.hostname !== WEBHOOK_HOST || u.port || u.username || u.password)
    return null;
  if (u.search || u.hash || !/^\/[\w-]+\/[\w.~%-]+$/.test(u.pathname)) return null;
  return u;
}

/** Safe to show: the device id (the secret part) is left out. */
export const maskWebhookUrl = (u: URL) => `${WEBHOOK_HOST}/••••/${u.pathname.split("/")[2]}`;

/** Every message is the complete plan, so a later one repairs a missed one. */
export function webhookRequestUrl(webhook: URL, plan: BlockPlan, sentAt: number): string {
  const u = new URL(webhook);
  for (const k of ["peakFrom", "peakUntil", "studyUntil", "passUntil"] as const)
    u.searchParams.set(k, String(plan[k]));
  u.searchParams.set("sentAt", String(sentAt));
  return u.toString();
}

// ---------------------------------------------------------------- passes

const weekOf = (state: AppState, at: ISODateTime) =>
  mondayOf(toLocal(new Date(at), state.settings.timeZone).date);

/** Passes left in the Monday-Sunday week of `instant` (local time). */
export function passesLeft(state: AppState, instant: ISODateTime): number {
  const week = weekOf(state, instant);
  const used = (state.blockPasses ?? []).filter((p) => weekOf(state, p.at) === week).length;
  return Math.max(0, PASSES_PER_WEEK - used);
}

/** More than enough to recognise a repeat; older ones are dropped. */
const KEEP_PASSES = 100;

/**
 * Record a pass. Ignored: a repeated id, a third one in the week, and one
 * overlapping another (two taps at once: there was nothing left to lift).
 */
export function addBlockPass(state: AppState, pass: BlockPass): AppState {
  const list = state.blockPasses ?? [];
  const at = Date.parse(pass.at);
  if (!pass.id || Number.isNaN(at) || list.some((p) => p.id === pass.id)) return state;
  if (list.some((p) => Math.abs(Date.parse(p.at) - at) < PASS_MINUTES * MIN)) return state;
  if (passesLeft(state, pass.at) === 0) return state;
  return { ...state, blockPasses: [...list, { id: pass.id, at: pass.at }].slice(-KEEP_PASSES) };
}

// ---------------------------------------------------------------- days off

/** The day a plan belongs to: until waking, still yesterday's. */
export const blockDay = (state: AppState, instant: ISODateTime): ISODate =>
  focusDay(state, instant)?.day ?? toLocal(new Date(instant), state.settings.timeZone).date;

export const isWeekend = (day: ISODate) => [0, 6].includes(weekday(day));

/** Why `day` can't be set as a day off at `at`, or null if it can. */
export function dayOffProblem(state: AppState, day: ISODate, at: ISODateTime): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day)) || Number.isNaN(Date.parse(at)))
    return "Pick a date.";
  const today = blockDay(state, at);
  if (day < today) return "That day is over.";
  if (day === today && !isWeekend(day)) return "A weekday can only be set the day before or earlier.";
  return null;
}

/** Lift peak blocking for one day. Setting it again keeps the first time. */
export function setDayOff(state: AppState, day: ISODate, at: ISODateTime): AppState {
  if (state.daysOff?.[day] || dayOffProblem(state, day, at)) return state;
  // Days long past no longer matter.
  const cutoff = addDays(blockDay(state, at), -7);
  const kept = Object.entries(state.daysOff ?? {}).filter(([d]) => d >= cutoff);
  return { ...state, daysOff: { ...Object.fromEntries(kept), [day]: at } };
}

export function clearDayOff(state: AppState, day: ISODate): AppState {
  if (!state.daysOff?.[day]) return state;
  return { ...state, daysOff: Object.fromEntries(Object.entries(state.daysOff).filter(([d]) => d !== day)) };
}
