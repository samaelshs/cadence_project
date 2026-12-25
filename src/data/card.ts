import type { ISODateTime } from "@/domain/types";
import { dispatch as rank } from "@/engine/dispatch";
import { projectObligations } from "@/engine/progress";
import { computeSlack } from "@/engine/slack";
import { addDays, currentWindow, isSleep, parseClock, toLocal, weekday } from "@/engine/time";
import { effectiveCapacity } from "./calendar";
import { liveWindows } from "./focus";
import { dosesLeft, weeklyDosesOn } from "./meds";
import { scheduleGate } from "./schedule";
import { breakDue, toDispatchInput, type AppState } from "./state";
import { untimedDue } from "./todos";
import { WEEKLY_REVIEW_AT } from "./weekly";

/**
 * The summary card (ADR 0021): one silent notification with where the day
 * stands, for everything that isn't worth a ping. Pure: state + time in, text
 * out. Nothing in it may change just because time passes (no minutes left, no
 * hours short), because a changed text is what makes the server send it again.
 */
export interface Card {
  title: string;
  body: string;
}

/** The card's fixed notification tag: a new card always replaces the old one. */
export const CARD_TAG = "cadence-card";

/** Long titles are cut, so the card stays about three lines. */
const MAX_TITLE = 70;
const short = (s: string) => (s.length > MAX_TITLE ? `${s.slice(0, MAX_TITLE - 1).trimEnd()}…` : s);

const count = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : "");

/** The card for this moment; undefined during sleep, when nothing is sent. */
export function buildCard(state: AppState, instant: ISODateTime): Card | undefined {
  const tz = state.settings.timeZone;
  const { date: today, minutes } = toLocal(new Date(instant), tz);
  const window = currentWindow(liveWindows(state, instant), minutes);
  if (window && isSleep(window)) return undefined;

  const clock = (at: string | number) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(
      new Date(at),
    );

  const active = state.active;
  const running = active && state.steps.find((s) => s.id === active.stepId);
  const title = running
    ? `Block until ${clock(Date.parse(active.startedAt) + running.minutes * 60_000)}: ${short(running.title)}`
    : window
      ? `${window.label} until ${window.end}`
      : "Cadence";

  return {
    title,
    body: [nextLine(state, { instant, today, minutes }, clock), counts(state, today, minutes)]
      .filter(Boolean)
      .join("\n"),
  };
}

/** The suggested next step, or what stands in its way: the same order as the Now screen. */
function nextLine(
  state: AppState,
  now: { instant: ISODateTime; today: string; minutes: number },
  clock: (at: string) => string,
): string {
  const pause = breakDue(state, now.instant);
  if (pause) return `Break until ${clock(pause.until)}`;
  const gate = scheduleGate(state, now.instant);
  if (gate.busy) return `${short(gate.busy.title)} until ${clock(gate.busy.until)}`;
  if (gate.paused && gate.next) return `Next: ${short(gate.next.title)} at ${clock(gate.next.start)}`;
  const next = rank(toDispatchInput(state, now)).ranked.find((s) => s.step.id !== state.active?.stepId);
  return next ? `Next: ${short(next.step.title)}` : "";
}

/** Short counts, only the ones that aren't zero. */
function counts(state: AppState, today: string, minutes: number): string {
  const obligations = projectObligations(state.obligations, state.steps, state.sessions);
  const slack = computeSlack(obligations, effectiveCapacity(state), today);
  return [
    count(dosesLeft(state, today).length, "dose left", "doses left"),
    count(untimedDue(state, today).length, "to-do", "to-dos"),
    count(state.waitingOn.filter((w) => !w.resolved && w.chaseBy <= today).length, "to chase", "to chase"),
    [...slack.values()].some((s) => s.slackHours < 0) ? "over capacity" : "",
    weekday(today) === 0 && minutes >= parseClock(WEEKLY_REVIEW_AT) ? "weekly review ready" : "",
    ...weeklyDosesOn(state, addDays(today, 1)).map((m) => `${m.name} tomorrow`),
  ]
    .filter(Boolean)
    .join(" · ");
}
