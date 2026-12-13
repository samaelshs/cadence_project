import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { parseIcs } from "@/server/ical";
import { busyNow, effectiveCapacity, eventsOn, isAllowedFeedUrl, type CalendarEvent } from "./calendar";
import { dueReminders } from "./reminders";
import { initState, reduce, type AppState } from "./state";

// Example seed: Athens (UTC+2), focus windows 10–14 and 16–20 (480 min),
// base capacity 4 h on weekdays. 2026-12-14 is a Monday.
const seed = example as Seed;
const D = "2026-12-14";
const ev = (from: string, to: string, title = "Class", date = D): CalendarEvent => ({
  start: new Date(`${date}T${from}:00+02:00`).toISOString(),
  end: new Date(`${date}T${to}:00+02:00`).toISOString(),
  title,
});
const withEvents = (events: CalendarEvent[], s: AppState = initState(seed)) =>
  reduce(s, { type: "setCalendar", calendar: { events, updatedAt: "2026-12-13T00:00:00Z" } });
const cap = (s: AppState, date = D) => effectiveCapacity(s).overrides[date];

describe("calendar → capacity", () => {
  it("a day keeps the free share of its focus windows (20 min travel each way)", () => {
    // 12:00–13:00 + travel = 11:40–13:20, 100 of 480 focus minutes busy.
    expect(cap(withEvents([ev("12:00", "13:00")]))).toBe(3.2);
  });

  it("back-to-back classes are one trip, overlaps count once", () => {
    const s = withEvents([ev("10:00", "11:00"), ev("11:00", "12:00"), ev("10:30", "11:30", "overlap")]);
    // 09:40–12:20 → 140 focus minutes (from 10:00).
    expect(cap(s)).toBe(2.8);
  });

  it("travel time is a setting (e.g. 40 min on rainy days, 0 for online)", () => {
    const s = withEvents([ev("12:00", "13:00")]);
    expect(cap(reduce(s, { type: "setTravelMinutes", minutes: 0 }))).toBe(3.5);
    expect(cap(reduce(s, { type: "setTravelMinutes", minutes: 40 }))).toBe(2.8);
  });

  it("ignores events outside focus windows, all-day events, and days with a manual override", () => {
    expect(cap(withEvents([ev("14:20", "15:40", "dentist")]))).toBeUndefined();
    const allDay: CalendarEvent = { start: D, end: "2026-12-15", title: "Name day", allDay: true };
    expect(cap(withEvents([allDay]))).toBeUndefined();
    const manual = initState({
      ...seed,
      settings: { ...seed.settings, capacity: { ...seed.settings.capacity, overrides: { [D]: 1 } } },
    });
    expect(cap(withEvents([ev("10:00", "20:00")], manual))).toBe(1);
  });

  it("a fully busy day has no capacity, and the engine sees it", () => {
    const s = withEvents([ev("10:00", "20:00")]);
    expect(cap(s)).toBe(0);
  });

  it("lists today's events and the one happening now", () => {
    const allDay: CalendarEvent = { start: D, end: "2026-12-15", title: "Name day", allDay: true };
    const s = withEvents([ev("12:00", "13:00"), allDay, ev("12:00", "13:00", "tomorrow", "2026-12-15")]);
    expect(eventsOn(s, D).map((e) => e.title)).toEqual(["Class", "Name day"]);
    expect(busyNow(s, new Date(`${D}T12:30:00+02:00`).toISOString())?.title).toBe("Class");
    expect(busyNow(s, new Date(`${D}T13:00:00+02:00`).toISOString())).toBeUndefined();
  });

  it("unchanged events don't change the state (no sync churn)", () => {
    const s = withEvents([ev("12:00", "13:00")]);
    expect(
      reduce(s, { type: "setCalendar", calendar: { events: s.calendar!.events, updatedAt: "later" } }),
    ).toBe(s);
  });

  it("no window-start nudge in class; water nudges go silent", () => {
    const s = withEvents([ev("09:30", "11:30")]);
    const r = dueReminders(s, new Date(`${D}T10:05:00+02:00`).toISOString(), new Set());
    expect(r.some((x) => x.key.startsWith("window:"))).toBe(false);
    expect(r.find((x) => x.water)?.silent).toBe(true);
  });
});

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Test//EN
BEGIN:VTIMEZONE
TZID:Europe/Athens
BEGIN:STANDARD
DTSTART:19701025T040000
TZOFFSETFROM:+0300
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700329T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0300
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:class-1
DTSTART;TZID=Europe/Athens:20261207T100000
DTEND;TZID=Europe/Athens:20261207T120000
RRULE:FREQ=WEEKLY;COUNT=4
EXDATE;TZID=Europe/Athens:20261214T100000
SUMMARY:Data Science lecture
END:VEVENT
BEGIN:VEVENT
UID:class-1
RECURRENCE-ID;TZID=Europe/Athens:20261221T100000
DTSTART;TZID=Europe/Athens:20261221T140000
DTEND;TZID=Europe/Athens:20261221T160000
SUMMARY:Data Science lecture (moved)
END:VEVENT
BEGIN:VEVENT
UID:free-1
DTSTART:20261215T100000Z
DTEND:20261215T110000Z
TRANSP:TRANSPARENT
SUMMARY:Reminder only
END:VEVENT
BEGIN:VEVENT
UID:cancelled-1
DTSTART:20261216T100000Z
DTEND:20261216T110000Z
STATUS:CANCELLED
SUMMARY:Cancelled meeting
END:VEVENT
BEGIN:VEVENT
UID:allday-1
DTSTART;VALUE=DATE:20261224
DTEND;VALUE=DATE:20261225
SUMMARY:Christmas Eve
TRANSP:TRANSPARENT
END:VEVENT
END:VCALENDAR`.replace(/\n/g, "\r\n");

describe("parseIcs", () => {
  const events = parseIcs(ICS, new Date("2026-12-01T00:00:00Z"), new Date("2027-01-01T00:00:00Z"));

  it("expands weekly classes, skips the cancelled session, moves the moved one", () => {
    expect(events.filter((e) => !e.allDay)).toEqual([
      { start: "2026-12-07T08:00:00.000Z", end: "2026-12-07T10:00:00.000Z", title: "Data Science lecture" },
      {
        start: "2026-12-21T12:00:00.000Z",
        end: "2026-12-21T14:00:00.000Z",
        title: "Data Science lecture (moved)",
      },
      { start: "2026-12-28T08:00:00.000Z", end: "2026-12-28T10:00:00.000Z", title: "Data Science lecture" },
    ]);
  });

  it("keeps all-day events (even when marked free), drops timed free and cancelled ones", () => {
    expect(events.filter((e) => e.allDay)).toEqual([
      { start: "2026-12-24", end: "2026-12-25", title: "Christmas Eve", allDay: true },
    ]);
  });

  it("only returns events inside the range", () => {
    const narrow = parseIcs(ICS, new Date("2026-12-20T00:00:00Z"), new Date("2026-12-23T00:00:00Z"));
    expect(narrow.map((e) => e.title)).toEqual(["Data Science lecture (moved)"]);
  });
});

describe("feed addresses", () => {
  it("accepts only Google Calendar secret iCal addresses", () => {
    expect(
      isAllowedFeedUrl("https://calendar.google.com/calendar/ical/me%40gmail.com/private-abc123/basic.ics"),
    ).toBe(true);
    expect(isAllowedFeedUrl("http://calendar.google.com/calendar/ical/x/basic.ics")).toBe(false);
    expect(isAllowedFeedUrl("https://calendar.google.com.evil.example/calendar/ical/x/basic.ics")).toBe(
      false,
    );
    expect(isAllowedFeedUrl("https://calendar.google.com:8443/calendar/ical/x/basic.ics")).toBe(false);
    expect(isAllowedFeedUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isAllowedFeedUrl("not a url")).toBe(false);
  });
});
