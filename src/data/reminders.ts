import { dispatch as rank } from "@/engine/dispatch";
import { hoursLeft, isOpen, projectObligations } from "@/engine/progress";
import { currentWindow, daysBetween, isSleep, parseClock, toLocal } from "@/engine/time";

const clockOf = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(Date.parse(iso));
import { endOf } from "./appointments";
import { busyNow, travelMinutesOf } from "./calendar";
import { waterNudge, waterToday } from "./hydration";
import { dosesLeft, dueDoses, isTimeCritical, scheduledOn } from "./meds";
import { FOCUS_NUDGES_MIN, focusDay, focusDoseNudge, focusMed, liveWindows } from "./focus";
import { eventsToPush } from "./leave";
import { eventKey, scheduleGate } from "./schedule";
import { breakDue, toDispatchInput, type AppState } from "./state";

/**
 * Reminder rules (ADR 0004, ADR 0021): the few things that are worth a ping.
 * Everything else is on the summary card (card.ts). Pure: state + time in,
 * reminders out, highest priority first, and at most one of them with sound.
 * The server calls this every 15 minutes for each user; `key` makes each
 * reminder fire at most once (the server records sent keys).
 */

export interface Reminder {
  /** Unique per occurrence, e.g. "todo:t1:2026-12-14T15:00". */
  key: string;
  title: string;
  body: string;
  /** Escalation: louder channel / re-notify. */
  urgent?: boolean;
  /** No sound or vibration (e.g. during a focus block). */
  silent?: boolean;
  /** A hydration nudge: the notification gets "drank" / "skip" buttons. */
  water?: { glassMl: number };
  /** A medication reminder: the notification gets a "Taken" button. */
  dose?: { ids: string[]; date: string };
  /** A block-overrun reminder: the block it's about (cleared once that block is closed). */
  overrun?: { startedAt: string };
  /** The deadline reminder: the obligations it's about (cleared once all are finished). */
  deadlines?: { ids: string[] };
  /**
   * Set when the reminder lists more than its doses: what is left to say once
   * they're logged. Such a notification isn't closed by logging them.
   */
  rest?: string;
  /** Notification tag: a newer reminder with the same tag replaces the old one. */
  tag?: string;
  /** Where tapping the notification opens the app (default "/"). */
  url?: string;
}

/** Window-start nudges fire within this many minutes of the start. */
const WINDOW_START_SPAN_MIN = 20;
/** Block overrun: first nudge, then an urgent one. */
const OVERRUN_MIN = [10, 40];
/** Hard and official deadlines: on these days before, from this time of day. */
const DEADLINE_DAYS = [0, 1, 2];
const DEADLINES_AT = "11:00";
/** Doses not logged and tomorrow's appointments, once. */
const EVENING_CHECK_AT = "20:00";
/** Appointments: when it's time to leave. */
const LEAVE_EARLY_MIN = 30;
/** Without travel time, the push still comes this long before the start. */
const NO_TRAVEL_MIN = 15;

/** When to leave, if the "time to leave" push is due at `t`: from 30 min before until 5 min after. */
function leavePushDue(start: string, travelMinutes: number, t: number): string | undefined {
  const leave = Date.parse(start) - (travelMinutes || NO_TRAVEL_MIN) * 60_000;
  if (t < leave - LEAVE_EARLY_MIN * 60_000 || t > leave + 5 * 60_000) return undefined;
  return new Date(leave).toISOString();
}

const withDose = (m: { name: string; dose?: string }) => (m.dose ? `${m.name} (${m.dose})` : m.name);

export function dueReminders(state: AppState, instant: string, alreadySent: Set<string>): Reminder[] {
  const tz = state.settings.timeZone;
  const { date: today, minutes } = toLocal(new Date(instant), tz);
  const window = currentWindow(liveWindows(state, instant), minutes);

  // Quiet hours: sleep (a window that allows nothing and isn't marked awake) sends nothing.
  if (window && isSleep(window)) return [];

  const inEvent = busyNow(state, instant);
  const t = Date.parse(instant);
  // Added in priority order: the first one that may sound is the only one that does.
  const out: Reminder[] = [];
  const add = (r: Reminder) => {
    if (!alreadySent.has(r.key)) out.push(r);
  };

  const planned = (state.appointments ?? [])
    .filter((a) => a.status === "planned" && Date.parse(endOf(a)) >= t)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    .map((a) => {
      const doc = state.doctors?.find((d) => d.id === a.doctorId);
      return {
        a,
        who: doc?.name ?? "Appointment",
        location: doc?.location,
        prep: a.prep.filter((p) => !p.done).map((p) => p.text),
      };
    });

  // 1. Time to leave for an appointment (time blindness).
  for (const { a, who, location, prep } of planned) {
    const leave = leavePushDue(a.start, a.travelMinutes, t);
    if (!leave) continue;
    add({
      key: `appt-leave:${a.id}:${a.start}`,
      title: a.travelMinutes
        ? `Leave at ${clockOf(leave, tz)}: ${who}`
        : `${who} at ${clockOf(a.start, tz)}`,
      body: `Appointment at ${clockOf(a.start, tz)}${location ? `, ${location}` : ""}.${prep.length ? ` Bring/do: ${prep.join("; ")}.` : ""}`,
      urgent: true,
    });
  }
  // The same for calendar events ticked for a leave alarm (ADR 0022).
  const travel = travelMinutesOf(state);
  for (const ev of eventsToPush(state, instant)) {
    const leave = leavePushDue(ev.start, travel, t);
    if (!leave) continue;
    add({
      key: `event-leave:${eventKey(ev)}`,
      title: travel ? `Leave at ${clockOf(leave, tz)}: ${ev.title}` : `${ev.title} at ${clockOf(ev.start, tz)}`,
      body: `Starts at ${clockOf(ev.start, tz)}.`,
      urgent: true,
    });
  }

  // 2. Time-critical medication. The focus medication (Concerta) not logged yet: the peaks are timed from it.
  const peak = focusDay(state, instant);
  const fd = focusDoseNudge(state, instant);
  if (fd) {
    const name = withDose(fd.med);
    const texts = [
      [`Time for your ${fd.med.name}`, `${name}, planned for ${fd.planned}. Tap Taken when you've had it: peak 1 is timed from then.`],
      [`Did you forget your ${fd.med.name}?`, `Not logged yet. Tap Taken if you've had it (you can correct the time in Cadence), or take it now.`],
      [`Still no ${fd.med.name} logged`, `Peak 1 is still assumed from ${peak ? clockOf(peak.peakAt, tz) : "the planned time"}. Log it, or fix the time in Cadence if you took it earlier.`],
    ];
    add({
      key: `focus-dose:${fd.day}:${FOCUS_NUDGES_MIN[fd.round]}`,
      title: texts[fd.round][0],
      body: texts[fd.round][1],
      urgent: fd.round > 0,
      dose: { ids: [fd.med.id], date: fd.day },
      tag: `med:${fd.day}:focus`,
    });
  }
  // Strict doses: at their time, then again until taken.
  for (const g of dueDoses(state, today, minutes)) {
    const names = g.meds.map(withDose);
    add({
      key: `med:${today}:${g.time}:${g.round}`,
      title: g.round === 0 ? `Medication: ${names.join(", ")}` : `Still not taken: ${names.join(", ")}`,
      body:
        g.round === 0
          ? `Planned for ${g.time}. Tap Taken once you have.`
          : `Planned for ${g.time}. Tap Taken once you have, or open Cadence if you skipped it.`,
      urgent: g.round > 0,
      dose: { ids: g.meds.map((m) => m.id), date: today },
      tag: `med:${today}:${g.time}`,
    });
  }

  // 3. To-dos with a set time.
  for (const td of state.todos ?? []) {
    if (td.done || td.date !== today || !td.time) continue;
    const at = parseClock(td.time);
    if (minutes >= at && minutes < at + 60)
      add({
        key: `todo:${td.id}:${td.date}T${td.time}`,
        title: `To-do: ${td.title}`,
        body: td.notes ?? "",
        urgent: true,
      });
  }

  // 4. Focus block running long: the hyperfocus guard.
  if (state.active) {
    const step = state.steps.find((s) => s.id === state.active!.stepId);
    if (step) {
      const elapsed = (t - Date.parse(state.active.startedAt)) / 60_000;
      const over = elapsed - step.minutes;
      OVERRUN_MIN.forEach((limit, i) => {
        if (over >= limit) {
          add({
            key: `overrun${i}:${state.active!.startedAt}`,
            title: i === 0 ? "Block time is up" : "Still going: close the block",
            body: `${step.title}: planned ${step.minutes} min, now ${Math.round(elapsed)}. Write your breadcrumb and take the break.`,
            urgent: i > 0,
            overrun: { startedAt: state.active!.startedAt },
          });
        }
      });
    }
  }

  // 5. Hard and official deadlines close by, all in one. Personal and soft ones never ping.
  if (minutes >= parseClock(DEADLINES_AT)) {
    const close = projectObligations(state.obligations, state.steps, state.sessions)
      .filter(isOpen)
      .flatMap((o) =>
        o.deadlines
          .filter((d) => d.kind === "hard" || d.kind === "official")
          .map((d) => ({ o, d, days: daysBetween(today, d.date) })),
      )
      .filter((x) => DEADLINE_DAYS.includes(x.days))
      .sort((a, b) => a.days - b.days);
    if (close.length) {
      const when = (days: number) => (days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`);
      const detail = ({ o, d }: (typeof close)[number]) =>
        `${hoursLeft(o).toFixed(1)} h estimated left${d.label ? ` (${d.label})` : ""}`;
      const [first] = close;
      add({
        key: `deadlines:${today}`,
        title:
          close.length === 1
            ? `${first.o.title}: ${first.d.kind} deadline ${when(first.days)}`
            : `${close.length} deadlines close, the first ${when(first.days)}`,
        body:
          close.length === 1
            ? `${detail(first)}.`
            : close.map((x) => `${x.o.title}: ${x.d.kind}, ${when(x.days)}, ${detail(x)}`).join("\n"),
        urgent: first.days === 0,
        deadlines: { ids: [...new Set(close.map((x) => x.o.id))] },
      });
    }
  }

  // 6. Evening check: doses not logged (strict ones had their own reminders) and tomorrow's appointments.
  if (minutes >= parseClock(EVENING_CHECK_AT)) {
    const doses = dosesLeft(state, today).filter((m) => !isTimeCritical(m));
    const tomorrow = planned
      .filter(({ a }) => daysBetween(today, toLocal(new Date(a.start), tz).date) === 1)
      .map(({ a, who, prep }) =>
        [
          `Tomorrow ${clockOf(a.start, tz)}: ${who}.`,
          a.travelMinutes
            ? `Leave by ${clockOf(new Date(Date.parse(a.start) - a.travelMinutes * 60_000).toISOString(), tz)}.`
            : "",
          prep.length ? `Prep: ${prep.join("; ")}.` : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    const late = (time?: string) => (time && parseClock(time) > minutes ? `, at ${time}` : "");
    if (doses.length || tomorrow.length)
      add({
        key: `evening:${today}`,
        title: "Evening check",
        body: [
          ...(doses.length ? [`Not logged: ${doses.map((m) => withDose(m) + late(m.time)).join("; ")}.`] : []),
          ...tomorrow,
        ].join("\n"),
        ...(doses.length ? { dose: { ids: doses.map((m) => m.id), date: today } } : {}),
        ...(doses.length && tomorrow.length ? { rest: tomorrow.join("\n") } : {}),
      });
  }

  // 7. Start of a focus window: the next concrete action, ready to go. Not
  // while busy (an event, a "busy now" block, on the way somewhere) or with
  // too little time before the next thing; only steps that fit before it.
  // Peak 1 waits for the focus dose: until it's logged, its start is a guess.
  const med = focusMed(state);
  const waitsForDose =
    window?.id === "peak1" && !!med && !!peak && !peak.takenAt && scheduledOn(med, peak.day);
  if (
    window &&
    (window.preferred.includes("heavy") || window.preferred.includes("medium")) &&
    !waitsForDose &&
    !state.active &&
    !scheduleGate(state, instant).paused &&
    !breakDue(state, instant)
  ) {
    const sinceStart = (minutes - parseClock(window.start) + 1440) % 1440;
    if (sinceStart < WINDOW_START_SPAN_MIN) {
      const now = rank(toDispatchInput(state, { instant, today, minutes })).now;
      if (now) {
        add({
          key: `window:${window.id}:${today}`,
          title: `${window.label} starts: ${now.step.title}`,
          body: `First action: ${now.step.firstAction}`,
        });
      }
    }
  }

  // 8. Hydration, silent during a focus block or a calendar event.
  const water = waterNudge(state, instant);
  if (water) {
    const w = waterToday(state, instant);
    const ago = water.sinceMinutes;
    add({
      key: water.key,
      title: `Water: a glass now (${water.glassMl} ml)?`,
      body: `${w.totalMl} / ${w.targetMl} ml today · ${ago >= 90 ? `${Math.round(ago / 60)} h` : `${ago} min`} since the last one.`,
      silent: !!state.active || !!inEvent,
      water: { glassMl: water.glassMl },
    });
  }

  // One sound per tick: the rest arrive with it, silently.
  const loud = out.findIndex((r) => !r.silent);
  return out.map((r, i) => (i === loud ? r : { ...r, silent: true }));
}
