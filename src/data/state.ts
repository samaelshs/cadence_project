import type {
  CantNowReason,
  Constraints,
  FillerTask,
  ISODate,
  ISODateTime,
  Seed,
  Snooze,
} from "@/domain/types";
import { applyCantNow, type DispatchInput } from "@/engine/dispatch";

/**
 * The whole app state, as stored on the device (localStorage) in v0.1.
 * Every change goes through a pure function below: old state in, new
 * state out. The UI never mutates state directly, so every action is
 * testable and the later move to Supabase only swaps where state is saved.
 */
export interface AppState extends Seed {
  version: 1;
  /** Fingerprint of the seed this state was built from. */
  seedStamp: string;
  snoozes: Snooze[];
  /** "Can't now" constraints; they apply only on the day they were set. */
  constraints: Constraints & { date?: ISODate };
  lastTouched: Record<string, ISODate>;
  sessions: SessionLog[];
  active?: ActiveSession;
  routineLog: Record<ISODate, string[]>;
  cantNowLog: { stepId?: string; reason: CantNowReason; at: ISODateTime }[];
  /** endedAt of the session whose break was skipped. */
  breakSkippedFor?: ISODateTime;
}

export interface ActiveSession {
  stepId: string;
  startedAt: ISODateTime;
}

export interface SessionLog {
  stepId: string;
  trackId: string;
  startedAt: ISODateTime;
  endedAt: ISODateTime;
  minutes: number;
  finished: boolean;
  breadcrumb?: string;
}

/** Small, stable string hash (djb2), to detect seed changes. */
export function stamp(seed: Seed): string {
  const s = JSON.stringify(seed);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function initState(seed: Seed): AppState {
  return {
    ...structuredClone(seed),
    version: 1,
    seedStamp: stamp(seed),
    snoozes: [],
    constraints: {},
    lastTouched: {},
    sessions: [],
    routineLog: {},
    cantNowLog: [],
  };
}

/**
 * Apply an updated seed without losing progress. The seed defines what
 * exists (titles, estimates, deadlines); the state keeps what happened
 * (hours done, step status, breadcrumbs, filler progress, resolved items).
 * Items removed from the seed disappear.
 */
export function mergeSeed(state: AppState, seed: Seed): AppState {
  const keep = <T extends { id: string }>(
    fromSeed: T[],
    fromState: T[],
    progress: (old: T, fresh: T) => T,
  ): T[] => {
    const old = new Map(fromState.map((x) => [x.id, x]));
    return fromSeed.map((fresh) => {
      const o = old.get(fresh.id);
      return o ? progress(o, structuredClone(fresh)) : structuredClone(fresh);
    });
  };

  return {
    ...state,
    seedStamp: stamp(seed),
    settings: structuredClone(seed.settings),
    tracks: structuredClone(seed.tracks),
    routines: structuredClone(seed.routines),
    obligations: keep(seed.obligations, state.obligations, (o, f) => ({
      ...f,
      doneHours: Math.max(f.doneHours, o.doneHours),
      status: o.status === "done" ? "done" : f.status,
    })),
    steps: keep(seed.steps, state.steps, (o, f) => ({
      ...f,
      status: o.status === "todo" ? f.status : o.status,
      breadcrumb: o.breadcrumb ?? f.breadcrumb,
    })),
    resources: keep(seed.resources, state.resources, (o, f) => ({
      ...f,
      unavailableUntil: o.unavailableUntil,
    })),
    waitingOn: keep(seed.waitingOn, state.waitingOn, (o, f) => ({
      ...f,
      resolved: o.resolved ?? f.resolved,
    })),
    fillers: keep(seed.fillers, state.fillers, (o, f) => ({
      ...f,
      progress: Math.max(o.progress, f.progress) as FillerTask["progress"],
    })),
  };
}

/** Constraints apply only on the day they were set. */
export function activeConstraints(state: AppState, today: ISODate): Constraints {
  const { date, ...c } = state.constraints;
  return date === today ? c : {};
}

export function toDispatchInput(
  state: AppState,
  now: { instant: ISODateTime; today: ISODate; minutes: number },
): DispatchInput {
  return {
    ...now,
    tracks: state.tracks,
    obligations: state.obligations,
    steps: state.steps,
    resources: state.resources,
    snoozes: state.snoozes,
    windows: state.settings.windows,
    capacity: state.settings.capacity,
    lastTouched: state.lastTouched,
    constraints: activeConstraints(state, now.today),
  };
}

// ---------------------------------------------------------------- actions

export function startSession(
  state: AppState,
  stepId: string,
  instant: ISODateTime,
): AppState {
  return {
    ...state,
    active: { stepId, startedAt: instant },
    steps: state.steps.map((s) =>
      s.id === stepId && s.status === "todo" ? { ...s, status: "doing" } : s,
    ),
  };
}

export function cancelSession(state: AppState): AppState {
  return { ...state, active: undefined };
}

/**
 * End the active session: log it, add the hours to the obligation,
 * mark the track as touched today, save the breadcrumb.
 */
export function endSession(
  state: AppState,
  end: {
    instant: ISODateTime;
    today: ISODate;
    minutes: number;
    finished: boolean;
    breadcrumb?: string;
  },
): AppState {
  const active = state.active;
  if (!active) return state;
  const step = state.steps.find((s) => s.id === active.stepId);
  const obligation = step && state.obligations.find((o) => o.id === step.obligationId);
  if (!step || !obligation) return { ...state, active: undefined };

  const minutes = Math.max(0, Math.round(end.minutes));
  const breadcrumb = end.breadcrumb?.trim() || undefined;

  return {
    ...state,
    active: undefined,
    steps: state.steps.map((s) =>
      s.id === step.id
        ? {
            ...s,
            status: end.finished ? "done" : "doing",
            breadcrumb: end.finished ? undefined : breadcrumb,
          }
        : s,
    ),
    obligations: state.obligations.map((o) =>
      o.id === obligation.id
        ? { ...o, doneHours: Math.round((o.doneHours + minutes / 60) * 100) / 100 }
        : o,
    ),
    lastTouched: { ...state.lastTouched, [obligation.trackId]: end.today },
    sessions: [
      ...state.sessions,
      {
        stepId: step.id,
        trackId: obligation.trackId,
        startedAt: active.startedAt,
        endedAt: end.instant,
        minutes,
        finished: end.finished,
        breadcrumb,
      },
    ],
  };
}

export function cantNow(
  state: AppState,
  reason: CantNowReason,
  instant: ISODateTime,
  today: ISODate,
  stepId?: string,
): AppState {
  const current = {
    resources: state.resources,
    snoozes: state.snoozes,
    constraints: activeConstraints(state, today),
  };
  const next = applyCantNow(current, reason, instant);
  return {
    ...state,
    resources: next.resources,
    snoozes: next.snoozes,
    constraints: { ...next.constraints, date: today },
    cantNowLog: [...state.cantNowLog, { stepId, reason, at: instant }],
  };
}

/** Blocks of at least this long earn a break. */
export const BREAK_AFTER_MINUTES = 60;
export const BREAK_MINUTES = 45;

/**
 * If the last block was long enough and ended recently, the break that is
 * due right now (ending at `until`). Monotropic focus needs a hard stop:
 * the next suggestion waits until the break is over or skipped.
 */
export function breakDue(
  state: AppState,
  instant: ISODateTime,
): { until: ISODateTime; afterMinutes: number } | undefined {
  const last = state.sessions.at(-1);
  if (!last || state.active || last.minutes < BREAK_AFTER_MINUTES) return undefined;
  if (state.breakSkippedFor === last.endedAt) return undefined;
  const until = Date.parse(last.endedAt) + BREAK_MINUTES * 60_000;
  if (Date.parse(instant) >= until) return undefined;
  return { until: new Date(until).toISOString(), afterMinutes: last.minutes };
}

export function skipBreak(state: AppState): AppState {
  const last = state.sessions.at(-1);
  return last ? { ...state, breakSkippedFor: last.endedAt } : state;
}

export function clearConstraints(state: AppState): AppState {
  return { ...state, constraints: {} };
}

export function setResourceAvailable(state: AppState, resourceId: string): AppState {
  return {
    ...state,
    resources: state.resources.map((r) =>
      r.id === resourceId ? { ...r, unavailableUntil: undefined } : r,
    ),
  };
}

export function setFillerProgress(
  state: AppState,
  id: string,
  progress: FillerTask["progress"],
): AppState {
  return {
    ...state,
    fillers: state.fillers.map((f) => (f.id === id ? { ...f, progress } : f)),
  };
}

export function toggleRoutine(state: AppState, id: string, today: ISODate): AppState {
  const done = state.routineLog[today] ?? [];
  return {
    ...state,
    routineLog: {
      ...state.routineLog,
      [today]: done.includes(id) ? done.filter((x) => x !== id) : [...done, id],
    },
  };
}

export function setWaitingResolved(state: AppState, id: string, resolved: boolean): AppState {
  return {
    ...state,
    waitingOn: state.waitingOn.map((w) => (w.id === id ? { ...w, resolved } : w)),
  };
}
