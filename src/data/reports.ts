import type { DeadlineKind, ISODate, ISODateTime } from "@/domain/types";
import { computePace, paceLevel } from "@/engine/pacing";
import { allRoutines, appliesOn, checklistFor } from "./checklist";
import { hoursLeft, projectObligations, trackComplete, weightedCompletion } from "@/engine/progress";
import { computeSlack, drivingDeadline } from "@/engine/slack";
import { addDays, daysBetween, toLocal } from "@/engine/time";
import { effectiveCapacity } from "./calendar";
import { hydrationOf, waterDay } from "./hydration";
import type { AppState } from "./state";

/**
 * Reports (ADR 0008). Pure: state + today in, numbers out. Days before
 * tracking started (the first logged activity) are never counted as missed.
 */

const range = (from: ISODate, to: ISODate) => {
  const out: ISODate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};

/** The first day anything was logged: routines, sessions or water. */
export function trackingStart(state: AppState, today: ISODate): ISODate {
  const tz = state.settings.timeZone;
  const h = hydrationOf(state);
  const dates = [
    ...Object.keys(state.routineLog).filter((d) => state.routineLog[d].length > 0),
    ...state.sessions.map((s) => toLocal(new Date(s.startedAt), tz).date),
    ...(state.waterLog ?? []).map((w) => waterDay(w.at, tz, h.dayStartsAt).day),
  ];
  return dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : today;
}

// ---------------------------------------------------------------- routines

export interface RoutineDay {
  date: ISODate;
  /** null: before tracking started or nothing expected. */
  pct: number | null;
  done: number;
  /** Required items, plus optional ones that were done. */
  expected: number;
  /** Today: still in progress. */
  partial: boolean;
}

export interface RoutineRow {
  id: string;
  title: string;
  /** Per day: done, missed, optional and not done (neutral), or not expected / not tracked yet. */
  cells: { date: ISODate; state: "done" | "missed" | "open" | "skipped" | "none" }[];
  last7: { done: number; expected: number };
  /** Expected days in a row, up to yesterday, without it. */
  missStreak: number;
  alert?: string;
}

const expectedOn = (state: AppState, date: ISODate) => checklistFor(state, date);

export function routineReport(state: AppState, today: ISODate, days = 14) {
  const start = trackingStart(state, today);
  const dates = range(addDays(today, -(days - 1)), today);
  const tracked = (d: ISODate) => d >= start;
  const ticked = (id: string, d: ISODate) => (state.routineLog[d] ?? []).includes(id);

  const daily: RoutineDay[] = dates.map((date) => {
    // An optional item counts only when done, so it never lowers the share.
    const expected = tracked(date)
      ? expectedOn(state, date).filter((r) => !r.optional || ticked(r.id, date))
      : [];
    const done = expected.filter((r) => ticked(r.id, date)).length;
    return {
      date,
      pct: expected.length ? done / expected.length : null,
      done,
      expected: expected.length,
      partial: date === today,
    };
  });

  // One-day items count in the daily totals but get no row of their own.
  const rows: RoutineRow[] = allRoutines(state)
    .filter((r) => !r.date)
    .sort((a, b) => a.order - b.order)
    .map((r) => {
      const isDone = (d: ISODate) => ticked(r.id, d);
      const applies = (d: ISODate) => tracked(d) && appliesOn(r, d);
      const isExpected = (d: ISODate) => applies(d) && (!r.optional || isDone(d));
      const cells = dates.map((date) => ({
        date,
        state: !applies(date)
          ? ("none" as const)
          : isDone(date)
            ? ("done" as const)
            : date === today
              ? ("open" as const)
              : r.optional
                ? ("skipped" as const)
                : ("missed" as const),
      }));
      const week = range(addDays(today, -7), addDays(today, -1)).filter(isExpected);
      const last7 = { done: week.filter(isDone).length, expected: week.length };
      // Expected days without it, walking back from yesterday (days it isn't
      // scheduled are skipped, not counted).
      let missStreak = 0;
      for (let d = addDays(today, -1); d >= start; d = addDays(d, -1)) {
        if (!isExpected(d)) continue;
        if (isDone(d)) break;
        missStreak++;
      }
      const missed = last7.expected - last7.done;
      const alert =
        missStreak >= 2
          ? `missed ${missStreak} days in a row`
          : last7.expected >= 3 && missed >= 3
            ? `missed ${missed} of the last ${last7.expected} days`
            : undefined;
      return { id: r.id, title: r.title, cells, last7, missStreak, alert };
    });

  const complete = daily.filter((d) => !d.partial && d.pct !== null);
  const avg = (xs: RoutineDay[]) => (xs.length ? xs.reduce((s, d) => s + (d.pct ?? 0), 0) / xs.length : null);
  return {
    daily,
    rows,
    /** Average of completed tracked days, this week (last 7) and the 7 before. */
    last7Pct: avg(complete.slice(-7)),
    prev7Pct: avg(complete.slice(-14, -7)),
    trackingSince: start,
  };
}

// ---------------------------------------------------------------- time per track

export function timeReport(state: AppState, today: ISODate) {
  const tz = state.settings.timeZone;
  const start = trackingStart(state, today);
  const weekFrom = addDays(today, -6);
  const prevFrom = addDays(today, -34);
  const prevTo = addDays(today, -7);
  // Tracked days in the 4 weeks before this one (fewer if tracking is newer).
  const prevDays = start > prevTo ? 0 : daysBetween(start > prevFrom ? start : prevFrom, prevTo) + 1;

  const per = new Map<string, { week: number; prev: number; sessions: number }>();
  for (const s of state.sessions) {
    const d = toLocal(new Date(s.startedAt), tz).date;
    const p = per.get(s.trackId) ?? { week: 0, prev: 0, sessions: 0 };
    if (d >= weekFrom && d <= today) {
      p.week += s.minutes;
      p.sessions++;
    } else if (d >= prevFrom && d <= prevTo) p.prev += s.minutes;
    per.set(s.trackId, p);
  }

  const tracks = [...state.tracks]
    .filter((t) => !t.archived)
    .sort((a, b) => a.position - b.position)
    .map((t) => {
      const p = per.get(t.id) ?? { week: 0, prev: 0, sessions: 0 };
      return {
        trackId: t.id,
        name: t.name,
        weekMinutes: p.week,
        sessions: p.sessions,
        /** Minutes per week over up to 4 earlier weeks; null with less than a week of history. */
        avgWeekMinutes: prevDays >= 7 ? Math.round((p.prev / prevDays) * 7) : null,
      };
    });
  return { tracks, totalWeekMinutes: tracks.reduce((s, t) => s + t.weekMinutes, 0) };
}

// ---------------------------------------------------------------- water

export function waterReport(state: AppState, instant: ISODateTime, days = 14) {
  const h = hydrationOf(state);
  const tz = state.settings.timeZone;
  const now = waterDay(instant, tz, h.dayStartsAt).day;
  const start = trackingStart(state, now);
  const totals = new Map<ISODate, number>();
  let drank = 0;
  let skipped = 0;
  const weekFrom = addDays(now, -6);
  for (const e of state.waterLog ?? []) {
    const d = waterDay(e.at, tz, h.dayStartsAt).day;
    totals.set(d, (totals.get(d) ?? 0) + e.ml);
    if (e.reminderKey && d >= weekFrom) {
      if (e.ml > 0) drank++;
      else skipped++;
    }
  }
  const daily = range(addDays(now, -(days - 1)), now).map((date) => ({
    date,
    ml: date >= start ? (totals.get(date) ?? 0) : null,
    partial: date === now,
  }));
  const complete = daily.filter((d) => !d.partial && d.ml !== null).slice(-7);
  return {
    daily,
    targetMl: h.targetMl,
    avg7Ml: complete.length
      ? Math.round(complete.reduce((s, d) => s + (d.ml ?? 0), 0) / complete.length)
      : null,
    daysOnTarget: complete.filter((d) => (d.ml ?? 0) >= h.targetMl).length,
    completeDays: complete.length,
    nudges: { drank, skipped },
  };
}

// ---------------------------------------------------------------- academic

/** at-risk (red), behind (orange) and slipping (yellow) follow `paceLevel` in engine/pacing.ts. */
export type ProgressStatus = "done" | "at-risk" | "behind" | "slipping" | "on-track" | "paused";

export interface AcademicFilter {
  /** "all", a semester such as "2026-fall", or "none" for tracks without one. */
  semester: string;
  /** Only driving deadlines within this many days; null = any. */
  withinDays: number | null;
  /** Include done and dropped obligations. */
  showClosed: boolean;
}

export interface ProgressRow {
  id: string;
  title: string;
  track: string;
  semester?: string;
  /** Finished and total parts; only for work with 2 or more steps. */
  parts?: { done: number; total: number };
  /** Share finished, 0..1: by parts if it has them, else by hours. */
  fraction: number;
  /** In hours; projected from the steps if it has parts (engine/progress.ts). */
  doneHours: number;
  estimateHours: number;
  /** Projected hours still to do; 0 once it's done or dropped. */
  leftHours: number;
  /** Hours actually logged. */
  loggedHours: number;
  /**
   * Where the pace line says `fraction` should be by now, 0..1. Not for work
   * with parts: the pace line is about time, so the two can't be compared.
   */
  expectedFraction?: number;
  behindHours: number;
  deadline?: { kind: DeadlineKind; date: ISODate; label?: string; daysLeft: number };
  slackHours?: number;
  status: ProgressStatus;
}

export function semesters(state: AppState): string[] {
  return [...new Set(state.tracks.map((t) => t.semester).filter((s): s is string => !!s))].sort();
}

export function academicReport(state: AppState, today: ISODate, f: AcademicFilter): ProgressRow[] {
  const capacity = effectiveCapacity(state);
  const obligations = projectObligations(state.obligations, state.steps, state.sessions);
  const slack = computeSlack(obligations, capacity, today);
  const tracks = new Map(state.tracks.map((t) => [t.id, t]));

  return obligations
    .filter((o) => f.showClosed || o.status === "active" || o.status === "paused")
    .filter((o) => {
      const sem = tracks.get(o.trackId)?.semester;
      return f.semester === "all" || (f.semester === "none" ? !sem : sem === f.semester);
    })
    .map((o): ProgressRow => {
      const t = tracks.get(o.trackId);
      const d = drivingDeadline(o);
      const pace = computePace(o, capacity, today);
      const s = slack.get(o.id);
      const fraction = o.completion;
      const behind = Math.max(0, pace?.behindHours ?? 0);
      const level = paceLevel(o, capacity, today).level;
      const status: ProgressStatus =
        o.status === "paused"
          ? "paused"
          : o.status === "done" || o.status === "dropped" || fraction >= 1 || level === "done"
            ? "done"
            : level === "late"
              ? "at-risk"
              : level === "behind"
                ? "behind"
                : level === "slipping"
                  ? "slipping"
                  : "on-track";
      return {
        id: o.id,
        title: o.title,
        track: t?.name ?? o.trackId,
        semester: t?.semester,
        parts: o.parts,
        fraction,
        doneHours: o.doneHours,
        estimateHours: o.estimateHours,
        leftHours: hoursLeft(o),
        loggedHours: o.loggedHours,
        expectedFraction: o.parts
          ? undefined
          : pace && o.estimateHours > 0
            ? Math.min(1, pace.expectedDoneHours / o.estimateHours)
            : 0,
        behindHours: status === "done" ? 0 : Math.round(behind * 10) / 10,
        deadline: d && { ...d, daysLeft: daysBetween(today, d.date) },
        slackHours: s ? Math.round(s.slackHours * 10) / 10 : undefined,
        status,
      };
    })
    .filter((r) => f.withinDays === null || (r.deadline && r.deadline.daysLeft <= f.withinDays))
    .sort((a, b) => (a.deadline?.date ?? "9999").localeCompare(b.deadline?.date ?? "9999"));
}

/** "4/10 parts · 40%" */
export const partsText = (p: { done: number; total: number }) =>
  `${p.done}/${p.total} parts · ${Math.round((p.done / p.total) * 100)}%`;
/** "~8.4 h left"; something left never reads as 0. */
export const leftText = (hours: number) =>
  `~${hours > 0 ? Math.max(0.1, Math.round(hours * 10) / 10) : 0} h left`;

export interface TrackPart extends ProgressRow {
  steps: {
    id: string;
    title: string;
    minutes: number;
    status: "todo" | "doing" | "done";
    blocked: boolean;
  }[];
}

/**
 * One track broken into its parts (obligations), each with the same status
 * the Reports view uses, and its steps. `fraction` and `complete` are the
 * tile's too (data/track-tiles.ts).
 */
export function trackBreakdown(state: AppState, today: ISODate, trackId: string) {
  const own = projectObligations(state.obligations, state.steps, state.sessions).filter(
    (o) => o.trackId === trackId,
  );
  const ids = new Set(own.map((o) => o.id));
  const done = new Set(state.steps.filter((s) => s.status === "done").map((s) => s.id));
  const parts: TrackPart[] = academicReport(state, today, {
    semester: "all",
    withinDays: null,
    showClosed: true,
  })
    .filter((r) => ids.has(r.id))
    .map((r) => ({
      ...r,
      steps: state.steps
        .filter((s) => s.obligationId === r.id)
        .map((s) => ({
          id: s.id,
          title: s.title,
          minutes: s.minutes,
          status: s.status,
          blocked: s.status !== "done" && s.blockedBy.some((b) => !done.has(b)),
        })),
    }));
  return {
    parts,
    fraction: weightedCompletion(own),
    complete: trackComplete(own),
    leftHours: parts.reduce((s, p) => s + p.leftHours, 0),
    loggedHours: parts.reduce((s, p) => s + p.loggedHours, 0),
  };
}
