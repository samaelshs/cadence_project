import type { ISODate, Track } from "@/domain/types";
import { addDays, toLocal } from "@/engine/time";
import {
  academicReport,
  leftText,
  partsText,
  type AcademicFilter,
  type ProgressRow,
  type ProgressStatus,
} from "./reports";
import type { AppState } from "./state";

/**
 * "Copy summary" in Reports: the Progress section as Markdown, to paste into
 * a chat for advice. The rows and numbers are `academicReport`'s. Only
 * progress data goes in, and never a health track.
 */

export const STATUS_WORDS: Record<ProgressStatus, string> = {
  "on-track": "On track",
  slipping: "Slipping",
  behind: "Behind",
  "at-risk": "At risk",
  paused: "Paused",
  done: "Done",
};

/** One line of plain text: whatever Markdown or HTML would interpret is escaped. */
const plain = (s: string) =>
  s
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<~$]/g, "\\$&")
    .replace(/&(?=#?\w+;)/g, "\\&")
    .replace(/(^| )#/g, "$1\\#");

const percent = (x: number) => `${Math.round(x * 100)}%`;
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const time = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : `${Math.round((minutes / 60) * 10) / 10} h`;

/** Minutes logged per obligation in the last 7 days, today included (as in the focus time report). */
function weekMinutes(state: AppState, today: ISODate): Map<string, number> {
  const from = addDays(today, -6);
  const obligationOf = new Map(state.steps.map((s) => [s.id, s.obligationId]));
  const out = new Map<string, number>();
  for (const s of state.sessions) {
    const id = s.obligationId ?? obligationOf.get(s.stepId);
    const day = toLocal(new Date(s.startedAt), state.settings.timeZone).date;
    if (id && day >= from && day <= today) out.set(id, (out.get(id) ?? 0) + s.minutes);
  }
  return out;
}

function filterLine(f: AcademicFilter): string | undefined {
  const on = [
    f.semester === "none" ? "no semester" : f.semester !== "all" && `semester ${plain(f.semester)}`,
    f.withinDays !== null && `deadline within ${days(f.withinDays)}`,
    f.showClosed && "done and dropped included",
  ].filter(Boolean);
  return on.length ? `- Filters: ${on.join(", ")}.` : undefined;
}

/** The Progress section as Markdown; empty when there is nothing to copy. */
export function progressMarkdown(state: AppState, today: ISODate, filter: AcademicFilter): string {
  const obligations = new Map(state.obligations.map((o) => [o.id, o]));
  const doneSteps = new Set(state.steps.filter((s) => s.status === "done").map((s) => s.id));
  const logged = weekMinutes(state, today);

  const item = (r: ProgressRow): string[] => {
    const closed = r.status === "done";
    const dropped = obligations.get(r.id)?.status === "dropped";
    const progress = [
      r.parts ? partsText(r.parts) : r.estimateHours > 0 && `${percent(r.fraction)} done`,
      !closed &&
        r.deadline &&
        r.estimateHours > 0 &&
        r.expectedFraction !== undefined &&
        `${percent(r.expectedFraction)} expected by now`,
      dropped ? "Dropped" : STATUS_WORDS[r.status],
      !closed && r.behindHours > 0 && `${r.behindHours} h behind pace`,
    ];

    const timeLine = [
      r.leftHours > 0 && leftText(r.leftHours),
      r.parts && r.loggedHours > 0 && `${Math.round(r.loggedHours * 10) / 10} h logged`,
    ];

    const steps = state.steps.filter((s) => s.obligationId === r.id);
    const ready = steps.filter((s) => s.status !== "done" && s.blockedBy.every((b) => doneSteps.has(b)));
    const next = closed ? undefined : (ready.find((s) => s.status === "doing") ?? ready[0]);
    const stepLine = steps.length > 0 && [
      !r.parts && `Steps: ${steps.filter((s) => s.status === "done").length}/${steps.length} done`,
      next && `${r.parts ? "Next" : "next"}: ${plain(next.title)}`,
    ];

    const d = r.deadline;
    const deadline = d && [
      `Deadline: ${d.date}, ${d.kind}${d.label?.trim() ? ` (${plain(d.label)})` : ""}`,
      d.daysLeft > 0
        ? `${days(d.daysLeft)} left`
        : d.daysLeft === 0
          ? "today"
          : `${days(-d.daysLeft)} ${closed ? "ago" : "overdue"}`,
      !closed &&
        r.slackHours !== undefined &&
        (r.slackHours < 0 ? `${-r.slackHours} h short` : `${r.slackHours} h spare`),
    ];

    const week = logged.get(r.id);
    const line = (parts: unknown[] | false | undefined) => (parts ? parts.filter(Boolean).join(", ") : "");
    return [
      `- **${plain(r.title)}**: ${line(progress)}`,
      ...[
        line(timeLine),
        line(stepLine),
        line(deadline),
        week ? `Logged in the last 7 days: ${time(week)}` : "",
      ]
        .filter(Boolean)
        .map((x) => `  - ${x}`),
    ];
  };

  // A row whose track no longer exists can't be shown to be non-health, so it's left out too.
  const groups = new Map<Track, ProgressRow[]>();
  for (const r of academicReport(state, today, filter)) {
    const track = state.tracks.find((t) => t.id === obligations.get(r.id)?.trackId);
    if (!track || track.domain === "health") continue;
    groups.set(track, [...(groups.get(track) ?? []), r]);
  }
  if (!groups.size) return "";

  return [
    `# Progress on ${today}`,
    filterLine(filter),
    "- Deadlines are marked by kind (personal, soft, hard, official). For work split into parts, the percentage counts finished parts only, however many hours were logged; otherwise it is hours done against the estimate. Hours left, behind pace and spare are time projections. Spare hours are what's left before a deadline after all work due by then.",
    ...[...groups]
      .sort(([a], [b]) => a.position - b.position)
      .flatMap(([track, rows]) => [`## ${plain(track.name)}`, ...rows.flatMap(item)]),
  ]
    .filter(Boolean)
    .join("\n");
}
