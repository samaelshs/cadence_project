/**
 * Is the 15-minute reminder job still reaching this account? The job runs
 * every 15 minutes; one missed run can happen (a slow deploy, a cold start),
 * two in a row means something is wrong.
 */
export const TICK_LATE_AFTER_MINUTES = 35;

export type TickHealth =
  { kind: "ok"; ranAt: string } | { kind: "late"; ranAt: string; minutes: number } | { kind: "never" };

export function tickHealth(ranAt: string | null, now: number): TickHealth {
  if (!ranAt) return { kind: "never" };
  const minutes = Math.floor((now - Date.parse(ranAt)) / 60_000);
  return minutes > TICK_LATE_AFTER_MINUTES ? { kind: "late", ranAt, minutes } : { kind: "ok", ranAt };
}
