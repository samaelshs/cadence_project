import type { DeadlineKind, ISODate, ISODateTime } from "@/domain/types";
import { addDays, capacityOn, currentWindow, daysBetween, parseClock, toLocal } from "@/engine/time";
import { effectiveCapacity, eventsOn, type CalendarEvent } from "./calendar";
import type { AppState } from "./state";

/**
 * Doctor appointments (ADR 0009): saved doctor profiles, a check of an
 * offered slot against the calendar and the plan, and a one-tap "add to
 * Google Calendar" link. Pure functions; the UI dispatches the actions.
 */

export interface Doctor {
  id: string;
  name: string;
  /** e.g. "Mounjaro", "Nutritionist", "Psychiatrist · ENIEA". */
  role?: string;
  location?: string;
  durationMinutes: number;
  /** Each way. */
  travelMinutes: number;
  /** Standing prep, copied into each new appointment (e.g. "bring bloodwork results"). */
  prep: string[];
  archived?: boolean;
}

export interface PrepItem {
  id: string;
  text: string;
  done: boolean;
}

export type AppointmentStatus = "planned" | "done" | "cancelled";

export interface Appointment {
  id: string;
  doctorId: string;
  start: ISODateTime;
  durationMinutes: number;
  travelMinutes: number;
  /** Free notes, before or after ("body comp scan too", "104, down to ?"). */
  notes?: string;
  prep: PrepItem[];
  status: AppointmentStatus;
  /** The user tapped "Add to Google Calendar". */
  inGoogleCalendar?: boolean;
}

const MIN = 60_000;
export const endOf = (a: Pick<Appointment, "start" | "durationMinutes">) =>
  new Date(Date.parse(a.start) + a.durationMinutes * MIN).toISOString();

/** A local wall-clock time ("2026-12-17", "17:30") as an instant, in the given zone. */
export function localToISO(date: ISODate, hhmm: string, timeZone: string): ISODateTime {
  const [y, m, d] = date.split("-").map(Number);
  const target = parseClock(hhmm);
  let t = Date.UTC(y, m - 1, d, 0, target);
  for (let i = 0; i < 3; i++) {
    const l = toLocal(new Date(t), timeZone);
    const diff = daysBetween(date, l.date) * 1440 + l.minutes - target;
    if (diff === 0) break;
    t -= diff * MIN;
  }
  return new Date(t).toISOString();
}

// ---------------------------------------------------------------- slot check

export interface SlotCheck {
  start: ISODateTime;
  end: ISODateTime;
  leaveAt: ISODateTime;
  backAt: ISODateTime;
  date: ISODate;
  /** Timed events overlapping the trip (travel included). */
  conflicts: { title: string; start: string; end: string; source: "calendar" | "appointment" }[];
  /** All-day events that day, for information. */
  allDay: string[];
  /** Energy windows the appointment itself overlaps. */
  windows: { label: string; focus: boolean }[];
  /** Falls in a window that allows nothing (sleep). */
  asleep: boolean;
  /** Plan capacity that day: base, now, and with this appointment. */
  capacity: { base: number; before: number; after: number; manual: boolean };
  /** Deadlines that day or the next. */
  deadlines: { title: string; kind: DeadlineKind; date: ISODate }[];
  /** Routines with a clock time during the trip (e.g. medication). */
  routines: { title: string; time: string }[];
  /**
   * conflict: clashes or falls in sleep; costly: takes ½ h+ of focus capacity
   * or a timed routine; ok otherwise. Deadlines nearby are listed, not judged:
   * they belong to the day, not to the slot.
   */
  verdict: "ok" | "costly" | "conflict";
}

const overlaps = (s1: number, e1: number, s2: number, e2: number) => s1 < e2 && s2 < e1;

export function checkSlot(
  state: AppState,
  slot: { start: ISODateTime; durationMinutes: number; travelMinutes: number; ignoreId?: string },
): SlotCheck {
  const tz = state.settings.timeZone;
  const s = Date.parse(slot.start);
  const e = s + slot.durationMinutes * MIN;
  const leave = s - slot.travelMinutes * MIN;
  const back = e + slot.travelMinutes * MIN;
  const { date, minutes } = toLocal(new Date(slot.start), tz);

  const others = (state.appointments ?? []).filter((a) => a.status === "planned" && a.id !== slot.ignoreId);
  const doctor = (id: string) => state.doctors?.find((d) => d.id === id)?.name ?? "Appointment";
  const sameAsAppointment = (ev: CalendarEvent) =>
    others.some((a) => Math.abs(Date.parse(a.start) - Date.parse(ev.start)) < 10 * MIN);

  const conflicts: SlotCheck["conflicts"] = [
    ...(state.calendar?.events ?? [])
      .filter((ev) => !ev.allDay && !sameAsAppointment(ev))
      .filter((ev) => overlaps(leave, back, Date.parse(ev.start), Date.parse(ev.end)))
      .map((ev) => ({ title: ev.title, start: ev.start, end: ev.end, source: "calendar" as const })),
    ...others
      .filter((a) =>
        overlaps(
          leave,
          back,
          Date.parse(a.start) - a.travelMinutes * MIN,
          Date.parse(endOf(a)) + a.travelMinutes * MIN,
        ),
      )
      .map((a) => ({
        title: doctor(a.doctorId),
        start: a.start,
        end: endOf(a),
        source: "appointment" as const,
      })),
  ];

  // Windows touched by the appointment itself, sampled every 15 minutes.
  const windows: SlotCheck["windows"] = [];
  let asleep = false;
  for (let m = 0; m < slot.durationMinutes; m += 15) {
    const w = currentWindow(state.settings.windows, (minutes + m) % 1440);
    if (!w) continue;
    if (w.allowed.length === 0) asleep = true;
    if (!windows.some((x) => x.label === w.label))
      windows.push({ label: w.label, focus: w.allowed.includes("heavy") || w.allowed.includes("medium") });
  }

  const base = capacityOn(state.settings.capacity, date);
  const before = capacityOn(effectiveCapacity(state), date);
  const trial: Appointment = {
    id: "__trial__",
    doctorId: "",
    start: slot.start,
    durationMinutes: slot.durationMinutes,
    travelMinutes: slot.travelMinutes,
    prep: [],
    status: "planned",
  };
  const after = capacityOn(effectiveCapacity({ ...state, appointments: [...others, trial] }), date);

  const nextDay = addDays(date, 1);
  const deadlines = state.obligations
    .filter((o) => o.status === "active")
    .flatMap((o) =>
      o.deadlines
        .filter((d) => d.date === date || d.date === nextDay)
        .map((d) => ({ title: o.title, kind: d.kind, date: d.date })),
    );

  const routines = state.routines
    .filter((r) => r.time)
    .map((r) => ({ r, t: Date.parse(localToISO(date, r.time!, tz)) }))
    .filter(({ t }) => t >= leave && t <= back)
    .map(({ r }) => ({ title: r.title, time: r.time! }));

  const verdict: SlotCheck["verdict"] =
    conflicts.length || asleep ? "conflict" : before - after >= 0.5 || routines.length ? "costly" : "ok";

  return {
    start: new Date(s).toISOString(),
    end: new Date(e).toISOString(),
    leaveAt: new Date(leave).toISOString(),
    backAt: new Date(back).toISOString(),
    date,
    conflicts,
    allDay: eventsOn(state, date)
      .filter((ev) => ev.allDay)
      .map((ev) => ev.title),
    windows,
    asleep,
    capacity: { base, before, after, manual: date in state.settings.capacity.overrides },
    deadlines,
    routines,
    verdict,
  };
}

// ---------------------------------------------------------------- Google Calendar

const gcalTime = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Opens Google Calendar with the event filled in; the user taps Save. */
export function googleCalendarLink(a: Appointment, d: Doctor | undefined): string {
  const details = [
    d?.role,
    a.prep.length ? `Prep:\n${a.prep.map((p) => `• ${p.text}`).join("\n")}` : "",
    a.notes ?? "",
    a.travelMinutes ? `Travel ~${a.travelMinutes} min each way.` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: d ? d.name : "Appointment",
    dates: `${gcalTime(a.start)}/${gcalTime(endOf(a))}`,
    details,
    ...(d?.location ? { location: d.location } : {}),
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

// ---------------------------------------------------------------- lists

export function upcomingAppointments(state: AppState, instant: ISODateTime, days = 60): Appointment[] {
  const now = Date.parse(instant);
  return (state.appointments ?? [])
    .filter(
      (a) =>
        a.status === "planned" && Date.parse(endOf(a)) > now && Date.parse(a.start) < now + days * 86_400_000,
    )
    .sort((a, b) => a.start.localeCompare(b.start));
}

/** Planned appointments that have ended: ask "did it happen?" and offer to book the next. */
export function needsFollowUp(state: AppState, instant: ISODateTime): Appointment[] {
  const now = Date.parse(instant);
  return (state.appointments ?? []).filter((a) => a.status === "planned" && Date.parse(endOf(a)) <= now);
}

// ---------------------------------------------------------------- actions

export function validateDoctor(d: Doctor): string[] {
  const e: string[] = [];
  if (!d.name.trim()) e.push("Name is required");
  if (!(d.durationMinutes >= 5 && d.durationMinutes <= 600)) e.push("Length: 5 to 600 minutes");
  if (!(d.travelMinutes >= 0 && d.travelMinutes <= 180)) e.push("Travel: 0 to 180 minutes");
  return e;
}

export function validateAppointment(state: AppState, a: Appointment): string[] {
  const e: string[] = [];
  if (!state.doctors?.some((d) => d.id === a.doctorId)) e.push("Pick a doctor");
  if (Number.isNaN(Date.parse(a.start))) e.push("Date and time are required");
  if (!(a.durationMinutes >= 5 && a.durationMinutes <= 600)) e.push("Length: 5 to 600 minutes");
  if (!(a.travelMinutes >= 0 && a.travelMinutes <= 180)) e.push("Travel: 0 to 180 minutes");
  return e;
}

const upsert = <T extends { id: string }>(list: T[] | undefined, item: T) =>
  list?.some((x) => x.id === item.id)
    ? list.map((x) => (x.id === item.id ? item : x))
    : [...(list ?? []), item];

export function upsertDoctor(state: AppState, d: Doctor): AppState {
  if (validateDoctor(d).length) return state;
  const clean = { ...d, name: d.name.trim(), prep: d.prep.map((p) => p.trim()).filter(Boolean) };
  return { ...state, doctors: upsert(state.doctors, clean) };
}

export function upsertAppointment(state: AppState, a: Appointment): AppState {
  if (validateAppointment(state, a).length) return state;
  const clean = { ...a, prep: a.prep.filter((p) => p.text.trim()), notes: a.notes?.trim() || undefined };
  return { ...state, appointments: upsert(state.appointments, clean) };
}

export function setPrepDone(state: AppState, appointmentId: string, prepId: string, done: boolean): AppState {
  return {
    ...state,
    appointments: (state.appointments ?? []).map((a) =>
      a.id === appointmentId ? { ...a, prep: a.prep.map((p) => (p.id === prepId ? { ...p, done } : p)) } : a,
    ),
  };
}
