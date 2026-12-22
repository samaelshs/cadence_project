import { dispatch as rank } from "@/engine/dispatch";
import { hoursLeft, projectObligations } from "@/engine/progress";
import { computeSlack } from "@/engine/slack";
import { addDays, currentWindow, daysBetween, isSleep, parseClock, toLocal, weekday } from "@/engine/time";

const clockOf = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(Date.parse(iso));
import { endOf } from "./appointments";
import { busyNow, effectiveCapacity } from "./calendar";
import { waterNudge, waterToday } from "./hydration";
import { todoDigestMinutes } from "./todos";
import { dueDoses, scheduledOn } from "./meds";
import { checklistFor } from "./checklist";
import { FOCUS_NUDGES_MIN, focusDay, focusDoseNudge, liveWindows } from "./focus";
import { scheduleGate } from "./schedule";
import { mondayOf, WEEKLY_REVIEW_AT } from "./weekly";
import { breakDue, toDispatchInput, type AppState } from "./state";

/**
 * Reminder rules (ADR 0004). Pure: state + time in, reminders out.
 * The server calls this every 15 minutes for each user; `key` makes each
 * reminder fire at most once (the server records sent keys).
 */

export interface Reminder {
  /** Unique per occurrence, e.g. "routine:r2:2026-12-14". */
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
  /** Notification tag: a newer reminder with the same tag replaces the old one. */
  tag?: string;
  /** Where tapping the notification opens the app (default "/"). */
  url?: string;
}

/** A routine nudge goes out this long after its target time, if not ticked. */
const ROUTINE_GRACE_MIN = 15;
/** A routine stops nagging this long after its target time. */
const ROUTINE_GIVE_UP_MIN = 180;
/** Window-start nudges fire within this many minutes of the start. */
const WINDOW_START_SPAN_MIN = 20;
/** Block overrun: first nudge, then an urgent one. */
const OVERRUN_MIN = [10, 40];
/** Deadline and waiting-on reminders are sent from this time of day. */
const DAILY_DIGEST_AT = "12:45";
/** Appointment reminders: the evening before, and when it's time to leave. */
const APPOINTMENT_EVE_AT = "19:00";
const LEAVE_EARLY_MIN = 30;
/** At most this many per tick: a pile of notifications is ignored. */
const MAX_PER_TICK = 3;

export function dueReminders(state: AppState, instant: string, alreadySent: Set<string>): Reminder[] {
  const tz = state.settings.timeZone;
  const { date: today, minutes } = toLocal(new Date(instant), tz);
  const window = currentWindow(liveWindows(state, instant), minutes);

  // Quiet hours: sleep (a window that allows nothing and isn't marked awake) sends nothing.
  if (window && isSleep(window)) return [];

  const inEvent = busyNow(state, instant);
  const out: Reminder[] = [];
  const add = (r: Reminder) => {
    if (!alreadySent.has(r.key)) out.push(r);
  };

  // 1. Focus block running long: the hyperfocus guard.
  if (state.active) {
    const step = state.steps.find((s) => s.id === state.active!.stepId);
    if (step) {
      const elapsed = (Date.parse(instant) - Date.parse(state.active.startedAt)) / 60_000;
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

  // 0. Medication first: it's the one thing that must not be dropped by MAX_PER_TICK.
  for (const g of dueDoses(state, today, minutes)) {
    const names = g.meds.map((m) => (m.dose ? `${m.name} (${m.dose})` : m.name));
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
  // The focus medication (Concerta) not logged yet: the peaks are timed from it.
  const fd = focusDoseNudge(state, instant);
  if (fd) {
    const peak = focusDay(state, instant);
    const name = fd.med.dose ? `${fd.med.name} (${fd.med.dose})` : fd.med.name;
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

  // A weekly dose (one weekday only, e.g. an injection) is announced the evening before.
  if (minutes >= parseClock(APPOINTMENT_EVE_AT)) {
    const tomorrow = addDays(today, 1);
    for (const m of state.medications ?? []) {
      if (m.optional || m.days?.length !== 1 || !scheduledOn(m, tomorrow)) continue;
      add({
        key: `med-eve:${m.id}:${tomorrow}`,
        title: `Tomorrow: ${m.name}`,
        body: `${m.dose ? `${m.dose}, ` : ""}${m.time ? `at ${m.time}` : "tomorrow"}.${m.notes ? ` ${m.notes}` : ""}`,
      });
    }
  }

  // 1b. Appointments: time to leave (time blindness), and the evening before.
  const clock = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(
      Date.parse(iso),
    );
  const t = Date.parse(instant);
  for (const a of state.appointments ?? []) {
    if (a.status !== "planned" || Date.parse(endOf(a)) < t) continue;
    const doc = state.doctors?.find((d) => d.id === a.doctorId);
    const who = doc?.name ?? "Appointment";
    const leave = Date.parse(a.start) - (a.travelMinutes || 15) * 60_000;
    if (t >= leave - LEAVE_EARLY_MIN * 60_000 && t <= leave + 5 * 60_000) {
      const open = a.prep.filter((p) => !p.done).map((p) => p.text);
      add({
        key: `appt-leave:${a.id}:${a.start}`,
        title: a.travelMinutes
          ? `Leave at ${clock(new Date(leave).toISOString())}: ${who}`
          : `${who} at ${clock(a.start)}`,
        body: `Appointment at ${clock(a.start)}${doc?.location ? `, ${doc.location}` : ""}.${open.length ? ` Bring/do: ${open.join("; ")}.` : ""}`,
        urgent: true,
      });
    }
    const local = toLocal(new Date(a.start), tz);
    if (daysBetween(today, local.date) === 1 && minutes >= parseClock(APPOINTMENT_EVE_AT)) {
      const prep = a.prep.filter((p) => !p.done).map((p) => p.text);
      add({
        key: `appt-eve:${a.id}:${a.start}`,
        title: `Tomorrow ${clock(a.start)}: ${who}`,
        body: [
          a.travelMinutes ? `Leave by ${clock(new Date(leave).toISOString())}.` : "",
          prep.length ? `Prep: ${prep.join("; ")}.` : "",
          a.notes ?? "",
        ]
          .filter(Boolean)
          .join(" "),
      });
    }
  }

  // 1c. Dated to-dos: timed ones at their time; untimed ones in one digest when work starts.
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
  const untimed = (state.todos ?? []).filter((td) => !td.done && !td.time && td.date <= today);
  if (untimed.length && minutes >= todoDigestMinutes(state)) {
    const due = untimed.filter((td) => td.date === today);
    const late = untimed.length - due.length;
    add({
      key: `todos:${today}`,
      title: untimed.length === 1 ? `To-do: ${untimed[0].title}` : `${untimed.length} to-dos today`,
      body:
        untimed.length === 1
          ? late
            ? "Overdue."
            : ""
          : `${untimed
              .slice(0, 4)
              .map((td) => td.title)
              .join(" · ")}${late ? ` (${late} overdue)` : ""}`,
    });
  }

  // 2. Routines with a clock time, not ticked after a grace period.
  const done = state.routineLog[today] ?? [];
  for (const r of checklistFor(state, today)) {
    if (!r.time || done.includes(r.id)) continue;
    const since = minutes - parseClock(r.time);
    if (since >= ROUTINE_GRACE_MIN && since < ROUTINE_GIVE_UP_MIN) {
      add({
        key: `routine:${r.id}:${today}`,
        title: r.title,
        body: `Planned for ${r.time} and not ticked yet. Tick it in Cadence once done.`,
      });
    }
  }

  // 3. Start of a focus window: the next concrete action, ready to go. Not
  // while busy (an event, a "busy now" block, on the way somewhere) or with
  // too little time before the next thing; only steps that fit before it.
  if (
    window &&
    (window.preferred.includes("heavy") || window.preferred.includes("medium")) &&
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

  // 4. Hydration, silent during a focus block or a calendar event.
  const water = waterNudge(state, instant);
  if (water) {
    const t = waterToday(state, instant);
    const ago = water.sinceMinutes;
    add({
      key: water.key,
      title: `Water: a glass now (${water.glassMl} ml)?`,
      body: `${t.totalMl} / ${t.targetMl} ml today · ${ago >= 90 ? `${Math.round(ago / 60)} h` : `${ago} min`} since the last one.`,
      silent: !!state.active || !!inEvent,
      water: { glassMl: water.glassMl },
    });
  }

  // 4b. Weekly review: once, on Sunday afternoon (ADR 0015). Just a note that it's ready.
  if (weekday(today) === 0 && minutes >= parseClock(WEEKLY_REVIEW_AT)) {
    add({
      key: `weekly:${mondayOf(today)}`,
      title: "Your weekly review is ready",
      body: "Career planner check-in first (20 min), then what moved this week and what didn't.",
      silent: !!state.active || !!inEvent,
      tag: "weekly",
      url: "/?review=week",
    });
  }

  // 5. Daily: hard/official deadlines tomorrow or today, chase-by dates, over capacity.
  if (minutes >= parseClock(DAILY_DIGEST_AT)) {
    const obligations = projectObligations(state.obligations, state.steps, state.sessions);
    for (const o of obligations) {
      if (o.status !== "active") continue;
      const hard = o.deadlines.filter((d) => d.kind === "hard" || d.kind === "official");
      for (const d of hard) {
        const days = daysBetween(today, d.date);
        if (days === 0 || days === 1) {
          add({
            key: `due${days}:${o.id}:${d.date}`,
            title: `${o.title}: ${d.kind} deadline ${days === 0 ? "today" : "tomorrow"}`,
            body: `${hoursLeft(o).toFixed(1)} h estimated left.${d.label ? ` (${d.label})` : ""}`,
            urgent: days === 0,
          });
        }
      }
    }
    for (const w of state.waitingOn) {
      if (!w.resolved && w.chaseBy <= today) {
        add({
          key: `chase:${w.id}:${w.chaseBy}`,
          title: `Chase: ${w.what}`,
          body: `Waiting on ${w.who} since ${w.since}. Send one message, then mark it in Cadence.`,
        });
      }
    }
    const slack = computeSlack(obligations, effectiveCapacity(state), today);
    const worst = [...slack.values()].sort((a, b) => a.slackHours - b.slackHours)[0];
    if (worst && worst.slackHours < 0) {
      const o = obligations.find((x) => x.id === worst.obligationId);
      add({
        key: `overcap:${today}`,
        title: "The plan is over capacity",
        body: `${(-worst.slackHours).toFixed(1)} h short before ${worst.deadline.date}${o ? ` (${o.title})` : ""}. Cut scope or move a personal deadline.`,
      });
    }
  }

  // Medication goes first, so a busy tick never drops a dose reminder.
  return [...out.filter((r) => r.dose), ...out.filter((r) => !r.dose)].slice(0, MAX_PER_TICK);
}

/** Exposed for tests and the UI. */
export const REMINDER_RULES = {
  ROUTINE_GRACE_MIN,
  ROUTINE_GIVE_UP_MIN,
  WINDOW_START_SPAN_MIN,
  OVERRUN_MIN,
  DAILY_DIGEST_AT,
  MAX_PER_TICK,
};
