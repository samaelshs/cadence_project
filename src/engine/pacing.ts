import type { CapacityConfig, ISODate, Obligation } from "@/domain/types";
import { drivingDeadline } from "./slack";
import { addDays, capacityBetween } from "./time";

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
