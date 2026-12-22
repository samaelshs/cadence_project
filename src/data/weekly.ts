import type { ISODate, ISODateTime, Obligation } from "@/domain/types";
import { projectObligations } from "@/engine/progress";
import { drivingDeadline } from "@/engine/slack";
import { addDays, daysBetween, toLocal, weekday } from "@/engine/time";
import { busyReport } from "./schedule";
import { tallyWeek, type TallyWeekRow } from "./tallies";
import type { AppState } from "./state";

/**
 * The weekly review (ADR 0015): one report per calendar week, Monday to
 * Sunday, announced on Sunday afternoon. It only reads the state; it never
 * changes what Cadence suggests.
 */

/** Deadlines further out than this (or none) make an obligation long-term. */
export const LONG_TERM_DAYS = 21;
/** The review is announced on Sunday from this time. */
export const WEEKLY_REVIEW_AT = "16:00";

export const mondayOf = (d: ISODate): ISODate => addDays(d, -((weekday(d) + 6) % 7));

export interface WeeklyRow {
  id: string;
  title: string;
  track: string;
  /** Minutes logged on it this week. */
  minutes: number;
  /**
   * Steps (or parts, for a study guide) done this week, with the total
   * done now; or, with no steps, the share of its estimate logged this week.
   */
  progress:
    | { kind: "parts"; label: "parts" | "steps"; doneThisWeek: number; done: number; total: number }
    | { kind: "percent"; thisWeek: number; now: number };
  /** Last day any time was logged on it, up to the end of the week. */
  lastTouched?: ISODate;
  /** Days from lastTouched to the end of the week (or today, if earlier); undefined: never. */
  daysSince?: number;
  deadline?: { date: ISODate; kind: string; daysLeft: number };
  longTerm: boolean;
}

export interface WeeklyReview {
  weekStart: ISODate;
  weekEnd: ISODate;
  /** The week isn't over yet. */
  partial: boolean;
  totalMinutes: number;
  /** Part of totalMinutes on blocks whose step no longer exists (not in any row). */
  unmatchedMinutes: number;
  sessions: number;
  busyMinutes: number;
  /** Everything with time logged or a step done this week, most time first. */
  worked: WeeklyRow[];
  /** Deadline within LONG_TERM_DAYS (or past) and nothing logged this week. */
  needsAttention: WeeklyRow[];
  /** Long-term and nothing logged this week, longest untouched first. */
  untouched: WeeklyRow[];
  /** Tallies this week (ADR 0016); empty when there are none or nothing was logged. */
  tallies: TallyWeekRow[];
}

const isLongTerm = (o: Obligation, daysLeft: number | undefined) =>
  // Study guides (worked through part by part) count as long-term for now.
  !!o.partsInOrder || daysLeft === undefined || daysLeft > LONG_TERM_DAYS;

export function weeklyReview(
  state: AppState,
  weekStart: ISODate,
  today: ISODate,
  instant: ISODateTime,
): WeeklyReview {
  const tz = state.settings.timeZone;
  const weekEnd = addDays(weekStart, 6);
  const upTo = today < weekEnd ? today : weekEnd;
  const inWeek = (d: ISODate) => d >= weekStart && d <= weekEnd;
  const obligationOfStep = new Map(state.steps.map((s) => [s.id, s.obligationId]));

  const minutes = new Map<string, number>();
  const last = new Map<string, ISODate>();
  const finishedInWeek = new Set<string>();
  let sessions = 0;
  let unmatched = 0;
  for (const s of state.sessions) {
    const ob = s.obligationId ?? obligationOfStep.get(s.stepId);
    const d = toLocal(new Date(s.startedAt), tz).date;
    if (d > weekEnd) continue;
    if (!ob) {
      // The step was removed and the block predates obligationId: still time worked this week.
      if (inWeek(d)) {
        unmatched += s.minutes;
        sessions++;
      }
      continue;
    }
    if ((last.get(ob) ?? "") < d) last.set(ob, d);
    if (!inWeek(d)) continue;
    minutes.set(ob, (minutes.get(ob) ?? 0) + s.minutes);
    if (s.finished) finishedInWeek.add(s.stepId);
    sessions++;
  }

  const tracks = new Map(state.tracks.map((t) => [t.id, t.name]));
  const obligations = projectObligations(state.obligations, state.steps, state.sessions);
  const active = new Set(obligations.filter((o) => o.status === "active").map((o) => o.id));
  const rows = obligations.map((o): WeeklyRow => {
    const steps = state.steps.filter((s) => s.obligationId === o.id);
    const done = steps.filter((s) => s.status === "done");
    // A part without the day it was done counts as finished before the week. For
    // work with a single step, a finished session that week counts instead.
    const doneThisWeek = done.filter((s) =>
      s.doneOn ? inWeek(s.doneOn) : steps.length === 1 && finishedInWeek.has(s.id),
    ).length;
    const m = minutes.get(o.id) ?? 0;
    const est = o.estimateHours;
    const d = drivingDeadline(o);
    const daysLeft = d && daysBetween(today, d.date);
    const lt = last.get(o.id);
    return {
      id: o.id,
      title: o.title,
      track: tracks.get(o.trackId) ?? o.trackId,
      minutes: m,
      progress: steps.length
        ? {
            kind: "parts",
            label: o.partsInOrder ? "parts" : "steps",
            doneThisWeek,
            done: done.length,
            total: steps.length,
          }
        : {
            kind: "percent",
            thisWeek: est > 0 ? Math.min(1, m / 60 / est) : 0,
            now: o.completion,
          },
      lastTouched: lt,
      daysSince: lt ? daysBetween(lt, upTo) : undefined,
      deadline: d && { date: d.date, kind: d.kind, daysLeft: daysLeft! },
      longTerm: isLongTerm(o, daysLeft),
    };
  });

  const touched = (r: WeeklyRow) => r.minutes > 0 || (r.progress.kind === "parts" && r.progress.doneThisWeek > 0);
  const finished = (r: WeeklyRow) =>
    r.progress.kind === "parts" ? r.progress.done >= r.progress.total : r.progress.now >= 1;
  const open = rows.filter((r) => active.has(r.id) && !finished(r) && !touched(r));
  const neverFirst = (a: WeeklyRow, b: WeeklyRow) =>
    (b.daysSince ?? Infinity) - (a.daysSince ?? Infinity) || a.title.localeCompare(b.title);

  const busyDays = daysBetween(weekStart, upTo) + 1;
  return {
    weekStart,
    weekEnd,
    partial: today <= weekEnd,
    totalMinutes: [...minutes.values()].reduce((a, b) => a + b, unmatched),
    unmatchedMinutes: unmatched,
    sessions,
    busyMinutes: busyDays > 0 ? busyReport(state, upTo, instant, busyDays).daily.reduce((s, d) => s + d.minutes, 0) : 0,
    worked: rows.filter(touched).sort((a, b) => b.minutes - a.minutes),
    needsAttention: open
      .filter((r) => r.deadline && r.deadline.daysLeft <= LONG_TERM_DAYS)
      .sort((a, b) => a.deadline!.daysLeft - b.deadline!.daysLeft),
    untouched: open
      .filter((r) => r.longTerm && !(r.deadline && r.deadline.daysLeft <= LONG_TERM_DAYS))
      .sort(neverFirst),
    tallies: tallyWeek(state, weekStart, instant),
  };
}
