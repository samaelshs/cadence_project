"use client";

import { useState } from "react";
import type { ISODate } from "@/domain/types";
import type { AppState } from "@/data/state";
import { leftText, partsText, trackBreakdown, type TrackPart } from "@/data/reports";
import { STATUS } from "./Reports";

const hours = (h: number) => `${Math.round(h * 10) / 10} h`;

/** A track's parts with their own progress and status, and each part's steps (opened from its tile). */
export function TrackDetail(props: {
  state: AppState;
  today: ISODate;
  trackId: string;
  onClose: () => void;
}) {
  const track = props.state.tracks.find((t) => t.id === props.trackId);
  const b = trackBreakdown(props.state, props.today, props.trackId);
  const [open, setOpen] = useState<string | null>(null);
  if (!track) return null;

  return (
    <section
      id={`track-detail-${track.id}`}
      aria-label={`${track.name}: parts`}
      className="mt-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">
          {track.name}{" "}
          <span className="font-normal text-zinc-400">
            {b.complete ? "✓ complete" : `${Math.round(b.fraction * 100)}%`}
            {b.leftHours > 0 && ` · ${leftText(b.leftHours)}`}
          </span>{" "}
          <span className="text-xs font-normal text-zinc-500">{hours(b.loggedHours)} logged</span>
        </h3>
        <button onClick={props.onClose} className="text-xs text-zinc-400 underline hover:text-zinc-200">
          close
        </button>
      </div>
      <p className="mb-3 text-[11px] text-zinc-500">
        Bigger items count for more. Within an item, only finished parts count.
      </p>
      <ul className="flex flex-col gap-3">
        {b.parts.map((p) => (
          <Part key={p.id} p={p} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)} />
        ))}
      </ul>
    </section>
  );
}

function Part({ p, open, onToggle }: { p: TrackPart; open: boolean; onToggle: () => void }) {
  const st = STATUS[p.status];
  const pct = Math.round(p.fraction * 100);
  const doneSteps = p.steps.filter((s) => s.status === "done").length;
  const due = p.deadline
    ? `${p.deadline.label ?? p.deadline.kind} ${p.deadline.date}${
        p.status === "done"
          ? ""
          : p.deadline.daysLeft < 0
            ? ` · ${-p.deadline.daysLeft}d ago`
            : p.deadline.daysLeft === 0
              ? " · today"
              : ` · in ${p.deadline.daysLeft}d`
      }`
    : "no deadline";

  return (
    <li>
      <button
        onClick={onToggle}
        aria-expanded={open}
        disabled={!p.steps.length}
        className="w-full rounded-lg text-left hover:bg-zinc-800/50 disabled:hover:bg-transparent"
      >
        <div className="flex items-baseline gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate">
            {p.steps.length > 0 && <span className="mr-1 text-zinc-500">{open ? "▾" : "▸"}</span>}
            {p.title}
          </span>
          <span className="shrink-0 text-xs font-medium" style={{ color: st.color }}>
            {st.icon} {st.label}
          </span>
          <span className="w-10 shrink-0 text-right tabular-nums">{pct}%</span>
        </div>
        <div className="relative mt-1 h-1.5 rounded bg-zinc-800">
          <div className="h-full rounded bg-[#338ced]" style={{ width: `${pct}%` }} />
          {p.status !== "done" && p.status !== "paused" && !!p.expectedFraction && (
            <div
              className="absolute -top-0.5 h-2.5 w-0.5 bg-zinc-200"
              style={{ left: `${Math.round(p.expectedFraction * 100)}%` }}
              title="Where the pace line says it should be by now"
            />
          )}
        </div>
        <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-zinc-500">
          <span>{due}</span>
          {p.parts ? (
            <>
              <span className="text-zinc-300">{partsText(p.parts)}</span>
              {p.leftHours > 0 && <span className="text-zinc-300">{leftText(p.leftHours)}</span>}
              <span>{hours(p.loggedHours)} logged</span>
            </>
          ) : (
            <span>
              {/* Finished work counts as its whole estimate, which isn't time logged. */}
              {p.status === "done"
                ? `${hours(p.loggedHours)} logged`
                : `${hours(Math.min(p.doneHours, p.estimateHours))} of ${hours(p.estimateHours)}`}
            </span>
          )}
          {!p.parts && p.steps.length > 0 && (
            <span>
              {doneSteps}/{p.steps.length} steps
            </span>
          )}
          {p.behindHours > 0 && p.status !== "done" && <span>{hours(p.behindHours)} behind pace</span>}
        </div>
      </button>
      {open && (
        <ul className="mt-2 ml-4 flex flex-col gap-1 border-l border-zinc-800 pl-3 text-sm">
          {p.steps.map((s) => (
            <li key={s.id} className="flex items-baseline gap-2">
              <span
                className={`w-4 shrink-0 ${s.status === "done" ? "text-emerald-400" : s.status === "doing" ? "text-sky-400" : "text-zinc-600"}`}
                aria-hidden
              >
                {s.status === "done" ? "✓" : s.status === "doing" ? "◐" : "○"}
              </span>
              <span className="min-w-0 flex-1">
                <span className={s.status === "done" ? "text-zinc-500 line-through" : ""}>{s.title}</span>
                <span className="sr-only">
                  {" "}
                  ({s.status === "done" ? "done" : s.status === "doing" ? "in progress" : "to do"})
                </span>
                <span className="block text-xs text-zinc-500">
                  {s.minutes} min{s.blocked ? " · waiting on an earlier step" : ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
