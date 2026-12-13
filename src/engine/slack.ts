import type {
  CapacityConfig,
  Deadline,
  DeadlineKind,
  ISODate,
  Obligation,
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
   * Hours left over after this obligation AND everything due before it
   * get done. Negative = not feasible at current capacity.
   */
  slackHours: number;
  /** Slack converted to days, using the average daily capacity until the deadline. */
  slackDays: number;
  /**
   * Latest date to start and still finish this obligation plus everything
   * due before it. Undefined when that is already impossible.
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

  const result = new Map<string, SlackInfo>();
  let cumulative = 0;
  let i = 0;
  while (i < withDeadline.length) {
    // Obligations sharing a deadline date compete for the same window.
    const date = withDeadline[i].d.date;
    const group = [];
    while (i < withDeadline.length && withDeadline[i].d.date === date) {
      group.push(withDeadline[i++]);
    }
    cumulative += group.reduce((s, x) => s + remainingHours(x.o), 0);

    const available = capacityBetween(capacity, today, date);
    const slackHours = available - cumulative;
    const days = Math.max(1, daysBetween(today, date) + 1);
    const avgPerDay = available / days || 1;
    const startBy = latestStart(capacity, today, date, cumulative);

    for (const { o, d } of group) {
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

/** Walk back from the deadline until enough capacity is collected. */
function latestStart(
  capacity: CapacityConfig,
  today: ISODate,
  deadline: ISODate,
  hoursNeeded: number,
): ISODate | undefined {
  if (hoursNeeded <= 0) return deadline;
  let collected = 0;
  for (let d = deadline; d >= today; d = addDays(d, -1)) {
    collected += capacityOn(capacity, d);
    if (collected >= hoursNeeded) return d;
  }
  return undefined;
}
