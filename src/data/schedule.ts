import type { ISODate, ISODateTime } from "@/domain/types";
import { addDays, toLocal } from "@/engine/time";
import { busyByDate, busyNow, total, travelMinutesOf, union, type CalendarEvent } from "./calendar";
import type { AppState } from "./state";

/**
 * What the schedule allows right now (ADR 0013). Suggestions must respect
 * more than the energy window: a calendar event or appointment happening
 * now, a "busy now" block the user set for a chore that came up, and the
 * next thing they have to leave for. Pure: state + instant in.
 */

// ---------------------------------------------------------------- busy blocks

/** "I'm busy for X": no task suggestions until `end` (reminders still go out). */
export interface BusyBlock {
  id: string;
  start: ISODateTime;
  end: ISODateTime;
  /** What came up, e.g. "groceries", "helping dad". */
  label?: string;
}

/** Longest single busy block. */
export const MAX_BUSY_MINUTES = 12 * 60;
/** Busy blocks are kept this long, for the reports. */
const KEEP_BUSY_DAYS = 90;

export function validateBusy(b: BusyBlock): string[] {
  const e: string[] = [];
  const s = Date.parse(b.start);
  const t = Date.parse(b.end);
  if (!b.id) e.push("missing id");
  if (Number.isNaN(s) || Number.isNaN(t)) e.push("times are unclear");
  else if (t <= s) e.push("end must be after start");
  else if (t - s > MAX_BUSY_MINUTES * 60_000) e.push("at most 12 hours at a time");
  if ((b.label ?? "").length > 100) e.push("Keep the label under 100 characters");
  return e;
}

/** Add or change a busy block; old ones (90+ days) are dropped. */
export function upsertBusy(state: AppState, b: BusyBlock): AppState {
  if (validateBusy(b).length) return state;
  const clean: BusyBlock = { ...b, label: b.label?.trim() || undefined };
  const cutoff = Date.parse(b.start) - KEEP_BUSY_DAYS * 86_400_000;
  const list = (state.busy ?? []).filter((x) => x.id !== b.id && Date.parse(x.end) >= cutoff);
  return { ...state, busy: [...list, clean] };
}

/** "Done early": the block ends at `at`. A block ended before it began is removed. */
export function endBusy(state: AppState, id: string, at: ISODateTime): AppState {
  const b = state.busy?.find((x) => x.id === id);
  if (!b || Date.parse(b.end) <= Date.parse(at)) return state;
  const list = state.busy!.filter((x) => x.id !== id);
  if (Date.parse(at) <= Date.parse(b.start)) return { ...state, busy: list };
  return { ...state, busy: [...list, { ...b, end: at }] };
}

export function activeBusy(state: AppState, instant: ISODateTime): BusyBlock | undefined {
  const t = Date.parse(instant);
  return (state.busy ?? []).find((b) => Date.parse(b.start) <= t && t < Date.parse(b.end));
}

// ---------------------------------------------------------------- the gate

/** Don't start a task with less than this before you have to stop. */
export const MIN_START_MINUTES = 25;
/** Getting ready before leaving (shoes, bag): counted before the leave time. */
export const GET_READY_MINUTES = 10;
/** How far ahead the next commitment is looked for. */
const LOOKAHEAD_HOURS = 12;

export interface ScheduleGate {
  /** Something is happening now: no task suggestions. */
  busy?: { kind: "busy" | "event" | "leaving"; title: string; until: ISODateTime; block?: BusyBlock };
  /** The next thing to stop for, within 12 hours. */
  next?: { title: string; start: ISODateTime; leaveAt: ISODateTime; stopAt: ISODateTime };
  /** Minutes until `next.stopAt`, when there is a next. */
  freeMinutes?: number;
  /** True when nothing should be suggested now (busy, or too little time before the next thing). */
  paused: boolean;
}

interface Commitment {
  title: string;
  start: number;
  /** When you have to leave (start minus travel). */
  leaveAt: number;
}

function commitments(state: AppState, from: number, to: number): Commitment[] {
  const pad = travelMinutesOf(state) * 60_000;
  const out: Commitment[] = [];
  for (const ev of state.calendar?.events ?? []) {
    if (ev.allDay) continue;
    const s = Date.parse(ev.start);
    if (s - pad > to || Date.parse(ev.end) <= from) continue;
    out.push({ title: ev.title, start: s, leaveAt: s - pad });
  }
  for (const a of state.appointments ?? []) {
    if (a.status !== "planned") continue;
    const s = Date.parse(a.start);
    if (s > to + a.travelMinutes * 60_000 || s + a.durationMinutes * 60_000 <= from) continue;
    const name = state.doctors?.find((d) => d.id === a.doctorId)?.name ?? "Appointment";
    out.push({ title: name, start: s, leaveAt: s - a.travelMinutes * 60_000 });
  }
  for (const b of state.busy ?? []) {
    const s = Date.parse(b.start);
    if (s > to || Date.parse(b.end) <= from) continue;
    out.push({ title: b.label ?? "Busy", start: s, leaveAt: s });
  }
  return out.sort((a, b) => a.leaveAt - b.leaveAt);
}

const iso = (ms: number) => new Date(ms).toISOString();

export function scheduleGate(state: AppState, instant: ISODateTime): ScheduleGate {
  const t = Date.parse(instant);

  const block = activeBusy(state, instant);
  if (block)
    return {
      busy: { kind: "busy", title: block.label ?? "Busy", until: block.end, block },
      paused: true,
    };
  const ev = busyNow(state, instant);
  if (ev) return { busy: { kind: "event", title: ev.title, until: ev.end }, paused: true };

  const ahead = commitments(state, t, t + LOOKAHEAD_HOURS * 3_600_000).filter((c) => c.start > t);
  // Already past the time to leave for something that hasn't started: on the way.
  const leaving = ahead.find((c) => c.leaveAt <= t);
  if (leaving)
    return {
      busy: { kind: "leaving", title: leaving.title, until: iso(leaving.start) },
      paused: true,
    };

  const n = ahead[0];
  if (!n) return { paused: false };
  const stopAt = n.leaveAt - GET_READY_MINUTES * 60_000;
  const freeMinutes = Math.max(0, Math.floor((stopAt - t) / 60_000));
  return {
    next: { title: n.title, start: iso(n.start), leaveAt: iso(n.leaveAt), stopAt: iso(stopAt) },
    freeMinutes,
    paused: freeMinutes < MIN_START_MINUTES,
  };
}

// ---------------------------------------------------------------- busy report

/** Minutes marked busy per local day (overlapping blocks count once; a running block counts up to now). */
export function busyReport(state: AppState, today: ISODate, instant: ISODateTime, days = 14) {
  const t = Date.parse(instant);
  const events: CalendarEvent[] = (state.busy ?? [])
    .filter((b) => Date.parse(b.start) < t)
    .map((b) => ({ start: b.start, end: iso(Math.min(t, Date.parse(b.end))), title: "Busy" }));
  const byDate = busyByDate(events, state.settings.timeZone, 0);
  const daily: { date: ISODate; minutes: number; partial: boolean }[] = [];
  for (let d = addDays(today, -(days - 1)); d <= today; d = addDays(d, 1))
    daily.push({ date: d, minutes: total(union(byDate.get(d) ?? [])), partial: d === today });
  const week = daily.slice(-7);
  const labels = new Map<string, number>();
  for (const b of state.busy ?? []) {
    const d = toLocal(new Date(b.start), state.settings.timeZone).date;
    if (d < week[0].date || Date.parse(b.start) >= t) continue;
    const m = Math.round((Math.min(t, Date.parse(b.end)) - Date.parse(b.start)) / 60_000);
    const k = b.label ?? "(no label)";
    labels.set(k, (labels.get(k) ?? 0) + m);
  }
  return {
    daily,
    weekMinutes: week.reduce((s, d) => s + d.minutes, 0),
    /** What the busy time went to this week, most first. */
    reasons: [...labels].map(([label, minutes]) => ({ label, minutes })).sort((a, b) => b.minutes - a.minutes),
  };
}

// ---------------------------------------------------------------- calendar ticks

/** A feed event has no id of its own: its start and title identify it. */
export const eventKey = (e: Pick<CalendarEvent, "start" | "title">) => `${e.start}|${e.title}`;

export type EventMark = "done" | "missed";

/** Mark a past calendar item done / not done (null clears it). Marks older than 60 days are dropped. */
export function setEventMark(state: AppState, key: string, mark: EventMark | null): AppState {
  const marks = { ...state.eventMarks };
  if (mark) marks[key] = mark;
  else if (key in marks) delete marks[key];
  else return state;
  const start = Date.parse(key.split("|")[0]);
  if (!Number.isNaN(start))
    for (const k of Object.keys(marks)) {
      const s = Date.parse(k.split("|")[0]);
      if (!Number.isNaN(s) && s < start - 60 * 86_400_000) delete marks[k];
    }
  return { ...state, eventMarks: marks };
}

// ---------------------------------------------------------------- duplicates and overlaps

export interface Clash {
  kind: "duplicate" | "overlap";
  /** What it clashes with, for the user ("Lecture: Algorithms, 14:00–16:00"). */
  text: string;
  source: "calendar" | "appointment" | "todo" | "busy";
  /** Set for a calendar event, so a booking can be linked to it. */
  event?: CalendarEvent;
}

const STOP = new Set(["the", "and", "with", "for", "του", "της", "και", "για", "στο", "στη", "στην", "dr", "dr."]);
const words = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOP.has(w));

/** Loose "same thing" test for titles: one contains the other, or they share a word of 4+ letters. */
export function similarTitles(a: string, b: string): boolean {
  const wa = words(a);
  const wb = new Set(words(b));
  if (!wa.length || !wb.size) return false;
  const ja = wa.join(" ");
  const jb = [...wb].join(" ");
  if (ja.includes(jb) || jb.includes(ja)) return true;
  return wa.some((w) => w.length >= 4 && wb.has(w));
}

/**
 * Check a new item against what's already there: calendar events, Cadence
 * appointments, to-dos and busy blocks. A duplicate is the same thing
 * (similar title) within an hour, or on the same day for untimed items; an
 * overlap is anything else at the same time.
 */
export function findClashes(
  state: AppState,
  item: { title: string; date: ISODate; start?: ISODateTime; end?: ISODateTime; ignoreId?: string },
): Clash[] {
  const tz = state.settings.timeZone;
  const fmt = (ms: number) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }).format(ms);
  const out: Clash[] = [];
  const s = item.start ? Date.parse(item.start) : undefined;
  const e = item.end ? Date.parse(item.end) : s !== undefined ? s + 15 * 60_000 : undefined;
  const HOUR = 3_600_000;
  const check = (
    source: Clash["source"],
    title: string,
    start: number | undefined,
    end: number | undefined,
    date: ISODate,
    extra: Partial<Clash> = {},
  ) => {
    const same = similarTitles(item.title, title);
    const when = start !== undefined && end !== undefined ? `${fmt(start)}–${fmt(end)}` : date;
    if (s !== undefined && start !== undefined && end !== undefined) {
      if (same && Math.abs(start - s) <= HOUR)
        out.push({ kind: "duplicate", text: `${title}, ${when}`, source, ...extra });
      else if (start < e! && s < end) out.push({ kind: "overlap", text: `${title}, ${when}`, source, ...extra });
    } else if (same && date === item.date) {
      out.push({ kind: "duplicate", text: `${title}, ${when}`, source, ...extra });
    }
  };

  for (const ev of state.calendar?.events ?? []) {
    if (ev.allDay) {
      if (ev.start <= item.date && item.date < ev.end) check("calendar", ev.title, undefined, undefined, ev.start, { event: ev });
      continue;
    }
    const st = Date.parse(ev.start);
    check("calendar", ev.title, st, Date.parse(ev.end), toLocal(new Date(st), tz).date, { event: ev });
  }
  for (const a of state.appointments ?? []) {
    if (a.status !== "planned" || a.id === item.ignoreId) continue;
    const d = state.doctors?.find((x) => x.id === a.doctorId);
    const st = Date.parse(a.start);
    check(
      "appointment",
      [d?.name, d?.role].filter(Boolean).join(" ") || "Appointment",
      st,
      st + a.durationMinutes * 60_000,
      toLocal(new Date(st), tz).date,
    );
  }
  for (const td of state.todos ?? []) {
    if (td.done || td.id === item.ignoreId || td.date !== item.date) continue;
    if (!similarTitles(item.title, td.title)) continue; // to-dos have no length: only duplicates matter
    out.push({ kind: "duplicate", text: `to-do “${td.title}”, ${td.date}${td.time ? ` ${td.time}` : ""}`, source: "todo" });
  }
  for (const b of state.busy ?? []) {
    if (s === undefined) continue;
    const st = Date.parse(b.start);
    const en = Date.parse(b.end);
    if (st < e! && s < en)
      out.push({ kind: "overlap", text: `busy${b.label ? ` (${b.label})` : ""}, ${fmt(st)}–${fmt(en)}`, source: "busy" });
  }
  return out;
}

/** One line for the user, duplicates first. */
export function describeClashes(clashes: Clash[]): string | undefined {
  if (!clashes.length) return undefined;
  const dup = clashes.filter((c) => c.kind === "duplicate");
  const over = clashes.filter((c) => c.kind === "overlap");
  return [
    dup.length ? `Looks like a duplicate of ${dup.map((c) => c.text).join("; ")}` : "",
    over.length ? `Overlaps ${over.map((c) => c.text).join("; ")}` : "",
  ]
    .filter(Boolean)
    .join(". ");
}
