"use client";

import { useState } from "react";
import type { CapacityConfig, ISODate, Obligation, Track } from "@/domain/types";
import type { AppState } from "@/data/state";
import { TrackDetail } from "./TrackDetail";
import { paceLevel, type PaceLevel } from "@/engine/pacing";
import type { SlackInfo } from "@/engine/slack";
import { daysBetween } from "@/engine/time";

/**
 * Tile colour = the worst pace level among the track's open parts
 * (engine/pacing.ts `paceLevel`): yellow, orange, red only once the time
 * gone makes being behind matter. A track left untouched past its weekly
 * quota is yellow too. All parts complete: done, never a warning colour.
 */
type Health = "done" | "ok" | "slipping" | "behind" | "late" | "frozen";

const STYLE: Record<Health, string> = {
  done: "border-emerald-800/50 bg-zinc-900/40",
  ok: "border-emerald-700/60 bg-emerald-950/40",
  slipping: "border-yellow-500/70 bg-yellow-950/30",
  behind: "border-orange-500/80 bg-orange-950/40",
  late: "border-rose-600/80 bg-rose-950/50",
  frozen: "border-zinc-700 bg-zinc-900/40 opacity-60",
};

const DOT: Record<Health, string> = {
  done: "bg-emerald-400",
  ok: "bg-emerald-400",
  slipping: "bg-yellow-400",
  behind: "bg-orange-400",
  late: "bg-rose-400",
  frozen: "bg-zinc-500",
};

const RANK: Record<PaceLevel, number> = { done: 0, ok: 1, slipping: 2, behind: 3, late: 4 };

/**
 * One tile per track, always in the same order (track.position).
 * State is shown by colour only; tiles never move, so nothing hides.
 * Tapping a tile opens its parts (obligations) and their steps below the rail.
 */
export function TrackRail(props: {
  tracks: Track[];
  obligations: Obligation[];
  slack: Map<string, SlackInfo>;
  capacity: CapacityConfig;
  lastTouched: Record<string, ISODate>;
  today: ISODate;
  state: AppState;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const tiles = [...props.tracks]
    .filter((t) => !t.archived)
    .sort((a, b) => a.position - b.position)
    .map((track) => {
      const obs = props.obligations.filter((o) => o.trackId === track.id);
      const active = obs.filter((o) => o.status === "active");
      const est = obs.reduce((s, o) => s + o.estimateHours, 0);
      const done = obs.reduce((s, o) => s + Math.min(o.doneHours, o.estimateHours), 0);
      const pct = est > 0 ? Math.round((done / est) * 100) : 0;

      const levels = active.map((o) => paceLevel(o, props.capacity, props.today).level);
      const worst = levels.reduce<PaceLevel>((w, l) => (RANK[l] > RANK[w] ? l : w), "done");
      const last = props.lastTouched[track.id];
      const since = last ? daysBetween(last, props.today) : undefined;
      const open = levels.some((l) => l !== "done");
      const neglected =
        open && track.quotaPerWeek > 0 && since !== undefined && since > 7 / track.quotaPerWeek;
      const complete = obs.length > 0 && obs.every((o) => o.status === "done" || o.status === "dropped" || (o.estimateHours > 0 && o.doneHours >= o.estimateHours));

      let health: Health;
      if (complete || (active.length > 0 && !open)) health = "done";
      else if (active.length === 0) health = "frozen";
      else if (worst === "ok" && neglected) health = "slipping";
      else health = worst === "done" ? "ok" : worst;

      return { track, pct, health, since };
    });

  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {tiles.map(({ track, pct, health, since }) => (
          <button
            key={track.id}
            onClick={() => setOpen(open === track.id ? null : track.id)}
            aria-expanded={open === track.id}
            aria-controls={open === track.id ? `track-detail-${track.id}` : undefined}
            className={`rounded-lg border px-3 py-2 text-left transition hover:brightness-125 ${STYLE[health]} ${
              open === track.id ? "ring-2 ring-zinc-300" : ""
            }`}
          >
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
                : health === "done"
                  ? "✓ complete"
                  : `${pct}% · ${since === undefined ? "not started" : since === 0 ? "today" : `${since}d ago`}`}
            </div>
          </button>
        ))}
      </div>
      {open && (
        <TrackDetail state={props.state} today={props.today} trackId={open} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}
