"use client";

import type { CapacityConfig, ISODate, Obligation, Track } from "@/domain/types";
import { computePace } from "@/engine/pacing";
import type { SlackInfo } from "@/engine/slack";
import { daysBetween } from "@/engine/time";

type Health = "ok" | "watch" | "behind" | "frozen";

const STYLE: Record<Health, string> = {
  ok: "border-emerald-700/60 bg-emerald-950/40",
  watch: "border-amber-600/70 bg-amber-950/40",
  behind: "border-rose-600/80 bg-rose-950/50",
  frozen: "border-zinc-700 bg-zinc-900/40 opacity-60",
};

const DOT: Record<Health, string> = {
  ok: "bg-emerald-400",
  watch: "bg-amber-400",
  behind: "bg-rose-400",
  frozen: "bg-zinc-500",
};

/**
 * One tile per track, always in the same order (track.position).
 * State is shown by colour only; tiles never move, so nothing hides.
 */
export function TrackRail(props: {
  tracks: Track[];
  obligations: Obligation[];
  slack: Map<string, SlackInfo>;
  capacity: CapacityConfig;
  lastTouched: Record<string, ISODate>;
  today: ISODate;
}) {
  const tiles = [...props.tracks]
    .filter((t) => !t.archived)
    .sort((a, b) => a.position - b.position)
    .map((track) => {
      const obs = props.obligations.filter((o) => o.trackId === track.id);
      const active = obs.filter((o) => o.status === "active");
      const est = obs.reduce((s, o) => s + o.estimateHours, 0);
      const done = obs.reduce((s, o) => s + Math.min(o.doneHours, o.estimateHours), 0);
      const pct = est > 0 ? Math.round((done / est) * 100) : 0;

      const worstSlack = Math.min(
        ...active.map((o) => props.slack.get(o.id)?.slackHours ?? Infinity),
      );
      const behindShare = Math.max(
        0,
        ...active.map((o) => {
          const p = computePace(o, props.capacity, props.today);
          return p && o.estimateHours > 0 ? p.behindHours / o.estimateHours : 0;
        }),
      );
      const last = props.lastTouched[track.id];
      const since = last ? daysBetween(last, props.today) : undefined;
      const neglected =
        track.quotaPerWeek > 0 && since !== undefined && since > 7 / track.quotaPerWeek;

      let health: Health = "ok";
      if (active.length === 0) health = "frozen";
      else if (worstSlack < 0 || behindShare > 0.15) health = "behind";
      else if (behindShare > 0.05 || neglected) health = "watch";

      return { track, pct, health, since };
    });

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {tiles.map(({ track, pct, health, since }) => (
        <div key={track.id} className={`rounded-lg border px-3 py-2 ${STYLE[health]}`}>
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[health]}`} />
            <span className="truncate text-sm font-medium">{track.name}</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded bg-zinc-800">
            <div className="h-full bg-zinc-300" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-1 text-xs text-zinc-400">
            {health === "frozen"
              ? "paused"
              : `${pct}% · ${since === undefined ? "not started" : since === 0 ? "today" : `${since}d ago`}`}
          </div>
        </div>
      ))}
    </div>
  );
}
