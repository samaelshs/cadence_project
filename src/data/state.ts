import type {
  CantNowReason,
  Routine,
  Constraints,
  FillerTask,
  ISODate,
  ISODateTime,
  Obligation,
  Seed,
  Snooze,
  Step,
} from "@/domain/types";
import { setPrepDone, upsertAppointment, upsertDoctor, type Appointment, type Doctor } from "./appointments";
import { deleteTodo, setTodoDone, upsertTodo, type Todo } from "./todos";
import { orderedParts, partsDoneThrough } from "./parts";
import { addFeedback, deleteFeedback, setFeedbackDone, type FeedbackNote } from "./feedback";
import { setDoses, setDoseTime, upsertMedication, type DoseLog, type Medication } from "./meds";
import { liveWindows, type FocusPlan } from "./focus";
import { effectiveCapacity, setCalendar, setTravelMinutes, type CalendarSnapshot } from "./calendar";
import { deleteStep, upsertObligation, upsertStep } from "./edit";
import { logWater, removeWater, setHydration, type HydrationSettings, type WaterEntry } from "./hydration";
import { removeRoutine, reorderGroup, setUpGroup, upsertMyRoutine } from "./checklist";
import {
  logTally,
  removeTally,
  removeTallyEntry,
  reorderTallies,
  upsertTally,
  type Tally,
  type TallyEntry,
} from "./tallies";
import { addBlockPass, clearDayOff, setDayOff, type BlockPass } from "./blocker";
import { setLeaveAlarm, setLeaveEvent } from "./leave";
import { endBusy, scheduleGate, setEventMark, upsertBusy, type BusyBlock, type EventMark } from "./schedule";
import { applyCantNow, type DispatchInput } from "@/engine/dispatch";
import { projectObligations } from "@/engine/progress";

/**
 * The whole app state: one document, stored on the device and synced to
 * Supabase (ADR 0003). Every change is an `Action` applied by `reduce`,
 * a pure function: old state in, new state out. The UI never mutates
 * state directly, so every change is testable and can be replayed.
 */
export interface AppState extends Seed {
  version: 1;
  /** Fingerprint of the seed this state was built from. */
  seedStamp: string;
  /** Where the seed came from. Example-seeded state is never uploaded. */
  seedSource: SeedSource;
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
  /**
   * Obligation/step ids created, edited or deleted in the app. The app owns
   * them: seed merges no longer touch them (src/data/edit.ts).
   */
  edited?: string[];
  /** Missing means defaults (src/data/hydration.ts). */
  hydration?: HydrationSettings;
  waterLog?: WaterEntry[];
  /** Events from the user's calendar feeds, refreshed by the server (ADR 0007). */
  calendar?: CalendarSnapshot;
  /** The user's calendar preferences (the snapshot above is server-written). */
  calendarPrefs?: { travelMinutes?: number };
  /** Doctor profiles and appointments (ADR 0009). */
  doctors?: Doctor[];
  appointments?: Appointment[];
  /** Dated one-off to-dos (ADR 0011). */
  todos?: Todo[];
  /** Medication and when each dose was taken (ADR 0012). */
  medications?: Medication[];
  doseLog?: DoseLog;
  /** "Busy now" blocks: no task suggestions meanwhile (ADR 0013). */
  busy?: BusyBlock[];
  /** Past calendar items ticked done / not done, by `eventKey`. */
  eventMarks?: Record<string, EventMark>;
  /** Checklist items added in the app (seed merges never touch them). */
  myRoutines?: Routine[];
  /** Seed checklist items removed in the app. */
  hiddenRoutines?: string[];
  /** Overrides for the dose-timed peaks (defaults in src/data/focus.ts). */
  focusPlan?: Partial<FocusPlan>;
  /** Feedback about the app itself (src/data/feedback.ts). */
  feedback?: FeedbackNote[];
  /** One-tap habit counters and their entries (ADR 0016). */
  tallies?: Tally[];
  tallyLog?: TallyEntry[];
  /** Phone blocker (ADR 0018): "Ignore block" passes used. */
  blockPasses?: BlockPass[];
  /** Days without peak blocking → when each was set. */
  daysOff?: Record<ISODate, ISODateTime>;
  /** Ring the phone's alarm when it's time to leave (ADR 0022). Missing means off. */
  leaveAlarm?: boolean;
  /** Calendar events ticked for a leave alarm, by `eventKey`. */
  leaveEvents?: string[];
}

export interface ActiveSession {
  stepId: string;
  startedAt: ISODateTime;
}

export interface SessionLog {
  stepId: string;
  /** Kept on the block itself, so it still counts if the step is later removed. Older blocks may lack it. */
  obligationId?: string;
  trackId: string;
  startedAt: ISODateTime;
  endedAt: ISODateTime;
  minutes: number;
  finished: boolean;
  breadcrumb?: string;
}

export type SeedSource = "personal" | "example";

/** Small, stable string hash (djb2), to detect seed changes. */
export function stamp(seed: Seed): string {
  const s = JSON.stringify(seed);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function initState(seed: Seed, seedSource: SeedSource = "personal"): AppState {
  return {
    ...structuredClone(seed),
    version: 1,
    seedStamp: stamp(seed),
    seedSource,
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
 *
 * Obligations and steps the app owns (`state.edited`) are left as the app
 * has them: kept if edited, kept if created in the app, absent if deleted.
 */
export function mergeSeed(state: AppState, seed: Seed, source: SeedSource = "personal"): AppState {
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

  const owned = new Set(state.edited ?? []);
  const respectEdits = <T extends { id: string }>(merged: T[], fromSeed: T[], fromState: T[]): T[] => {
    const inState = new Map(fromState.map((x) => [x.id, x]));
    const inSeed = new Set(fromSeed.map((x) => x.id));
    const out = merged.flatMap((x) => {
      if (!owned.has(x.id)) return [x];
      const mine = inState.get(x.id);
      return mine ? [mine] : []; // deleted in the app: stays deleted
    });
    return [...out, ...fromState.filter((x) => owned.has(x.id) && !inSeed.has(x.id))];
  };

  // Before steps are replaced, note on each older block which obligation it
  // was for: a step the new seed drops would otherwise take its time with it.
  const obligationOf = new Map(state.steps.map((s) => [s.id, s.obligationId]));

  return {
    ...state,
    seedStamp: stamp(seed),
    seedSource: source,
    sessions: state.sessions.map((s) =>
      s.obligationId || !obligationOf.has(s.stepId) ? s : { ...s, obligationId: obligationOf.get(s.stepId) },
    ),
    settings: structuredClone(seed.settings),
    tracks: structuredClone(seed.tracks),
    routines: structuredClone(seed.routines),
    obligations: respectEdits(
      keep(seed.obligations, state.obligations, (o, f) => ({
        ...f,
        doneHours: Math.max(f.doneHours, o.doneHours),
        status: o.status === "done" ? "done" : f.status,
      })),
      seed.obligations,
      state.obligations,
    ),
    steps: respectEdits(
      keep(seed.steps, state.steps, (o, f) => ({
        ...f,
        status: o.status === "todo" ? f.status : o.status,
        breadcrumb: o.breadcrumb ?? f.breadcrumb,
        doneOn: o.doneOn ?? f.doneOn,
      })),
      seed.steps,
      state.steps,
    ),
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

/**
 * The engine's input. The schedule narrows it: with a commitment coming up,
 * only steps that fit before it are eligible (ADR 0013). Whether to suggest
 * anything at all right now is `scheduleGate(...).paused`.
 */
export function toDispatchInput(
  state: AppState,
  now: { instant: ISODateTime; today: ISODate; minutes: number },
): DispatchInput {
  const c = activeConstraints(state, now.today);
  const free = scheduleGate(state, now.instant).freeMinutes;
  const maxMinutes =
    free === undefined ? c.maxMinutes : c.maxMinutes === undefined ? free : Math.min(free, c.maxMinutes);
  return {
    ...now,
    tracks: state.tracks,
    obligations: projectObligations(state.obligations, state.steps, state.sessions),
    steps: state.steps,
    resources: state.resources,
    snoozes: state.snoozes,
    windows: liveWindows(state, now.instant),
    capacity: effectiveCapacity(state),
    lastTouched: state.lastTouched,
    constraints: { ...c, ...(maxMinutes !== undefined ? { maxMinutes } : {}) },
  };
}

// ---------------------------------------------------------------- actions

export function startSession(state: AppState, stepId: string, instant: ISODateTime): AppState {
  return {
    ...state,
    active: { stepId, startedAt: instant },
    steps: state.steps.map((s) => (s.id === stepId && s.status === "todo" ? { ...s, status: "doing" } : s)),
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
    /**
     * For an obligation done in parts: the last part fully finished (null:
     * none yet). It and every earlier part are marked done.
     */
    reachedStepId?: string | null;
  },
): AppState {
  const active = state.active;
  if (!active) return state;
  const step = state.steps.find((s) => s.id === active.stepId);
  const obligation = step && state.obligations.find((o) => o.id === step.obligationId);
  if (!step || !obligation) return { ...state, active: undefined };

  const minutes = Math.max(0, Math.round(end.minutes));
  const breadcrumb = end.breadcrumb?.trim() || undefined;
  const parts = end.reachedStepId !== undefined ? orderedParts(state, obligation.id) : null;
  const doneIds = parts
    ? partsDoneThrough(parts, end.reachedStepId ?? null)
    : new Set(end.finished ? [step.id] : []);
  const finished = doneIds.has(step.id);

  return {
    ...state,
    active: undefined,
    steps: state.steps.map((s) =>
      doneIds.has(s.id)
        ? { ...s, status: "done", breadcrumb: undefined, doneOn: s.status === "done" ? s.doneOn : end.today }
        : s.id === step.id
          ? { ...s, status: "doing", breadcrumb }
          : s,
    ),
    obligations: state.obligations.map((o) =>
      o.id === obligation.id ? { ...o, doneHours: Math.round((o.doneHours + minutes / 60) * 100) / 100 } : o,
    ),
    lastTouched: { ...state.lastTouched, [obligation.trackId]: end.today },
    sessions: [
      ...state.sessions,
      {
        stepId: step.id,
        obligationId: obligation.id,
        trackId: obligation.trackId,
        startedAt: active.startedAt,
        endedAt: end.instant,
        minutes,
        finished,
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
): { until: ISODateTime; afterMinutes: number; endedAt: ISODateTime } | undefined {
  const last = state.sessions.at(-1);
  if (!last || state.active || last.minutes < BREAK_AFTER_MINUTES) return undefined;
  if (state.breakSkippedFor === last.endedAt) return undefined;
  const until = Date.parse(last.endedAt) + BREAK_MINUTES * 60_000;
  if (Date.parse(instant) >= until) return undefined;
  return { until: new Date(until).toISOString(), afterMinutes: last.minutes, endedAt: last.endedAt };
}

/** Skip the break after the session that ended at `endedAt`. */
export function skipBreak(state: AppState, endedAt: ISODateTime): AppState {
  return { ...state, breakSkippedFor: endedAt };
}

export function clearConstraints(state: AppState): AppState {
  return { ...state, constraints: {} };
}

export function setResourceAvailable(state: AppState, resourceId: string): AppState {
  return {
    ...state,
    resources: state.resources.map((r) => (r.id === resourceId ? { ...r, unavailableUntil: undefined } : r)),
  };
}

export function setFillerProgress(state: AppState, id: string, progress: FillerTask["progress"]): AppState {
  return {
    ...state,
    fillers: state.fillers.map((f) => (f.id === id ? { ...f, progress } : f)),
  };
}

/**
 * Mark a routine done or not done for a day. "Set", not "toggle": replaying
 * it twice (e.g. after a sync conflict) gives the same result.
 */
export function setRoutine(state: AppState, id: string, today: ISODate, done: boolean): AppState {
  const list = (state.routineLog[today] ?? []).filter((x) => x !== id);
  return {
    ...state,
    routineLog: { ...state.routineLog, [today]: done ? [...list, id] : list },
  };
}

export function setWaitingResolved(state: AppState, id: string, resolved: boolean): AppState {
  return {
    ...state,
    waitingOn: state.waitingOn.map((w) => (w.id === id ? { ...w, resolved } : w)),
  };
}

// ---------------------------------------------------------------- reducer

/**
 * Every change to the state, as plain serializable data. Actions carry
 * their own times, so replaying one later gives the same result.
 */
export type Action =
  | { type: "startSession"; stepId: string; instant: ISODateTime }
  | { type: "cancelSession" }
  | {
      type: "endSession";
      instant: ISODateTime;
      today: ISODate;
      minutes: number;
      finished: boolean;
      breadcrumb?: string;
      reachedStepId?: string | null;
    }
  | { type: "cantNow"; reason: CantNowReason; instant: ISODateTime; today: ISODate; stepId?: string }
  | { type: "clearConstraints" }
  | { type: "setResourceAvailable"; resourceId: string }
  | { type: "setFillerProgress"; id: string; progress: FillerTask["progress"] }
  | { type: "setRoutine"; id: string; today: ISODate; done: boolean }
  | { type: "setWaitingResolved"; id: string; resolved: boolean }
  | { type: "skipBreak"; endedAt: ISODateTime }
  | { type: "mergeSeed"; seed: Seed; source: SeedSource }
  | { type: "upsertObligation"; obligation: Obligation }
  | { type: "upsertStep"; step: Step }
  | { type: "deleteStep"; id: string }
  | { type: "logWater"; entry: WaterEntry }
  | { type: "removeWater"; id: string }
  | { type: "setHydration"; settings: HydrationSettings }
  | { type: "setCalendar"; calendar: CalendarSnapshot | null }
  | { type: "setTravelMinutes"; minutes: number }
  | { type: "upsertDoctor"; doctor: Doctor }
  | { type: "upsertAppointment"; appointment: Appointment }
  | { type: "setPrepDone"; appointmentId: string; prepId: string; done: boolean }
  | { type: "upsertTodo"; todo: Todo }
  | { type: "setTodoDone"; id: string; done: boolean }
  | { type: "deleteTodo"; id: string }
  | { type: "upsertMedication"; medication: Medication }
  | { type: "setDoses"; ids: string[]; date: ISODate; at: string | null }
  | { type: "upsertBusy"; block: BusyBlock }
  | { type: "endBusy"; id: string; at: ISODateTime }
  | { type: "setEventMark"; key: string; mark: EventMark | null }
  | { type: "upsertMyRoutine"; routine: Routine }
  | { type: "removeRoutine"; id: string }
  | { type: "setUpGroup"; group: NonNullable<Routine["group"]>; routines: Routine[] }
  | { type: "reorderGroup"; group: NonNullable<Routine["group"]>; ids: string[] }
  | { type: "setDoseTime"; id: string; date: ISODate; at: ISODateTime }
  | { type: "addFeedback"; note: FeedbackNote }
  | { type: "setFeedbackDone"; id: string; done: boolean }
  | { type: "deleteFeedback"; id: string }
  | { type: "upsertTally"; tally: Tally }
  | { type: "removeTally"; id: string }
  | { type: "reorderTallies"; ids: string[] }
  | { type: "logTally"; entry: TallyEntry }
  | { type: "removeTallyEntry"; id: string }
  /** Only the server records one, after the webhook accepted it (src/server/blocker.ts). */
  | { type: "addBlockPass"; pass: BlockPass }
  | { type: "setDayOff"; day: ISODate; at: ISODateTime }
  | { type: "clearDayOff"; day: ISODate }
  | { type: "setLeaveAlarm"; on: boolean }
  | { type: "setLeaveEvent"; key: string; on: boolean; at: ISODateTime };

export function reduce(state: AppState, a: Action): AppState {
  switch (a.type) {
    case "startSession":
      return startSession(state, a.stepId, a.instant);
    case "cancelSession":
      return cancelSession(state);
    case "endSession":
      return endSession(state, a);
    case "cantNow":
      return cantNow(state, a.reason, a.instant, a.today, a.stepId);
    case "clearConstraints":
      return clearConstraints(state);
    case "setResourceAvailable":
      return setResourceAvailable(state, a.resourceId);
    case "setFillerProgress":
      return setFillerProgress(state, a.id, a.progress);
    case "setRoutine":
      return setRoutine(state, a.id, a.today, a.done);
    case "setWaitingResolved":
      return setWaitingResolved(state, a.id, a.resolved);
    case "skipBreak":
      return skipBreak(state, a.endedAt);
    case "mergeSeed":
      return mergeSeed(state, a.seed, a.source);
    case "upsertObligation":
      return upsertObligation(state, a.obligation);
    case "upsertStep":
      return upsertStep(state, a.step);
    case "deleteStep":
      return deleteStep(state, a.id);
    case "logWater":
      return logWater(state, a.entry);
    case "removeWater":
      return removeWater(state, a.id);
    case "setHydration":
      return setHydration(state, a.settings);
    case "setCalendar":
      return setCalendar(state, a.calendar);
    case "setTravelMinutes":
      return setTravelMinutes(state, a.minutes);
    case "upsertDoctor":
      return upsertDoctor(state, a.doctor);
    case "upsertAppointment":
      return upsertAppointment(state, a.appointment);
    case "setPrepDone":
      return setPrepDone(state, a.appointmentId, a.prepId, a.done);
    case "upsertTodo":
      return upsertTodo(state, a.todo);
    case "setTodoDone":
      return setTodoDone(state, a.id, a.done);
    case "deleteTodo":
      return deleteTodo(state, a.id);
    case "upsertMedication":
      return upsertMedication(state, a.medication);
    case "setDoses":
      return setDoses(state, a.ids, a.date, a.at);
    case "upsertBusy":
      return upsertBusy(state, a.block);
    case "endBusy":
      return endBusy(state, a.id, a.at);
    case "setEventMark":
      return setEventMark(state, a.key, a.mark);
    case "upsertMyRoutine":
      return upsertMyRoutine(state, a.routine);
    case "removeRoutine":
      return removeRoutine(state, a.id);
    case "setUpGroup":
      return setUpGroup(state, a.group, a.routines);
    case "reorderGroup":
      return reorderGroup(state, a.group, a.ids);
    case "setDoseTime":
      return setDoseTime(state, a.id, a.date, a.at);
    case "addFeedback":
      return addFeedback(state, a.note);
    case "setFeedbackDone":
      return setFeedbackDone(state, a.id, a.done);
    case "deleteFeedback":
      return deleteFeedback(state, a.id);
    case "upsertTally":
      return upsertTally(state, a.tally);
    case "removeTally":
      return removeTally(state, a.id);
    case "reorderTallies":
      return reorderTallies(state, a.ids);
    case "logTally":
      return logTally(state, a.entry);
    case "removeTallyEntry":
      return removeTallyEntry(state, a.id);
    case "addBlockPass":
      return addBlockPass(state, a.pass);
    case "setDayOff":
      return setDayOff(state, a.day, a.at);
    case "clearDayOff":
      return clearDayOff(state, a.day);
    case "setLeaveAlarm":
      return setLeaveAlarm(state, a.on);
    case "setLeaveEvent":
      return setLeaveEvent(state, a.key, a.on, a.at);
  }
}
