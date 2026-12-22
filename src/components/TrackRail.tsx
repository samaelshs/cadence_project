"use client";

import { useState } from "react";
import type { CapacityConfig, ISODate, Track } from "@/domain/types";
import type { AppState } from "@/data/state";
import { TrackDetail } from "./TrackDetail";
import { neglectText, trackTile, type TileHealth } from "@/data/track-tiles";
import type { ProjectedObligation } from "@/engine/progress";
import type { SlackInfo } from "@/engine/slack";

const STYLE: Record<TileHealth, string> = {
  done: "border-emerald-800/50 bg-zinc-900/40",
  ok: "border-emerald-700/60 bg-emerald-950/40",
  slipping: "border-yellow-500/70 bg-yellow-950/30",
  behind: "border-orange-500/80 bg-orange-950/40",
  late: "border-rose-600/80 bg-rose-950/50",
  frozen: "border-zinc-700 bg-zinc-900/40 opacity-60",
};

const DOT: Record<TileHealth, string> = {
  done: "bg-emerald-400",
  ok: "bg-emerald-400",
  slipping: "bg-yellow-400",
  behind: "bg-orange-400",
  late: "bg-rose-400",
  frozen: "bg-zinc-500",
};

/**
 * One tile per track, always in the same order (track.position).
 * The colour shows danger only, and a track left untouched past its weekly
 * quota gets its "Nd ago" highlighted instead (data/track-tiles.ts). Tiles
 * never move, so nothing hides.
 * Tapping a tile opens its parts (obligations) and their steps below the rail.
 */
export function TrackRail(props: {
  tracks: Track[];
  obligations: ProjectedObligation[];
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
    .map((track) => ({
      track,
      ...trackTile(track, props.obligations, props.capacity, props.lastTouched, props.today),
    }));

  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {tiles.map(({ track, pct, health, since, neglected }) => (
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
              {health === "frozen" ? (
                "paused"
              ) : health === "done" ? (
                "✓ complete"
              ) : (
                <>
                  {pct}% ·{" "}
                  {neglected && since !== undefined ? (
                    <Neglected days={since} quota={track.quotaPerWeek} />
                  ) : since === undefined ? (
                    "not started"
                  ) : since === 0 ? (
                    "today"
                  ) : (
                    `${since}d ago`
                  )}
                </>
              )}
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

/** "9d ago" in amber with a clock; the reason is read out and shown on hover. */
function Neglected({ days, quota }: { days: number; quota: number }) {
  const text = neglectText(days, quota);
  return (
    <span className="whitespace-nowrap text-amber-400" title={text}>
      <svg
        viewBox="0 0 16 16"
        className="mr-1 inline h-3 w-3 align-[-0.125em]"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        aria-hidden
      >
        <circle cx="8" cy="8" r="6.5" />
        <path d="M8 4.5V8l2.5 1.5" />
      </svg>
      <span aria-hidden>{days}d ago</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
