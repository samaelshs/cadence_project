import type { CapacityConfig, EnergyWindow, ISODate, ISODateTime } from "@/domain/types";
import { addDays, capacityOn, parseClock, toLocal } from "@/engine/time";
import type { AppState } from "./state";

/**
 * Planned appointments made in Cadence count as busy time right away, before
 * they reach Google Calendar. When the same appointment then arrives through
 * the feed, the overlapping spans merge, so it isn't counted twice. Extra
 * travel beyond the general setting widens the span.
 */
function appointmentBusy(state: AppState): CalendarEvent[] {
  const general = travelMinutesOf(state);
  return (state.appointments ?? [])
    .filter((a) => a.status === "planned")
    .map((a) => {
      const extra = Math.max(0, a.travelMinutes - general) * 60_000;
      const s = Date.parse(a.start);
      return {
        start: new Date(s - extra).toISOString(),
        end: new Date(s + a.durationMinutes * 60_000 + extra).toISOString(),
        title: "Appointment",
      };
    });
}

/**
 * Calendar events (from the user's Google Calendar feed, ADR 0007) and how
 * they shrink capacity. Pure: the server fetches and parses the feed; this
 * module only does arithmetic on the result.
 */

export interface CalendarEvent {
  /** ISO instant (UTC), or "YYYY-MM-DD" for all-day events. */
  start: string;
  /** Exclusive end; for all-day events the day after the last day. */
  end: string;
  title: string;
  allDay?: boolean;
}

export interface CalendarSnapshot {
  events: CalendarEvent[];
  /** When the events last changed. */
  updatedAt: ISODateTime;
}

/**
 * Minutes added before and after each stretch of events: travel to and from
 * university (about 20 min each way, 40 when it rains) or switching context.
 * Back-to-back events merge, so a day of classes counts one trip each way.
 */
export const DEFAULT_TRAVEL_MINUTES = 20;

export const travelMinutesOf = (state: AppState) =>
  state.calendarPrefs?.travelMinutes ?? DEFAULT_TRAVEL_MINUTES;

/** Windows that count as focus time: those allowing heavy or medium work. */
const isFocus = (w: EnergyWindow) => w.allowed.includes("heavy") || w.allowed.includes("medium");

export type Span = [number, number]; // minutes of the local day, [start, end)

function windowSpans(windows: EnergyWindow[]): Span[] {
  return windows.filter(isFocus).flatMap((w): Span[] => {
    const s = parseClock(w.start);
    const e = parseClock(w.end) || 1440;
    return s < e
      ? [[s, e]]
      : [
          [s, 1440],
          [0, e],
        ];
  });
}

export const total = (spans: Span[]) => spans.reduce((sum, [s, e]) => sum + e - s, 0);

export function union(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  const out: Span[] = [];
  for (const [s, e] of sorted) {
    const last = out.at(-1);
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  }
  return out;
}

function intersect(a: Span[], b: Span[]): Span[] {
  const out: Span[] = [];
  for (const [s1, e1] of a)
    for (const [s2, e2] of b) {
      const s = Math.max(s1, s2);
      const e = Math.min(e1, e2);
      if (s < e) out.push([s, e]);
    }
  return out;
}

/** Busy spans per local date, from timed events (all-day events don't count). */
export function busyByDate(events: CalendarEvent[], timeZone: string, pad: number): Map<ISODate, Span[]> {
  const out = new Map<ISODate, Span[]>();
  const add = (date: ISODate, span: Span) => out.set(date, [...(out.get(date) ?? []), span]);
  for (const ev of events) {
    if (ev.allDay) continue;
    const s = toLocal(new Date(ev.start), timeZone);
    const e = toLocal(new Date(ev.end), timeZone);
    if (s.date === e.date) {
      add(s.date, [Math.max(0, s.minutes - pad), Math.min(1440, e.minutes + pad)]);
      continue;
    }
    add(s.date, [Math.max(0, s.minutes - pad), 1440]);
    for (let d = addDays(s.date, 1); d < e.date; d = addDays(d, 1)) add(d, [0, 1440]);
    if (e.minutes > 0) add(e.date, [0, Math.min(1440, e.minutes + pad)]);
  }
  return out;
}

/**
 * Busy share of each date's focus windows, 0..1, for dates with events.
 * Overlapping events count once.
 */
export function busyShare(state: AppState): Map<ISODate, { share: number; busyMinutes: number }> {
  const events = [...(state.calendar?.events ?? []), ...appointmentBusy(state)];
  const focus = windowSpans(state.settings.windows);
  const focusTotal = total(focus);
  const out = new Map<ISODate, { share: number; busyMinutes: number }>();
  if (!focusTotal) return out;
  const byDate = busyByDate(events, state.settings.timeZone, travelMinutesOf(state));
  // "Busy now" blocks (chores that came up) take focus time too, with no travel around them.
  const blocks = (state.busy ?? []).map((b) => ({ start: b.start, end: b.end, title: "Busy" }));
  for (const [date, spans] of busyByDate(blocks, state.settings.timeZone, 0))
    byDate.set(date, [...(byDate.get(date) ?? []), ...spans]);
  for (const [date, spans] of byDate) {
    const busy = total(intersect(union(spans), focus));
    if (busy > 0) out.set(date, { share: Math.min(1, busy / focusTotal), busyMinutes: busy });
  }
  return out;
}

/**
 * Capacity with the calendar applied: a day keeps the share of its base
 * hours that matches the free share of its focus windows. Manual overrides
 * always win. The engine itself is unchanged: this just adds overrides.
 */
export function effectiveCapacity(state: AppState): CapacityConfig {
  const base = state.settings.capacity;
  if (
    !state.calendar?.events.length &&
    !state.appointments?.some((a) => a.status === "planned") &&
    !state.busy?.length
  )
    return base;
  const overrides = { ...base.overrides };
  for (const [date, { share }] of busyShare(state)) {
    if (date in base.overrides) continue;
    overrides[date] = Math.round(capacityOn(base, date) * (1 - share) * 10) / 10;
  }
  return { ...base, overrides };
}

/** Timed or all-day events touching a local date, in order. */
export function eventsOn(state: AppState, date: ISODate): CalendarEvent[] {
  const tz = state.settings.timeZone;
  return (state.calendar?.events ?? []).filter((ev) => {
    if (ev.allDay) return ev.start <= date && date < ev.end;
    const s = toLocal(new Date(ev.start), tz).date;
    const e = toLocal(new Date(Date.parse(ev.end) - 1), tz).date;
    return s <= date && date <= e;
  });
}

/** The timed event (or Cadence appointment, travel included) happening right now, if any. */
export function busyNow(state: AppState, instant: ISODateTime): CalendarEvent | undefined {
  const t = Date.parse(instant);
  const inFeed = (state.calendar?.events ?? []).find(
    (ev) => !ev.allDay && Date.parse(ev.start) <= t && t < Date.parse(ev.end),
  );
  if (inFeed) return inFeed;
  const a = (state.appointments ?? []).find((x) => {
    if (x.status !== "planned") return false;
    const s = Date.parse(x.start) - x.travelMinutes * 60_000;
    const e = Date.parse(x.start) + (x.durationMinutes + x.travelMinutes) * 60_000;
    return s <= t && t < e;
  });
  if (!a) return undefined;
  const name = state.doctors?.find((d) => d.id === a.doctorId)?.name ?? "Appointment";
  return {
    start: a.start,
    end: new Date(Date.parse(a.start) + (a.durationMinutes + a.travelMinutes) * 60_000).toISOString(),
    title: name,
  };
}

export function setTravelMinutes(state: AppState, minutes: number): AppState {
  if (!(minutes >= 0 && minutes <= 180)) return state;
  return { ...state, calendarPrefs: { ...state.calendarPrefs, travelMinutes: Math.round(minutes) } };
}

/**
 * Only Google Calendar's secret iCal addresses are accepted: the server
 * fetches this URL, so it must not be able to point anywhere else.
 */
export function isAllowedFeedUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return (
      u.protocol === "https:" &&
      u.hostname === "calendar.google.com" &&
      u.pathname.startsWith("/calendar/ical/") &&
      u.pathname.endsWith(".ics") &&
      !u.username &&
      !u.password &&
      !u.port
    );
  } catch {
    return false;
  }
}

/** Replace the calendar snapshot; unchanged events leave the state as it is (no sync churn). */
export function setCalendar(state: AppState, calendar: CalendarSnapshot | null): AppState {
  if (calendar === null) return state.calendar ? { ...state, calendar: undefined } : state;
  const same = JSON.stringify(state.calendar?.events) === JSON.stringify(calendar.events);
  return same ? state : { ...state, calendar };
}
