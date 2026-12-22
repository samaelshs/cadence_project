"use client";

import { useState } from "react";
import type { ISODate, ISODateTime } from "@/domain/types";
import {
  academicReport,
  leftText,
  partsText,
  routineReport,
  semesters,
  timeReport,
  waterReport,
  type AcademicFilter,
  type ProgressStatus,
} from "@/data/reports";
import { progressMarkdown, STATUS_WORDS } from "@/data/progress-summary";
import type { AppState } from "@/data/state";
import { busyReport } from "@/data/schedule";
import { tallyReport } from "@/data/tallies";

/*
 * Chart colours (validated for the dark surface with the dataviz palette
 * checker): one series colour, recessive chrome, reserved status colours
 * that always come with an icon and a word.
 */
const SERIES = "#338ced";
const BASELINE = "#474747";
export const STATUS: Record<ProgressStatus, { color: string; icon: string; label: string }> = {
  "on-track": { color: "#0aac23", icon: "✓", label: STATUS_WORDS["on-track"] },
  slipping: { color: "#e8c547", icon: "△", label: STATUS_WORDS.slipping },
  behind: { color: "#f0802a", icon: "▲", label: STATUS_WORDS.behind },
  "at-risk": { color: "#dc3c3d", icon: "⚠", label: STATUS_WORDS["at-risk"] },
  paused: { color: "#9c9c9c", icon: "⏸", label: STATUS_WORDS.paused },
  done: { color: "#9c9c9c", icon: "✓", label: STATUS_WORDS.done },
};

/** Label column of the routine grid; the bar chart above leaves the same space so days line up. */
const GUTTER = "clamp(5.5rem, 28%, 11rem)";

const card = "rounded-xl border border-zinc-800 bg-zinc-900/60 p-4";
const h2 = "text-sm font-semibold uppercase tracking-wider text-zinc-400";
const sel = "rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-sm text-zinc-100";

const dayLabel = (d: ISODate) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${d}T12:00:00Z`));
const initial = (d: ISODate) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "narrow", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const pct = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)}%`);
const hm = (min: number) =>
  min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}` : `${min} min`;

export function Reports(props: {
  state: AppState;
  today: ISODate;
  instant: ISODateTime;
  onClose: () => void;
}) {
  return (
    <section className="flex flex-col gap-4" aria-label="Reports">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Reports</h2>
        <button
          onClick={props.onClose}
          className="rounded-lg bg-zinc-800 px-3 py-2 text-sm hover:bg-zinc-700"
        >
          Back to now
        </button>
      </div>
      <RoutinesReport state={props.state} today={props.today} />
      <ProgressReport state={props.state} today={props.today} />
      <div className="grid gap-4 lg:grid-cols-2">
        <TimeReport state={props.state} today={props.today} />
        <WaterReport state={props.state} instant={props.instant} />
      </div>
      <TalliesReport state={props.state} instant={props.instant} />
      <BusyReport state={props.state} today={props.today} instant={props.instant} />
    </section>
  );
}

// ---------------------------------------------------------------- bar strip

interface Bar {
  key: string;
  /** Short axis label under the bar. */
  label: string;
  /** null: no data (not tracked yet). */
  value: number | null;
  /** In progress (today): drawn as an outline. */
  partial?: boolean;
  /** Readout text when hovered, focused or tapped. */
  tip: string;
}

/**
 * Column chart: one series, thin bars rounded at the top and anchored to
 * the baseline, 2px gaps, optional dashed reference line (a target).
 * Hover, focus or tap a column to read it.
 */
function BarStrip(props: {
  /** Left space, matching the label column of a grid drawn underneath. */
  gutter?: string;
  bars: Bar[];
  max: number;
  reference?: { value: number; label: string };
  summary: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  const H = 96;
  const shown = props.bars.find((b) => b.key === active);
  const y = (v: number) => H - Math.min(1, v / props.max) * H;

  return (
    <figure className="flex flex-col gap-1">
      <p className="h-5 text-xs text-zinc-300" aria-live="polite">
        {shown ? shown.tip : <span className="text-zinc-500">Tap or hover a day for details</span>}
      </p>
      <div className="relative" role="img" aria-label={props.summary}>
        {props.reference && (
          <div
            className="pointer-events-none absolute right-0 z-10 border-t border-dashed border-zinc-300"
            style={{ top: y(props.reference.value), left: props.gutter ?? 0 }}
          >
            <span className="absolute -top-4 right-0 text-[10px] text-zinc-400">{props.reference.label}</span>
          </div>
        )}
        <div
          className="flex items-end gap-[2px] border-b"
          style={{ height: H, borderColor: BASELINE, marginLeft: props.gutter }}
        >
          {props.bars.map((b) => {
            const h = b.value === null ? 0 : Math.max(b.value > 0 ? 3 : 0, H - y(b.value));
            return (
              <button
                key={b.key}
                type="button"
                aria-label={b.tip}
                onMouseEnter={() => setActive(b.key)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(b.key)}
                onBlur={() => setActive(null)}
                onClick={() => setActive(active === b.key ? null : b.key)}
                className="group flex h-full flex-1 items-end justify-center focus:outline-none"
              >
                {b.value === null ? (
                  <span className="mb-1 h-px w-2 bg-zinc-700" />
                ) : (
                  <span
                    className={`block w-full max-w-6 rounded-t-[4px] ${
                      active === b.key ? "ring-2 ring-zinc-300" : ""
                    } group-focus-visible:ring-2 group-focus-visible:ring-zinc-300`}
                    style={
                      b.partial
                        ? { height: Math.max(h, 2), border: `2px solid ${SERIES}`, borderBottom: 0 }
                        : { height: h, background: SERIES }
                    }
                  />
                )}
              </button>
            );
          })}
        </div>
        <div
          className="mt-1 flex gap-[2px] text-center text-[10px] text-zinc-500"
          style={{ marginLeft: props.gutter }}
          aria-hidden
        >
          {props.bars.map((b) => (
            <span key={b.key} className="flex-1">
              {b.label}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}

function DataTable(props: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="text-xs text-zinc-400">
      <summary className="cursor-pointer select-none hover:text-zinc-200">Show as table</summary>
      <table className="mt-2 w-full text-left">
        <thead>
          <tr>
            {props.head.map((h) => (
              <th key={h} className="pb-1 font-medium text-zinc-500">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular-nums text-zinc-300">
          {props.rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className="py-0.5">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

// ---------------------------------------------------------------- routines

function RoutinesReport({ state, today }: { state: AppState; today: ISODate }) {
  const r = routineReport(state, today);
  const alerts = r.rows.filter((x) => x.alert);
  const delta =
    r.last7Pct !== null && r.prev7Pct !== null ? Math.round((r.last7Pct - r.prev7Pct) * 100) : null;

  return (
    <section className={`${card} flex flex-col gap-3`} aria-label="Routines report">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className={h2}>Routines · last 14 days</h3>
        <span className="text-xs text-zinc-500">tracking since {dayLabel(r.trackingSince)}</span>
      </div>
      <p className="text-sm text-zinc-300">
        <span className="text-2xl font-semibold text-zinc-100">{pct(r.last7Pct)}</span> of routines done over
        the last 7 full days
        {delta !== null && (
          <span className="text-zinc-400">
            {" "}
            ({delta >= 0 ? "+" : ""}
            {delta} points vs the week before)
          </span>
        )}
      </p>

      {alerts.length > 0 && (
        <ul className="flex flex-col gap-1" aria-label="Skip alerts">
          {alerts.map((a) => (
            <li key={a.id} className="flex items-center gap-2 text-sm">
              <span style={{ color: STATUS.behind.color }} aria-hidden>
                ▲
              </span>
              <span>
                <b>{a.title}</b>: {a.alert}
              </span>
            </li>
          ))}
        </ul>
      )}

      <BarStrip
        bars={r.daily.map((d) => ({
          key: d.date,
          label: initial(d.date),
          value: d.pct,
          partial: d.partial,
          tip:
            d.pct === null
              ? `${dayLabel(d.date)}: not tracked`
              : `${dayLabel(d.date)}${d.partial ? " (today, so far)" : ""}: ${d.done} of ${d.expected} (${pct(d.pct)})`,
        }))}
        max={1}
        gutter={GUTTER}
        summary={`Daily share of routines done, last 14 days. Last 7 days average ${pct(r.last7Pct)}.`}
      />

      <div role="table" aria-label="Routines by day" className="flex flex-col gap-[2px] text-xs">
        {r.rows.map((row) => (
          <div
            key={row.id}
            role="row"
            className="grid items-center gap-[2px]"
            style={{ gridTemplateColumns: `${GUTTER} repeat(${row.cells.length}, minmax(0, 1fr))` }}
          >
            <span role="rowheader" className="truncate pr-2 text-zinc-300" title={row.title}>
              {row.title}
            </span>
            {row.cells.map((c) => (
              <span
                key={c.date}
                role="cell"
                title={`${row.title}, ${dayLabel(c.date)}: ${c.state === "none" ? "not scheduled / not tracked" : c.state === "skipped" ? "optional, not done" : c.state}`}
                aria-label={`${dayLabel(c.date)}: ${c.state === "none" ? "not scheduled" : c.state === "skipped" ? "optional, not done" : c.state}`}
                className="mx-auto flex aspect-square w-full max-w-4 items-center justify-center rounded-[3px] text-[10px] leading-none"
                style={
                  c.state === "done"
                    ? { background: SERIES }
                    : c.state === "missed"
                      ? { border: "1px solid #71717a", color: "#a1a1aa" }
                      : c.state === "open"
                        ? { border: "1px dashed #71717a" }
                        : {}
                }
              >
                {c.state === "missed" ? (
                  "×"
                ) : c.state === "none" || c.state === "skipped" ? (
                  <span className="h-1 w-1 rounded-full bg-zinc-700" />
                ) : (
                  ""
                )}
              </span>
            ))}
          </div>
        ))}
      </div>
      <p className="flex flex-wrap gap-3 text-[11px] text-zinc-500">
        <span className="flex items-center gap-1">
          <span className="inline-block h-3 w-3 rounded-[3px]" style={{ background: SERIES }} /> done
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-flex h-3 w-3 items-center justify-center rounded-[3px] border border-zinc-500 text-[9px]">
            ×
          </span>{" "}
          missed
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-3 w-3 rounded-[3px] border border-dashed border-zinc-500" /> today,
          open
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-1 w-1 rounded-full bg-zinc-700" /> not scheduled, or
          optional
        </span>
      </p>
      <DataTable
        head={["Routine", "Last 7 days", "Missed in a row"]}
        rows={r.rows.map((x) => [x.title, `${x.last7.done}/${x.last7.expected}`, x.missStreak])}
      />
    </section>
  );
}

// ---------------------------------------------------------------- academic progress

function ProgressReport({ state, today }: { state: AppState; today: ISODate }) {
  const [f, setF] = useState<AcademicFilter>({ semester: "all", withinDays: null, showClosed: false });
  const rows = academicReport(state, today, f);
  const sems = semesters(state);

  return (
    <section className={`${card} flex flex-col gap-3`} aria-label="Progress report">
      <CopySummary text={progressMarkdown(state, today, f)} />
      <div className="flex flex-wrap items-center gap-3 text-sm text-zinc-400">
        <label className="flex items-center gap-2">
          Semester
          <select
            className={sel}
            value={f.semester}
            onChange={(e) => setF({ ...f, semester: e.target.value })}
          >
            <option value="all">all</option>
            {sems.map((s) => (
              <option key={s}>{s}</option>
            ))}
            <option value="none">no semester</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          Deadline
          <select
            className={sel}
            value={f.withinDays ?? ""}
            onChange={(e) => setF({ ...f, withinDays: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">any time</option>
            {[7, 14, 30, 60].map((d) => (
              <option key={d} value={d}>
                within {d} days
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={f.showClosed}
            onChange={(e) => setF({ ...f, showClosed: e.target.checked })}
          />
          show done &amp; dropped
        </label>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-zinc-500">Nothing matches.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => {
            const st = STATUS[r.status];
            return (
              <li key={r.id} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">
                    {r.title} <span className="text-xs font-normal text-zinc-500">{r.track}</span>
                  </span>
                  <span className="flex items-center gap-1 text-xs text-zinc-200">
                    <span style={{ color: st.color }} aria-hidden>
                      {st.icon}
                    </span>
                    {st.label}
                  </span>
                </div>
                <div
                  className="relative h-2 rounded-full bg-zinc-800"
                  role="img"
                  aria-label={`${Math.round(r.fraction * 100)}% done${r.expectedFraction === undefined ? "" : `; pace line at ${Math.round(r.expectedFraction * 100)}%`}`}
                >
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${r.fraction * 100}%`, background: SERIES }}
                  />
                  {r.status !== "done" && !!r.expectedFraction && (
                    <div
                      className="absolute -top-1 h-4 w-0.5 rounded bg-zinc-100"
                      style={{ left: `calc(${r.expectedFraction * 100}% - 1px)` }}
                      title="Where the pace line says you should be"
                    />
                  )}
                </div>
                <p className="text-xs tabular-nums text-zinc-400">
                  {r.parts ? (
                    <>
                      <span className="text-zinc-200">
                        {partsText(r.parts)}
                        {r.leftHours > 0 && ` · ${leftText(r.leftHours)}`}
                      </span>{" "}
                      <span className="text-zinc-500">{Math.round(r.loggedHours * 10) / 10} h logged</span>
                    </>
                  ) : (
                    `${r.doneHours}/${r.estimateHours} h`
                  )}
                  {r.deadline &&
                    ` · ${r.deadline.kind} ${r.deadline.date}${r.deadline.label ? ` (${r.deadline.label})` : ""}, ${
                      r.deadline.daysLeft >= 0
                        ? `${r.deadline.daysLeft} d left`
                        : `${-r.deadline.daysLeft} d ago`
                    }`}
                  {r.behindHours > 0 && r.status !== "done" && ` · ${r.behindHours} h behind pace`}
                  {r.slackHours !== undefined && r.status !== "done" && ` · ${r.slackHours} h spare`}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      <p className="flex items-center gap-2 text-[11px] text-zinc-500">
        <span className="inline-block h-3 w-0.5 rounded bg-zinc-100" /> pace line: where you&apos;d be with
        work spread evenly over your capacity up to the deadline. Work split into parts has none: its bar
        counts finished parts, while hours behind and hours left are about time
      </p>
    </section>
  );
}

/** For a box that appears: select its text once. */
const selectAll = (el: HTMLTextAreaElement | null) => {
  el?.focus();
  el?.select();
};

/** The Progress heading with "Copy summary" beside it; a box to copy from by hand if the clipboard is blocked. */
function CopySummary({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const [byHand, setByHand] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setByHand(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setByHand(true);
    }
  };
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className={h2}>Progress</h3>
        <button
          type="button"
          onClick={copy}
          disabled={!text}
          title="Copies what's shown below as text. Health tracks are left out."
          aria-live="polite"
          className="-my-2 py-2 text-xs text-zinc-400 underline hover:text-zinc-200 disabled:no-underline disabled:opacity-50"
        >
          {copied ? "Copied" : "Copy summary"}
        </button>
      </div>
      {byHand && text && (
        <div className="flex flex-col gap-1 text-xs text-zinc-400">
          <div className="flex justify-between gap-3">
            <span>Couldn&apos;t copy. Select the text and copy it:</span>
            <button type="button" onClick={() => setByHand(false)} className="underline hover:text-zinc-200">
              close
            </button>
          </div>
          <textarea
            readOnly
            ref={selectAll}
            rows={8}
            value={text}
            aria-label="Progress summary"
            className="w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-100"
          />
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- time per track

function TimeReport({ state, today }: { state: AppState; today: ISODate }) {
  const r = timeReport(state, today);
  const max = Math.max(60, ...r.tracks.flatMap((t) => [t.weekMinutes, t.avgWeekMinutes ?? 0]));
  return (
    <section className={`${card} flex flex-col gap-3`} aria-label="Time report">
      <div className="flex items-baseline justify-between">
        <h3 className={h2}>Focus time · last 7 days</h3>
        <span className="text-sm text-zinc-300">{hm(r.totalWeekMinutes)}</span>
      </div>
      <ul className="flex flex-col gap-2">
        {r.tracks.map((t) => (
          <li key={t.trackId} className="grid grid-cols-[7rem_1fr_auto] items-center gap-2 text-xs">
            <span className="truncate text-zinc-300">{t.name}</span>
            <span
              className="relative h-3"
              role="img"
              aria-label={`${t.name}: ${hm(t.weekMinutes)} this week`}
            >
              <span
                className="absolute inset-y-0 left-0 rounded-r-[4px]"
                style={{
                  width: `${(t.weekMinutes / max) * 100}%`,
                  background: SERIES,
                  minWidth: t.weekMinutes ? 3 : 0,
                }}
              />
              {t.avgWeekMinutes !== null && (
                <span
                  className="absolute -inset-y-0.5 w-0.5 rounded bg-zinc-400"
                  style={{ left: `calc(${(t.avgWeekMinutes / max) * 100}% - 1px)` }}
                  title={`Usual week: ${hm(t.avgWeekMinutes)}`}
                />
              )}
            </span>
            <span className="tabular-nums text-zinc-400">
              {t.weekMinutes ? hm(t.weekMinutes) : "–"}
              {t.avgWeekMinutes !== null && <span className="text-zinc-600"> / {hm(t.avgWeekMinutes)}</span>}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-zinc-500">
        Bar: this week. <span className="inline-block h-2.5 w-0.5 rounded bg-zinc-400 align-middle" /> and
        second number: your usual week (up to 4 weeks back), once there&apos;s a week of history.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------- water

function WaterReport({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const r = waterReport(state, instant);
  const max = Math.max(r.targetMl * 1.25, ...r.daily.map((d) => d.ml ?? 0));
  const L = (ml: number) => `${Number((ml / 1000).toFixed(2))} L`;
  return (
    <section className={`${card} flex flex-col gap-3`} aria-label="Water report">
      <h3 className={h2}>Water · last 14 days</h3>
      <p className="text-sm text-zinc-300">
        {r.avg7Ml === null ? (
          "No full days logged yet."
        ) : (
          <>
            <span className="text-2xl font-semibold text-zinc-100">{L(r.avg7Ml)}</span> a day on average ·{" "}
            {r.daysOnTarget} of {r.completeDays} days on target
          </>
        )}
      </p>
      <BarStrip
        bars={r.daily.map((d) => ({
          key: d.date,
          label: initial(d.date),
          value: d.ml,
          partial: d.partial,
          tip:
            d.ml === null
              ? `${dayLabel(d.date)}: not tracked`
              : `${dayLabel(d.date)}${d.partial ? " (so far)" : ""}: ${L(d.ml)}`,
        }))}
        max={max}
        reference={{ value: r.targetMl, label: `target ${L(r.targetMl)}` }}
        summary={`Water per day, last 14 days, against a ${L(r.targetMl)} target.`}
      />
      <p className="text-xs text-zinc-400">
        Nudges answered in the last 7 days: {r.nudges.drank} drank, {r.nudges.skipped} skipped.
      </p>
      <DataTable
        head={["Day", "Water"]}
        rows={r.daily.filter((d) => d.ml !== null).map((d) => [dayLabel(d.date), L(d.ml ?? 0)])}
      />
    </section>
  );
}

// ---------------------------------------------------------------- tallies

/** One strip per tally (ADR 0016), the daily limit as the reference line. */
function TalliesReport({ state, instant }: { state: AppState; instant: ISODateTime }) {
  const rows = tallyReport(state, instant);
  if (rows.length === 0) return null;
  return (
    <section className={`${card} flex flex-col gap-4`} aria-label="Tallies report">
      <h3 className={h2}>Tallies · last 14 days</h3>
      {rows.map((r) => {
        const limit = r.tally.dailyLimit;
        const max = Math.max(3, (limit ?? 0) + 1, ...r.daily.map((d) => d.count ?? 0));
        return (
          <div key={r.tally.id} className="flex flex-col gap-1">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
              <span className="min-w-0 break-words text-zinc-100">{r.tally.name}</span>
              <span className="text-xs text-zinc-400">
                {r.total} in 14 days
                {limit !== undefined && <> · {r.overDays} {r.overDays === 1 ? "day" : "days"} over the limit</>}
              </span>
            </p>
            <BarStrip
              bars={r.daily.map((d) => ({
                key: d.date,
                label: initial(d.date),
                value: d.count,
                partial: d.partial,
                tip:
                  d.count === null
                    ? `${dayLabel(d.date)}: not tracked`
                    : `${dayLabel(d.date)}${d.partial ? " (so far)" : ""}: ${d.count}${d.over ? ", over the limit" : ""}`,
              }))}
              max={max}
              reference={limit !== undefined ? { value: limit, label: `limit ${limit}` } : undefined}
              summary={`${r.tally.name} per day, last 14 days${limit !== undefined ? `, against a limit of ${limit}` : ""}.`}
            />
          </div>
        );
      })}
    </section>
  );
}

// ---------------------------------------------------------------- busy time

function BusyReport({ state, today, instant }: { state: AppState; today: ISODate; instant: ISODateTime }) {
  const r = busyReport(state, today, instant);
  const max = Math.max(60, ...r.daily.map((d) => d.minutes));
  return (
    <section className={`${card} flex flex-col gap-3`} aria-label="Busy time report">
      <div className="flex items-baseline justify-between">
        <h3 className={h2}>Marked busy · last 14 days</h3>
        <span className="text-sm text-zinc-300">{hm(r.weekMinutes)} in the last 7 days</span>
      </div>
      <BarStrip
        bars={r.daily.map((d) => ({
          key: d.date,
          label: initial(d.date),
          value: d.minutes,
          partial: d.partial,
          tip: `${dayLabel(d.date)}${d.partial ? " (so far)" : ""}: ${d.minutes ? hm(d.minutes) : "nothing"} busy`,
        }))}
        max={max}
        summary="Minutes marked busy per day, last 14 days."
      />
      {r.reasons.length > 0 && (
        <p className="text-xs text-zinc-400">
          This week: {r.reasons.map((x) => `${x.label} ${hm(x.minutes)}`).join(" · ")}
        </p>
      )}
      <p className="text-[11px] text-zinc-500">
        Time you set with &quot;I&apos;m busy&quot;: no task suggestions then, and it comes off that day&apos;s
        capacity.
      </p>
      <DataTable
        head={["Day", "Busy"]}
        rows={r.daily.filter((d) => d.minutes > 0).map((d) => [dayLabel(d.date), hm(d.minutes)])}
      />
    </section>
  );
}
