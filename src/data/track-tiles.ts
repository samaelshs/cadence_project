import type { CapacityConfig, ISODate, Track } from "@/domain/types";
import { paceLevel, type PaceLevel } from "@/engine/pacing";
import { trackComplete, weightedCompletion, type ProjectedObligation } from "@/engine/progress";
import { daysBetween } from "@/engine/time";

/**
 * What a track's tile shows. Two separate signals (ADR 0020):
 * - the colour is danger only: the worst pace level among the track's open
 *   obligations (engine/pacing.ts `paceLevel`);
 * - `neglected` highlights when it was last worked on, once that is longer
 *   ago than its weekly quota allows. It never changes the colour.
 */
export type TileHealth = "done" | "ok" | "slipping" | "behind" | "late" | "frozen";

export interface TrackTile {
  /** Share finished, 0..100; the same number as the detail's header. */
  pct: number;
  health: TileHealth;
  /** Days since it was last worked on; undefined if never. */
  since?: number;
  neglected: boolean;
}

const RANK: Record<PaceLevel, number> = { done: 0, ok: 1, slipping: 2, behind: 3, late: 4 };

export function trackTile(
  track: Track,
  obligations: ProjectedObligation[],
  capacity: CapacityConfig,
  lastTouched: Record<string, ISODate>,
  today: ISODate,
): TrackTile {
  const own = obligations.filter((o) => o.trackId === track.id);
  const open = own
    .filter((o) => o.status === "active")
    .map((o) => paceLevel(o, capacity, today).level)
    .filter((l) => l !== "done");
  const last = lastTouched[track.id];
  const since = last ? daysBetween(last, today) : undefined;

  return {
    pct: Math.round(weightedCompletion(own) * 100),
    health: trackComplete(own)
      ? "done"
      : open.length === 0
        ? "frozen" // what's left is paused
        : open.reduce((worst, l) => (RANK[l] > RANK[worst] ? l : worst)),
    since,
    neglected:
      open.length > 0 && track.quotaPerWeek > 0 && since !== undefined && since > 7 / track.quotaPerWeek,
  };
}

/** The highlight in words, for screen readers and the tooltip. */
export const neglectText = (since: number, quotaPerWeek: number) =>
  `Not worked on for ${since} ${since === 1 ? "day" : "days"} (goal: ${quotaPerWeek} ${quotaPerWeek === 1 ? "time" : "times"} a week)`;
