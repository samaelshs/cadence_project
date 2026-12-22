/**
 * Cadence domain model.
 *
 * Everything the dispatcher reasons about is defined here as plain data.
 * The engine (src/engine) is pure: it takes these objects plus "now" and
 * returns rankings and explanations. No I/O, no clock reads, no database.
 * See docs/domain-model.md for the why behind each entity.
 */

/** ISO calendar date, local time: "2027-01-10". */
export type ISODate = string;

/** ISO date-time with offset: "2026-12-14T15:30:00+02:00". */
export type ISODateTime = string;

/**
 * Deadline kinds, from most to least binding.
 * - official: set by an institution (exam, submission portal closes).
 * - hard:     missing it has real consequences, even if not institutional.
 * - soft:     a target that can move without damage.
 * - personal: a target I set for myself, usually earlier than the real one.
 */
export type DeadlineKind = "official" | "hard" | "soft" | "personal";

export interface Deadline {
  kind: DeadlineKind;
  date: ISODate;
  label?: string;
}

/**
 * How much cognitive load a step needs. Energy windows allow or prefer
 * particular load classes (e.g. heavy work only during the Concerta peak).
 */
export type LoadClass = "heavy" | "medium" | "light" | "physical";

export const LOAD_ORDER: Record<LoadClass, number> = {
  physical: 0,
  light: 1,
  medium: 2,
  heavy: 3,
};

export type TrackDomain = "academic" | "professional" | "health" | "life";

/**
 * A track is a lane of obligations (a course, the thesis, health).
 * Tracks are shown in a fixed rail, ordered by `position`, which never
 * changes automatically: state is shown with colour, not by reordering.
 */
export interface Track {
  id: string;
  name: string;
  domain: TrackDomain;
  position: number;
  /** Minimum number of days per week this track should be touched. */
  quotaPerWeek: number;
  semester?: string;
  archived?: boolean;
}

export type ObligationStatus = "active" | "paused" | "done" | "dropped";

/**
 * Something with an outcome: a project, a study guide, a milestone.
 * With 2 or more steps, progress is the share of steps finished and the
 * time left is projected from them; otherwise both come from the hours
 * (estimate vs. done). See engine/progress.ts.
 */
export interface Obligation {
  id: string;
  trackId: string;
  title: string;
  deadlines: Deadline[];
  /** With 2 or more steps: only used for steps without their own `projectedMinutes`. */
  estimateHours: number;
  /** Hours logged. Read progress from engine/progress.ts, not from here. */
  doneHours: number;
  status: ObligationStatus;
  /** When pacing starts. Defaults to the obligation's creation date. */
  startDate: ISODate;
  /**
   * Obligations in the same sibling group are compared with each other:
   * the one lagging behind its siblings gets pushed up (e.g. the four
   * study guides).
   */
  siblingGroupId?: string;
  /**
   * Scope gate: on `date`, if progress is below `threshold` (0..1),
   * the optional scope described in `note` is dropped.
   */
  scopeGate?: { date: ISODate; threshold: number; note: string };
  /**
   * Its steps are parts done in order (a study guide's chapters): ending a
   * block asks which part was last finished (src/data/parts.ts).
   */
  partsInOrder?: boolean;
}

export type StepStatus = "todo" | "doing" | "done";

/** A concrete, schedulable piece of an obligation. */
export interface Step {
  id: string;
  obligationId: string;
  title: string;
  /** The first physical/digital action. Required: it lowers start friction. */
  firstAction: string;
  load: LoadClass;
  /** Length of a suggested block. */
  minutes: number;
  /**
   * How long the whole step should take, if it's more than one block. Used
   * for time left, pace and slack of obligations with 2 or more steps; when
   * missing it comes from `minutes` and the estimate (engine/progress.ts).
   */
  projectedMinutes?: number;
  status: StepStatus;
  /** Step ids that must be done first. */
  blockedBy: string[];
  /** Resource ids this step needs (e.g. "azure"). */
  resources: string[];
  /**
   * Idle minutes inside the step (e.g. waiting for `terraform apply`).
   * The dispatcher suggests a companion task for that gap.
   */
  waitMinutes?: number;
  /** Where I stopped last time and what to do next. Written on exit. */
  breadcrumb?: string;
  /** The day it was marked done (for the weekly review); older steps have none. */
  doneOn?: ISODate;
}

/** Something steps depend on that can go down (Azure, the lab, a person). */
export interface Resource {
  id: string;
  name: string;
  /** If set and in the future, the resource is unavailable until then. */
  unavailableUntil?: ISODateTime;
}

/** Something I'm waiting on from someone else. */
export interface WaitingOn {
  id: string;
  trackId?: string;
  what: string;
  who: string;
  since: ISODate;
  chaseBy: ISODate;
  resolved?: boolean;
}

/** No-deadline micro task. Never enters the ranking. */
export interface FillerTask {
  id: string;
  title: string;
  sizeMinutes: 5 | 15 | 30 | 60;
  location: "home" | "desk" | "out" | "anywhere";
  progress: 0 | 50 | 100;
}

/** A time-of-day window with rules for what load it suits. */
export interface EnergyWindow {
  id: string;
  label: string;
  /** "HH:MM", local time. A window may cross midnight (end < start). */
  start: string;
  end: string;
  /** Loads that may be suggested in this window. */
  allowed: LoadClass[];
  /** Loads that fit this window best. */
  preferred: LoadClass[];
  /**
   * Awake but no tasks (e.g. while medication kicks in): nothing is
   * suggested, but reminders still go out. A window with no allowed loads
   * and no `awake` is sleep (quiet hours).
   */
  awake?: boolean;
}

/** Hours of productive capacity per day, by weekday plus overrides. */
export interface CapacityConfig {
  /** Index 0 = Sunday … 6 = Saturday. */
  weekday: [number, number, number, number, number, number, number];
  /** Specific dates that differ from the weekday template. */
  overrides: Record<ISODate, number>;
}

/** A daily checklist item, e.g. part of the morning medication chain. */
export interface Routine {
  id: string;
  title: string;
  /** Target time "HH:MM", if anchored to the clock. */
  time?: string;
  /** Position in its chain; lower comes first. */
  order: number;
  /** Weekdays it applies to (0 = Sunday). Every day if omitted. */
  days?: number[];
  /** Only on this date (a one-day checklist item added in the app). */
  date?: ISODate;
  /** Shown together in its own view (ADR 0019), not one by one in the checklist. */
  group?: "bathroom";
  /** Never missed: counts when done, neutral when not. */
  optional?: boolean;
  /** The local day it was added in the app; not expected before it. Older and seed items have none. */
  addedOn?: ISODate;
}

export interface Settings {
  timeZone: string;
  windows: EnergyWindow[];
  capacity: CapacityConfig;
}

/** Everything needed to start Cadence from scratch. */
export interface Seed {
  tracks: Track[];
  obligations: Obligation[];
  steps: Step[];
  resources: Resource[];
  waitingOn: WaitingOn[];
  fillers: FillerTask[];
  routines: Routine[];
  settings: Settings;
}

/** Why the user said "can't now" to a suggestion. */
export type CantNowReason =
  | { kind: "resource_down"; resourceId: string; forHours: number }
  | { kind: "low_energy" }
  | { kind: "short_on_time"; minutes: number }
  | { kind: "not_this_one"; stepId: string; forMinutes: number }
  /** Nothing from this track for a while (e.g. all of it needs the laptop). */
  | { kind: "not_this_track"; trackId: string; forMinutes: number };

export interface Snooze {
  stepId: string;
  until: ISODateTime;
}

/** Constraints that narrow what can be suggested right now. */
export interface Constraints {
  maxMinutes?: number;
  /** Highest load allowed right now (set by "low energy"). */
  loadCeiling?: LoadClass;
}
