"use client";

import { useState } from "react";
import type { ISODate, ISODateTime } from "@/domain/types";
import type { AppState } from "@/data/state";
import type { TallyWeekRow } from "@/data/tallies";
import { mondayOf, weeklyReview, type WeeklyRow } from "@/data/weekly";
import { addDays } from "@/engine/time";

/** The weekly review (ADR 0015): career check-in first, then the week's numbers. */

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h2 = "text-sm font-semibold uppercase tracking-wider text-zinc-400";
const DONE = "#9c9c9c";
const WEEK = "#338ced";
const ATTENTION = "#f0802a";

const day = (d: ISODate, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
  new Intl.DateTimeFormat("en-GB", { ...opts, timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const hm = (min: number) =>
  min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}` : `${min} min`;
const pct = (x: number) => `${Math.round(x * 100)}%`;

const since = (r: WeeklyRow) =>
  r.daysSince === undefined
    ? "no time logged yet"
    : r.daysSince === 0
      ? "last touched today"
      : r.daysSince === 1
        ? "last touched yesterday"
        : `last touched ${r.daysSince} days ago`;

const due = (r: WeeklyRow) => {
  if (!r.deadline) return "no deadline";
  const n = r.deadline.daysLeft;
  const when = n < 0 ? `${-n} days overdue` : n === 0 ? "today" : n === 1 ? "tomorrow" : `in ${n} days`;
  return `${r.deadline.kind} deadline ${day(r.deadline.date)} · ${when}`;
};

/** Done before this week (grey) and done this week (blue), as one bar. */
function ProgressBar({ before, week }: { before: number; week: number }) {
  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-zinc-800" aria-hidden>
      <div style={{ width: `${before * 100}%`, background: DONE }} />
      <div style={{ width: `${week * 100}%`, background: WEEK }} />
    </div>
  );
}

function progressText(r: WeeklyRow) {
  const p = r.progress;
  if (p.kind === "parts")
    return `${p.doneThisWeek > 0 ? `+${p.doneThisWeek} ${p.label}` : `no ${p.label} finished`} · ${p.done}/${p.total} done`;
  return `+${pct(p.thisWeek)} · now ${pct(p.now)}`;
}

function bar(r: WeeklyRow) {
  const p = r.progress;
  if (p.kind === "parts")
    return { before: (p.done - p.doneThisWeek) / p.total, week: p.doneThisWeek / p.total };
  return { before: Math.max(0, p.now - p.thisWeek), week: Math.min(p.thisWeek, p.now) };
}

export function WeeklyReview(props: {
  state: AppState;
  today: ISODate;
  instant: ISODateTime;
  onClose: () => void;
}) {
  const thisWeek = mondayOf(props.today);
  const [weekStart, setWeekStart] = useState(thisWeek);
  const r = weeklyReview(props.state, weekStart, props.today, props.instant);
  const navBtn = "rounded-lg border border-zinc-700 px-2 py-1 text-sm hover:bg-zinc-800 disabled:opacity-40";

  return (
    <section className="flex flex-col gap-4" aria-label="Weekly review">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Weekly review</h2>
        <button onClick={props.onClose} className="rounded-lg bg-zinc-800 px-3 py-2 text-sm hover:bg-zinc-700">
          Back to now
        </button>
      </div>

      <div className="flex items-center gap-2 text-sm">
        <button className={navBtn} onClick={() => setWeekStart(addDays(weekStart, -7))} aria-label="Previous week">
          ‹
        </button>
        <span className="text-zinc-200">
          {day(r.weekStart)} – {day(r.weekEnd)}
          {r.partial && <span className="text-zinc-500"> (so far)</span>}
        </span>
        <button
          className={navBtn}
          onClick={() => setWeekStart(addDays(weekStart, 7))}
          disabled={weekStart >= thisWeek}
          aria-label="Next week"
        >
          ›
        </button>
      </div>

      <div className={`${card} border-l-4`} style={{ borderLeftColor: WEEK }}>
        <h3 className={h2}>Career check-in · 20 min</h3>
        <p className="mt-2 text-sm text-zinc-300">
          Open your career planner and spend 20 minutes on it: are the short-, mid- and long-term goals still the
          right ones, and did this week move any of them? Check CV, application and opening deadlines while
          you&apos;re there.
        </p>
      </div>

      <div className={card}>
        <h3 className={h2}>The week</h3>
        <p className="mt-2 text-sm text-zinc-200">
          {hm(r.totalMinutes)} logged in {r.sessions} {r.sessions === 1 ? "block" : "blocks"}
          {r.busyMinutes > 0 && <> · {hm(r.busyMinutes)} marked busy</>}
        </p>
        {r.unmatchedMinutes > 0 && (
          <p className="mt-1 text-xs text-zinc-500">
            Includes {hm(r.unmatchedMinutes)} on steps that have since been removed, so it isn&apos;t listed
            below.
          </p>
        )}
      </div>

      {r.needsAttention.length > 0 && (
        <div className={`${card} border-l-4`} style={{ borderLeftColor: ATTENTION }}>
          <h3 className={h2}>
            <span style={{ color: ATTENTION }}>▲</span> Deadline close, not touched this week
          </h3>
          <ul className="mt-2 flex flex-col gap-2">
            {r.needsAttention.map((x) => (
              <li key={x.id} className="text-sm">
                <div className="text-zinc-100">
                  {x.title} <span className="text-zinc-500">· {x.track}</span>
                </div>
                <div className="text-xs text-zinc-400">
                  {due(x)} · {since(x)}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={card}>
        <h3 className={h2}>Worked on</h3>
        {r.worked.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">Nothing logged this week.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-3">
            {r.worked.map((x) => (
              <li key={x.id} className="flex flex-col gap-1 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-zinc-100">
                    {x.title} <span className="text-zinc-500">· {x.track}</span>
                  </span>
                  <span className="text-zinc-300 tabular-nums">{hm(x.minutes)}</span>
                </div>
                <ProgressBar {...bar(x)} />
                <div className="text-xs text-zinc-400">{progressText(x)}</div>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-zinc-500">
          <span style={{ color: DONE }}>■</span> done before this week{" "}
          <span style={{ color: WEEK }}>■</span> done this week
        </p>
      </div>

      <div className={card}>
        <h3 className={h2}>Long-term, not touched this week</h3>
        {r.untouched.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">Everything long-term got some time.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-2">
            {r.untouched.map((x) => (
              <li key={x.id} className="text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="text-zinc-100">
                    {x.title} <span className="text-zinc-500">· {x.track}</span>
                  </span>
                  <span className="text-xs text-zinc-300">{since(x)}</span>
                </div>
                <div className="text-xs text-zinc-500">{due(x)}</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {r.tallies.length > 0 && <TalliesWeek rows={r.tallies} weekStart={r.weekStart} />}
    </section>
  );
}

/** Tallies this week (ADR 0016): total, count per day, days over the limit, longest streak. */
function TalliesWeek({ rows, weekStart }: { rows: TallyWeekRow[]; weekStart: ISODate }) {
  const initials = Array.from({ length: 7 }, (_, i) => day(addDays(weekStart, i), { weekday: "narrow" }));
  return (
    <div className={card}>
      <h3 className={h2}>Tallies</h3>
      <ul className="mt-2 flex flex-col gap-3">
        {rows.map((x) => (
          <li key={x.tally.id} className="flex flex-col gap-1 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="min-w-0 break-words text-zinc-100">
                {x.tally.name}
                {x.tally.dailyLimit !== undefined && (
                  <span className="text-zinc-500"> · limit {x.tally.dailyLimit}/day</span>
                )}
              </span>
              <span className="tabular-nums text-zinc-300">{x.total} this week</span>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-xs tabular-nums">
              {x.days.map((d, i) => (
                <div
                  key={d.date}
                  className={`rounded py-0.5 ${d.over ? "bg-zinc-800 font-semibold" : ""}`}
                  style={d.over ? { color: ATTENTION } : undefined}
                  aria-label={`${day(d.date)}: ${d.count === null ? "not tracked" : `${d.count}${d.over ? ", over the limit" : ""}`}`}
                >
                  <div className="text-[10px] text-zinc-500">{initials[i]}</div>
                  <div className={d.count === null ? "text-zinc-600" : d.over ? "" : "text-zinc-300"}>
                    {d.count === null ? "–" : d.count}
                  </div>
                </div>
              ))}
            </div>
            {x.overDays.length > 0 && (
              <div className="text-xs" style={{ color: ATTENTION }}>
                ▲ Over the limit on {x.overDays.map((d) => day(d, { weekday: "short" })).join(", ")}
              </div>
            )}
            {x.longestStreak && (
              <div className="text-xs" style={x.longestStreak.hit ? { color: ATTENTION } : undefined}>
                <span className={x.longestStreak.hit ? "" : "text-zinc-400"}>
                  {x.longestStreak.hit && "▲ "}Longest streak: {x.longestStreak.days}{" "}
                  {x.longestStreak.days === 1 ? "day" : "days in a row"}
                  {x.longestStreak.from < weekStart && <> (from {day(x.longestStreak.from)})</>}
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
