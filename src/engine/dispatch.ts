import {
  LOAD_ORDER,
  type CantNowReason,
  type CapacityConfig,
  type Constraints,
  type DeadlineKind,
  type EnergyWindow,
  type FillerTask,
  type ISODate,
  type ISODateTime,
  type Obligation,
  type Resource,
  type Snooze,
  type Step,
  type Track,
} from "@/domain/types";
import { computePace, siblingLag } from "./pacing";
import { computeSlack } from "./slack";
import { currentWindow, daysBetween } from "./time";

/**
 * Scoring weights. Every term is roughly on a 0..3 scale, so a weight of 1
 * means "this factor matters as much as the others". Tune here; every
 * suggestion explains which terms produced it.
 */
export const WEIGHTS = {
  urgency: 1.0,
  behindPace: 0.8,
  // Sibling lag picks WHICH sibling goes next; it must not override the
  // energy window (a medium study block shouldn't steal the heavy peak).
  siblingLag: 0.5,
  neglect: 0.7,
  // Matching load to the window is a core rule of the energy model.
  windowFit: 1.0,
  continuity: 0.4,
  unblocks: 0.3,
} as const;

/** How much each deadline kind counts toward urgency. */
const KIND_WEIGHT: Record<DeadlineKind, number> = {
  official: 1,
  hard: 1,
  personal: 0.85,
  soft: 0.7,
};

/** In the drawer, each extra pick from the same track is multiplied by this. */
const SAME_TRACK_PENALTY = 0.6;

export interface DispatchInput {
  /** Exact current instant, for comparing snoozes and resource outages. */
  instant: ISODateTime;
  /** Local date and minutes since midnight. */
  today: ISODate;
  minutes: number;
  tracks: Track[];
  obligations: Obligation[];
  steps: Step[];
  resources: Resource[];
  snoozes: Snooze[];
  windows: EnergyWindow[];
  capacity: CapacityConfig;
  /** Last date each track was worked on. */
  lastTouched: Record<string, ISODate>;
  constraints?: Constraints;
}

export interface Reason {
  factor: keyof typeof WEIGHTS;
  points: number;
  text: string;
}

export interface Suggestion {
  step: Step;
  obligation: Obligation;
  track: Track;
  score: number;
  reasons: Reason[];
  /** Driving deadline date, if the obligation has one. */
  due?: ISODate;
}

export interface DispatchResult {
  window?: EnergyWindow;
  now?: Suggestion;
  alternatives: Suggestion[];
  /** Every eligible step, ranked, before diversification. */
  ranked: Suggestion[];
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * Rank everything that can be done right now and pick one main
 * suggestion plus up to `drawerSize` varied alternatives.
 */
export function dispatch(input: DispatchInput, drawerSize = 4): DispatchResult {
  const window = currentWindow(input.windows, input.minutes);
  const ranked = rankSteps(input, window);

  const picked: Suggestion[] = [];
  const pool = [...ranked];
  while (picked.length < 1 + drawerSize && pool.length > 0) {
    let bestIdx = 0;
    let bestAdj = -Infinity;
    pool.forEach((s, i) => {
      const sameTrack = picked.filter((p) => p.track.id === s.track.id).length;
      // The tiny subtraction breaks ties in favour of a track not shown yet.
      const adj = s.score * SAME_TRACK_PENALTY ** sameTrack - sameTrack * 1e-6;
      if (adj > bestAdj) {
        bestAdj = adj;
        bestIdx = i;
      }
    });
    picked.push(pool.splice(bestIdx, 1)[0]);
  }

  return { window, now: picked[0], alternatives: picked.slice(1), ranked };
}

/** A snooze that covers a whole track is stored under this id. */
export const trackSnoozeId = (trackId: string) => `track:${trackId}`;

export function rankSteps(input: DispatchInput, window?: EnergyWindow): Suggestion[] {
  const now = Date.parse(input.instant);
  const obligations = new Map(input.obligations.map((o) => [o.id, o]));
  const tracks = new Map(input.tracks.map((t) => [t.id, t]));
  const stepsById = new Map(input.steps.map((s) => [s.id, s]));
  const downResources = new Set(
    input.resources
      .filter((r) => r.unavailableUntil && Date.parse(r.unavailableUntil) > now)
      .map((r) => r.id),
  );
  const snoozed = new Set(
    input.snoozes.filter((s) => Date.parse(s.until) > now).map((s) => s.stepId),
  );
  const slack = computeSlack(input.obligations, input.capacity, input.today);
  const lag = siblingLag(input.obligations);
  const c = input.constraints ?? {};

  // Earliest start date of each track's active obligations.
  const trackStart = new Map<string, ISODate>();
  for (const o of input.obligations) {
    if (o.status !== "active") continue;
    const cur = trackStart.get(o.trackId);
    if (!cur || o.startDate < cur) trackStart.set(o.trackId, o.startDate);
  }

  // How many open steps each step unblocks.
  const unblockCount = new Map<string, number>();
  for (const s of input.steps) {
    if (s.status === "done") continue;
    for (const b of s.blockedBy) unblockCount.set(b, (unblockCount.get(b) ?? 0) + 1);
  }

  const out: Suggestion[] = [];
  for (const step of input.steps) {
    const obligation = obligations.get(step.obligationId);
    const track = obligation && tracks.get(obligation.trackId);
    if (!obligation || !track || track.archived) continue;

    // ---- eligibility: hard filters, never scored ----
    if (step.status === "done" || obligation.status !== "active") continue;
    // Not before the part's start date: work that can't be done yet isn't suggested.
    if (obligation.startDate > input.today) continue;
    if (step.blockedBy.some((b) => stepsById.get(b)?.status !== "done")) continue;
    if (step.resources.some((r) => downResources.has(r))) continue;
    if (snoozed.has(step.id) || snoozed.has(trackSnoozeId(track.id))) continue;
    if (window && !window.allowed.includes(step.load)) continue;
    if (c.maxMinutes !== undefined && step.minutes > c.maxMinutes) continue;
    if (c.loadCeiling && LOAD_ORDER[step.load] > LOAD_ORDER[c.loadCeiling]) continue;

    // ---- scoring ----
    const reasons: Reason[] = [];
    const add = (factor: keyof typeof WEIGHTS, raw: number, text: string) => {
      const points = raw * WEIGHTS[factor];
      if (points > 0.05) reasons.push({ factor, points: round1(points), text });
    };

    const sl = slack.get(obligation.id);
    if (sl) {
      const raw =
        sl.slackHours < 0 ? 3 : 3 * Math.exp(-sl.slackDays / 7);
      const days = round1(sl.slackDays);
      add(
        "urgency",
        raw * KIND_WEIGHT[sl.deadline.kind],
        sl.slackHours < 0
          ? `${sl.deadline.kind} deadline ${sl.deadline.date} is over capacity by ${round1(-sl.slackHours)} h`
          : `${days} days of slack before ${sl.deadline.kind} deadline ${sl.deadline.date}`,
      );
    }

    const pace = computePace(obligation, input.capacity, input.today);
    if (pace && pace.behindHours >= 0.1) {
      add(
        "behindPace",
        clamp((pace.behindHours / obligation.estimateHours) * 10, 0, 2),
        `${round1(pace.behindHours)} h behind its pace line`,
      );
    }

    const l = lag.get(obligation.id) ?? 0;
    if (l > 0) {
      add(
        "siblingLag",
        clamp(l * 5, 0, 1.5),
        `${Math.round(l * 100)} pts behind its sibling group`,
      );
    }

    // Never touched: count from when the track's work started.
    const last = input.lastTouched[track.id] ?? trackStart.get(track.id);
    const gap = track.quotaPerWeek > 0 ? 7 / track.quotaPerWeek : Infinity;
    if (last && Number.isFinite(gap)) {
      const since = daysBetween(last, input.today);
      add(
        "neglect",
        clamp(since / gap - 1, 0, 2),
        `${track.name} untouched for ${since} days`,
      );
    }

    if (window?.preferred.includes(step.load)) {
      add("windowFit", 1, `${step.load} work fits the ${window.label} window`);
    }

    if (step.status === "doing" || step.breadcrumb) {
      add("continuity", 1, "already in progress: pick up from your breadcrumb");
    }

    const unblocks = unblockCount.get(step.id) ?? 0;
    if (unblocks > 0) {
      add("unblocks", clamp(unblocks, 0, 3), `unblocks ${unblocks} other step(s)`);
    }

    reasons.sort((a, b) => b.points - a.points);
    const score = round1(reasons.reduce((s, r) => s + r.points, 0));
    out.push({ step, obligation, track, score, reasons, due: sl?.deadline.date });
  }

  // Equal scores: earliest deadline first (EDF), then seed order.
  return out.sort(
    (a, b) => b.score - a.score || (a.due ?? "9999").localeCompare(b.due ?? "9999"),
  );
}

/**
 * For a step with idle waiting time (e.g. terraform apply), the best
 * thing to do during the wait: fits in the gap, isn't heavy, and doesn't
 * need the same resources. Same-track work is preferred.
 */
export function companionFor(
  step: Step,
  ranked: Suggestion[],
): Suggestion | undefined {
  if (!step.waitMinutes) return undefined;
  const sameTrackOf = ranked.find((s) => s.step.id === step.id)?.track.id;
  return ranked
    .filter(
      (s) =>
        s.step.id !== step.id &&
        s.step.minutes <= step.waitMinutes! &&
        s.step.load !== "heavy" &&
        !s.step.resources.some((r) => step.resources.includes(r)),
    )
    .map((s) => ({ s, adj: s.score + (s.track.id === sameTrackOf ? 1 : 0) }))
    .sort((a, b) => b.adj - a.adj)[0]?.s;
}

/** State touched by a "can't now" answer. */
export interface CantNowState {
  resources: Resource[];
  snoozes: Snooze[];
  constraints: Constraints;
}

/**
 * Apply a "can't now" answer. Pure: returns a new state. Each reason
 * changes something real, so the next suggestion is different for a reason.
 */
export function applyCantNow(
  state: CantNowState,
  reason: CantNowReason,
  instant: ISODateTime,
): CantNowState {
  const at = (minutes: number) =>
    new Date(Date.parse(instant) + minutes * 60_000).toISOString();

  switch (reason.kind) {
    case "resource_down":
      return {
        ...state,
        resources: state.resources.map((r) =>
          r.id === reason.resourceId
            ? { ...r, unavailableUntil: at(reason.forHours * 60) }
            : r,
        ),
      };
    case "low_energy": {
      const current = state.constraints.loadCeiling ?? "heavy";
      const lower = (Object.keys(LOAD_ORDER) as (keyof typeof LOAD_ORDER)[]).find(
        (k) => LOAD_ORDER[k] === Math.max(0, LOAD_ORDER[current] - 1),
      )!;
      return { ...state, constraints: { ...state.constraints, loadCeiling: lower } };
    }
    case "short_on_time":
      return {
        ...state,
        constraints: { ...state.constraints, maxMinutes: reason.minutes },
      };
    case "not_this_track":
      return {
        ...state,
        snoozes: [
          ...state.snoozes.filter((s) => s.stepId !== trackSnoozeId(reason.trackId)),
          { stepId: trackSnoozeId(reason.trackId), until: at(reason.forMinutes) },
        ],
      };
    case "not_this_one":
      return {
        ...state,
        snoozes: [
          ...state.snoozes.filter((s) => s.stepId !== reason.stepId),
          { stepId: reason.stepId, until: at(reason.forMinutes) },
        ],
      };
  }
}

/**
 * Filler tasks that fit a free slot. They never compete with obligations;
 * they appear only when asked for ("I have 15 minutes") or in gaps.
 */
export function fillersFor(
  fillers: FillerTask[],
  minutes: number,
  location?: FillerTask["location"],
): FillerTask[] {
  return fillers.filter(
    (f) =>
      f.progress < 100 &&
      f.sizeMinutes <= minutes &&
      (!location || f.location === "anywhere" || f.location === location),
  );
}

/** "Pick for me": one random filler, so there is nothing to choose. */
export function pickFiller(
  fillers: FillerTask[],
  minutes: number,
  location?: FillerTask["location"],
  random: () => number = Math.random,
): FillerTask | undefined {
  const fit = fillersFor(fillers, minutes, location);
  return fit[Math.floor(random() * fit.length)];
}
