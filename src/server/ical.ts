import ICAL from "ical.js";
import type { CalendarEvent } from "@/data/calendar";

/**
 * Turn an iCalendar (.ics) feed into concrete events between `from` and `to`.
 * Handles weekly classes (RRULE), single cancelled sessions (EXDATE), moved
 * sessions (RECURRENCE-ID) and time zones (VTIMEZONE). Cancelled events and
 * timed "free" (transparent) events are left out: they don't take time.
 */
export function parseIcs(text: string, from: Date, to: Date, maxEvents = 3000): CalendarEvent[] {
  const root = new ICAL.Component(ICAL.parse(text));
  for (const tz of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(tz);

  // Group by UID: the series master plus its moved/edited occurrences.
  const byUid = new Map<
    string,
    { master?: InstanceType<typeof ICAL.Event>; exceptions: InstanceType<typeof ICAL.Event>[] }
  >();
  for (const v of root.getAllSubcomponents("vevent")) {
    const e = new ICAL.Event(v);
    const g = byUid.get(e.uid) ?? { exceptions: [] };
    if (e.isRecurrenceException()) g.exceptions.push(e);
    else g.master = e;
    byUid.set(e.uid, g);
  }

  const start = ICAL.Time.fromJSDate(from, true);
  const end = ICAL.Time.fromJSDate(to, true);
  const out: CalendarEvent[] = [];
  // Cancelled events go. Timed "free" events go too, but all-day events stay
  // even when free (Google's default for them): they're shown, never counted.
  const keep = (ev: InstanceType<typeof ICAL.Event>, allDay: boolean) => {
    const transp = ev.component.getFirstPropertyValue("transp");
    const status = ev.component.getFirstPropertyValue("status");
    return status !== "CANCELLED" && (allDay || transp !== "TRANSPARENT");
  };
  const push = (
    s: InstanceType<typeof ICAL.Time>,
    e: InstanceType<typeof ICAL.Time>,
    ev: InstanceType<typeof ICAL.Event>,
  ) => {
    const allDay = s.isDate;
    if (e.compare(start) <= 0 || s.compare(end) >= 0 || !keep(ev, allDay)) return;
    out.push({
      start: allDay ? dateOf(s) : s.toJSDate().toISOString(),
      end: allDay ? dateOf(e) : e.toJSDate().toISOString(),
      title: (ev.summary || "Busy").slice(0, 120),
      ...(allDay ? { allDay: true } : {}),
    });
  };

  for (const { master, exceptions } of byUid.values()) {
    if (!master) {
      // An edited occurrence whose series isn't in the feed: treat as a single event.
      for (const x of exceptions) push(x.startDate, x.endDate ?? x.startDate, x);
      continue;
    }
    for (const x of exceptions) master.relateException(x);
    if (!master.isRecurring()) {
      push(master.startDate, master.endDate ?? master.startDate, master);
      continue;
    }
    const it = master.iterator();
    for (let next = it.next(), n = 0; next && next.compare(end) < 0 && n < 5000; next = it.next(), n++) {
      const d = master.getOccurrenceDetails(next);
      push(d.startDate, d.endDate, d.item);
    }
  }

  return out.sort((a, b) => a.start.localeCompare(b.start)).slice(0, maxEvents);
}

const pad = (n: number) => String(n).padStart(2, "0");
const dateOf = (t: InstanceType<typeof ICAL.Time>) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;
