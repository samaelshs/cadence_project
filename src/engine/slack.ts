import type {
  CapacityConfig,
  Deadline,
  DeadlineKind,
  ISODate,
  Obligation,
  Step,
} from "@/domain/types";
import { addDays, capacityBetween, capacityOn, daysBetween } from "./time";

/** Tie-break when two deadlines share a date: the more binding one wins. */
const KIND_RANK: Record<DeadlineKind, number> = {
  official: 0,
  hard: 1,
  personal: 2,
  soft: 3,
};

/**
 * The deadline that drives pacing: the earliest one, because a personal
 * target set before the official date is the one I actually work toward.
 */
export function drivingDeadline(o: Obligation): Deadline | undefined {
  return [...o.deadlines].sort(
    (a, b) => a.date.localeCompare(b.date) || KIND_RANK[a.kind] - KIND_RANK[b.kind],
  )[0];
}

/**
 * Obligations with work credited by finished steps: a part whose steps are
 * all done counts as complete, even if the hours logged fall short of the
 * estimate (finishing early is common: estimates are rough). Logged hours
 * above the estimate stay as they are.
 */
export function creditFinished(obligations: Obligation[], steps: Step[]): Obligation[] {
  const open = new Set<string>();
  const any = new Set<string>();
  for (const s of steps) {
    any.add(s.obligationId);
    if (s.status !== "done") open.add(s.obligationId);
  }
  return obligations.map((o) =>
    any.has(o.id) && !open.has(o.id) && o.doneHours < o.estimateHours
      ? { ...o, doneHours: o.estimateHours }
      : o,
  );
}

export function remainingHours(o: Obligation): number {
  return Math.max(0, o.estimateHours - o.doneHours);
}

export interface SlackInfo {
  obligationId: string;
  deadline: Deadline;
  remainingHours: number;
  /** Capacity from today to the deadline, both days included. */
  availableHours: number;
  /**
   * Spare hours: capacity minus all work due by this deadline, and never
   * more than the spare hours at any later deadline.
   * Negative = not feasible at current capacity.
   */
  slackHours: number;
  /** Slack converted to days, using the average daily capacity until the deadline. */
  slackDays: number;
  /**
   * Last day that can pass with nothing done before the plan becomes
   * infeasible. Undefined when it already is.
   */
  startBy?: ISODate;
}

/**
 * Earliest-deadline-first slack.
 *
 * All active obligations share one pool of capacity, so the slack of an
 * obligation is: capacity from today to its deadline, minus the remaining
 * work of itself and of everything due on or before that deadline.
 * This is the standard feasibility test for scheduling on one "machine"
 * (me) with deadlines: if every slack is ≥ 0, an order exists that meets
 * all deadlines.
 */
export function computeSlack(
  obligations: Obligation[],
  capacity: CapacityConfig,
  today: ISODate,
): Map<string, SlackInfo> {
  const withDeadline = obligations
    .filter((o) => o.status === "active")
    .map((o) => ({ o, d: drivingDeadline(o) }))
    .filter((x): x is { o: Obligation; d: Deadline } => x.d !== undefined)
    .sort((a, b) => a.d.date.localeCompare(b.d.date));

  // Pass 1 (forward): for each deadline date, capacity until then minus
  // all work due on or before it.
  const groups: { date: ISODate; members: typeof withDeadline; available: number; raw: number }[] = [];
  let cumulative = 0;
  let i = 0;
  while (i < withDeadline.length) {
    // Obligations sharing a deadline date compete for the same window.
    const date = withDeadline[i].d.date;
    const members: typeof withDeadline = [];
    while (i < withDeadline.length && withDeadline[i].d.date === date) {
      members.push(withDeadline[i++]);
    }
    cumulative += members.reduce((s, x) => s + remainingHours(x.o), 0);
    const available = capacityBetween(capacity, today, date);
    groups.push({ date, members, available, raw: available - cumulative });
  }

  // Pass 2 (backward): an hour lost now is lost for every later deadline
  // too, so the slack of a deadline is the smallest raw slack of any
  // deadline on or after it. Without this, an early deadline looks
  // relaxed while later ones are already tight.
  const result = new Map<string, SlackInfo>();
  let minLater = Infinity;
  for (let g = groups.length - 1; g >= 0; g--) {
    const { date, members, available, raw } = groups[g];
    minLater = Math.min(minLater, raw);
    const slackHours = minLater;
    const days = Math.max(1, daysBetween(today, date) + 1);
    const avgPerDay = available / days || 1;
    const startBy = slackHours < 0 ? undefined : startByDate(capacity, today, slackHours);

    for (const { o, d } of members) {
      result.set(o.id, {
        obligationId: o.id,
        deadline: d,
        remainingHours: remainingHours(o),
        availableHours: available,
        slackHours,
        slackDays: slackHours / avgPerDay,
        startBy,
      });
    }
  }
  return result;
}

/**
 * The day by which the slack is used up if nothing gets done: walk
 * forward from today spending capacity until the slack is gone.
 */
function startByDate(
  capacity: CapacityConfig,
  today: ISODate,
  slackHours: number,
): ISODate {
  let left = slackHours;
  let d = today;
  for (let n = 0; n < 3660; n++) {
    left -= capacityOn(capacity, d);
    if (left < 0) return d;
    d = addDays(d, 1);
  }
  return d;
}
