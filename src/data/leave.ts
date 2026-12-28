import type { ISODateTime } from "@/domain/types";
import { toLocal } from "@/engine/time";
import { travelMinutesOf, type CalendarEvent } from "./calendar";
import { eventKey, GET_READY_MINUTES } from "./schedule";
import type { AppState } from "./state";

/**
 * Leave alarms (ADR 0022): when the phone's Clock app should ring because it's
 * time to get ready to leave. Cadence sends the time to MacroDroid, which sets
 * the alarm. Pure. Unlike the push reminders, nothing here looks at quiet
 * hours, focus blocks or busy time: a 09:00 exam has to ring at 08:30.
 */

const MIN = 60_000;
/** A ticked event this close to an appointment is the same thing (as in the slot check, ADR 0009). */
const SAME_MINUTES = 10;
/** The ring is sent from this long before it, again on every tick. */
export const SEND_AHEAD_MINUTES = 60;
/** "Test alarm" rings this far ahead. */
export const TEST_AHEAD_MINUTES = 3;
/** Ticks for events longer ago than this are dropped. */
const KEEP_DAYS = 60;

export interface LeaveRing {
  /** Epoch milliseconds, on a full minute. */
  ringAt: number;
  /** When to walk out of the door (epoch milliseconds). */
  leaveAt: number;
}

const fullMinute = (ms: number) => Math.floor(ms / MIN) * MIN;

function ringFor(start: ISODateTime, travelMinutes: number): LeaveRing {
  const leaveAt = Date.parse(start) - travelMinutes * MIN;
  return { ringAt: fullMinute(leaveAt - GET_READY_MINUTES * MIN), leaveAt };
}

// ---------------------------------------------------------------- what rings

const plannedStarts = (state: AppState, withTravelOnly: boolean) =>
  (state.appointments ?? [])
    .filter((a) => a.status === "planned" && (!withTravelOnly || a.travelMinutes > 0))
    .map((a) => Date.parse(a.start));

const near = (starts: number[], ev: CalendarEvent) =>
  starts.some((s) => Math.abs(s - Date.parse(ev.start)) <= SAME_MINUTES * MIN);

/** Timed events starting after `instant`, in order. The same event from two feeds counts once. */
export function upcomingEvents(state: AppState, instant: ISODateTime): CalendarEvent[] {
  const now = Date.parse(instant);
  const byKey = new Map<string, CalendarEvent>();
  for (const ev of state.calendar?.events ?? [])
    if (!ev.allDay && Date.parse(ev.start) > now) byKey.set(eventKey(ev), ev);
  return [...byKey.values()].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** A ticked event's ring, or "appointment" when a planned appointment already rings for it. */
export function eventRing(state: AppState, ev: CalendarEvent): LeaveRing | "appointment" {
  return near(plannedStarts(state, true), ev) ? "appointment" : ringFor(ev.start, travelMinutesOf(state));
}

/** The next ring strictly after `instant`, whether or not the setting is on. */
export function nextLeaveRing(state: AppState, instant: ISODateTime): LeaveRing | undefined {
  const ticked = new Set(state.leaveEvents);
  const rings = [
    // Travel 0 means online or by phone: nowhere to leave for.
    ...(state.appointments ?? [])
      .filter((a) => a.status === "planned" && a.travelMinutes > 0)
      .map((a) => ringFor(a.start, a.travelMinutes)),
    ...upcomingEvents(state, instant)
      .filter((ev) => ticked.has(eventKey(ev)))
      .map((ev) => eventRing(state, ev))
      .filter((r) => r !== "appointment"),
  ];
  const now = Date.parse(instant);
  return rings.filter((r) => r.ringAt > now).sort((a, b) => a.ringAt - b.ringAt)[0];
}

/** The ring to send to the phone now: only with the setting on, and at most an hour ahead. */
export function leaveRingToSend(state: AppState, instant: ISODateTime): LeaveRing | undefined {
  if (!state.leaveAlarm) return undefined;
  const ring = nextLeaveRing(state, instant);
  return ring && ring.ringAt - Date.parse(instant) <= SEND_AHEAD_MINUTES * MIN ? ring : undefined;
}

export function testRing(instant: ISODateTime): LeaveRing {
  const ringAt = fullMinute(Date.parse(instant) + TEST_AHEAD_MINUTES * MIN);
  return { ringAt, leaveAt: ringAt + GET_READY_MINUTES * MIN };
}

/**
 * Ticked events that get a "time to leave" push. Every planned appointment has
 * its own push, also with travel 0, so an event that duplicates one is left out.
 */
export function eventsToPush(state: AppState, instant: ISODateTime): CalendarEvent[] {
  if (!state.leaveAlarm) return [];
  const ticked = new Set(state.leaveEvents);
  const planned = plannedStarts(state, false);
  return upcomingEvents(state, instant).filter((ev) => ticked.has(eventKey(ev)) && !near(planned, ev));
}

/**
 * Ticks for events still to come that are no longer in the calendar: moved,
 * renamed or deleted there. They don't ring, so the app points them out.
 */
export function lostTicks(
  state: AppState,
  instant: ISODateTime,
): { key: string; start: string; title: string }[] {
  const known = new Set((state.calendar?.events ?? []).map(eventKey));
  return (state.leaveEvents ?? [])
    .filter((k) => !known.has(k) && Date.parse(startOf(k)) > Date.parse(instant))
    .map((key) => ({ key, start: startOf(key), title: key.slice(key.indexOf("|") + 1) }))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

// ---------------------------------------------------------------- the request

const MACRO = "cadence-leave";

/**
 * The saved webhook address with the leave macro's identifier, and the ring.
 * It goes through MacroDroid's servers, so it only holds times: never a
 * doctor's name, an event title or a place.
 */
export function leaveRequestUrl(webhook: URL, ring: LeaveRing, sentAt: number, timeZone: string): string {
  const clock = (ms: number) => {
    const { minutes } = toLocal(new Date(ms), timeZone);
    return { hour: Math.floor(minutes / 60), minute: minutes % 60 };
  };
  const two = (n: number) => String(n).padStart(2, "0");
  const at = clock(ring.ringAt);
  const leave = clock(ring.leaveAt);
  const params = {
    leaveRingAt: ring.ringAt / 1000,
    leaveHour: at.hour,
    leaveMinute: at.minute,
    leaveInMinutes: Math.max(1, Math.floor((ring.ringAt - sentAt) / MIN)),
    leaveLabel: `Leave at ${two(leave.hour)}:${two(leave.minute)}`,
  };
  const u = new URL(webhook);
  u.pathname = u.pathname.replace(/[^/]+$/, MACRO);
  // %20, not "+": a "+" could end up in the alarm's name.
  u.search = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
  return u.toString();
}

// ---------------------------------------------------------------- actions

const startOf = (key: string) => key.slice(0, key.indexOf("|"));

export function setLeaveAlarm(state: AppState, on: boolean): AppState {
  return !!state.leaveAlarm === on ? state : { ...state, leaveAlarm: on };
}

/**
 * Tick or untick one calendar event (by `eventKey`). Old ticks are dropped
 * counting from `at`, not from the event: ticking an exam 80 days ahead must
 * not drop next week's class.
 */
export function setLeaveEvent(state: AppState, key: string, on: boolean, at: ISODateTime): AppState {
  const start = startOf(key);
  // All-day events ("YYYY-MM-DD") have no time to leave for.
  if (!start.includes("T") || Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(at))) return state;
  const list = state.leaveEvents ?? [];
  if (list.includes(key) === on) return state;
  const cutoff = Date.parse(at) - KEEP_DAYS * 86_400_000;
  const kept = list.filter((k) => k !== key && Date.parse(startOf(k)) >= cutoff);
  return { ...state, leaveEvents: on ? [...kept, key] : kept };
}
