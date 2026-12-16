import type { CapacityConfig, ISODate, Obligation } from "@/domain/types";
import { drivingDeadline } from "./slack";
import { addDays, capacityBetween, daysBetween } from "./time";

export interface PaceInfo {
  obligationId: string;
  /** Hours that should be done by the start of today to stay on the pace line. */
  expectedDoneHours: number;
  /** expected − done. Positive = behind the pace line. */
  behindHours: number;
  /** done / estimate, 0..1. */
  fractionDone: number;
}

/**
 * Pace line: work should be spread over the capacity between startDate
 * and the driving deadline. Days with more capacity "owe" more progress,
 * so a family day at Christmas does not count against me.
 */
export function computePace(
  o: Obligation,
  capacity: CapacityConfig,
  today: ISODate,
): PaceInfo | undefined {
  const deadline = drivingDeadline(o);
  if (!deadline || o.estimateHours <= 0) return undefined;

  const total = capacityBetween(capacity, o.startDate, deadline.date);
  const elapsed = capacityBetween(capacity, o.startDate, addDays(today, -1));
  const fractionDue = total > 0 ? Math.min(1, elapsed / total) : 1;
  const expectedDoneHours = o.estimateHours * fractionDue;

  return {
    obligationId: o.id,
    expectedDoneHours,
    behindHours: expectedDoneHours - o.doneHours,
    fractionDone: Math.min(1, o.doneHours / o.estimateHours),
  };
}

/**
 * Relative lag within sibling groups: how far each obligation's
 * fraction done is below its group's average (0..1, 0 = not behind).
 * This is what stops one study guide silently falling behind the others.
 */
export function siblingLag(obligations: Obligation[]): Map<string, number> {
  const groups = new Map<string, Obligation[]>();
  for (const o of obligations) {
    if (!o.siblingGroupId || o.status !== "active" || o.estimateHours <= 0) continue;
    const g = groups.get(o.siblingGroupId) ?? [];
    g.push(o);
    groups.set(o.siblingGroupId, g);
  }

  const lag = new Map<string, number>();
  for (const members of groups.values()) {
    const fractions = members.map((o) => Math.min(1, o.doneHours / o.estimateHours));
    const mean = fractions.reduce((a, b) => a + b, 0) / fractions.length;
    members.forEach((o, i) => lag.set(o.id, Math.max(0, mean - fractions[i])));
  }
  return lag;
}

/**
 * How worried to be about one obligation's pace, by how far behind it is and
 * how much of its time (start date → driving deadline, in calendar days) has
 * gone. Being a little behind early on is normal and isn't flagged:
 * - late (red):      > 50 % of the time gone and > 3 h behind, or > 70 % gone and > 1.5 h behind
 * - behind (orange): > 2 h behind
 * - slipping (yellow): > 1.5 h behind and > 25 % of the time gone
 * - ok, or done once the work is complete (a finished part is never flagged).
 */
export type PaceLevel = "done" | "ok" | "slipping" | "behind" | "late";

export const PACE_RULES = {
  late: [
    { elapsed: 0.5, behindHours: 3 },
    { elapsed: 0.7, behindHours: 1.5 },
  ],
  behind: { behindHours: 2 },
  slipping: { elapsed: 0.25, behindHours: 1.5 },
} as const;

export function paceLevel(
  o: Obligation,
  capacity: CapacityConfig,
  today: ISODate,
): { level: PaceLevel; behindHours: number; elapsed: number } {
  if (o.status === "done" || o.status === "dropped" || (o.estimateHours > 0 && o.doneHours >= o.estimateHours))
    return { level: "done", behindHours: 0, elapsed: 1 };
  const pace = computePace(o, capacity, today);
  const deadline = drivingDeadline(o);
  if (!pace || !deadline) return { level: "ok", behindHours: 0, elapsed: 0 };
  const span = daysBetween(o.startDate, deadline.date);
  const elapsed = span <= 0 ? 1 : Math.min(1, Math.max(0, daysBetween(o.startDate, today) / span));
  const b = pace.behindHours;
  const level: PaceLevel = PACE_RULES.late.some((r) => elapsed > r.elapsed && b > r.behindHours)
    ? "late"
    : b > PACE_RULES.behind.behindHours
      ? "behind"
      : b > PACE_RULES.slipping.behindHours && elapsed > PACE_RULES.slipping.elapsed
        ? "slipping"
        : "ok";
  return { level, behindHours: Math.max(0, b), elapsed };
}
