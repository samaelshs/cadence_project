import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { capacityOn } from "@/engine/time";
import {
  checkSlot,
  googleCalendarLink,
  localToISO,
  needsFollowUp,
  upcomingAppointments,
  type Appointment,
  type Doctor,
} from "./appointments";
import { busyNow, effectiveCapacity } from "./calendar";
import { dueReminders } from "./reminders";
import { initState, reduce, type AppState } from "./state";

// Example seed: Athens (UTC+2 in winter, +3 from 28 Mar 2027), focus windows
// 10–14 and 16–20, weekday capacity 4 h. 2026-12-14 is a Monday.
const seed = example as Seed;
const D = "2026-12-14";
const TZ = "Europe/Athens";
const at = (date: string, hhmm: string) => localToISO(date, hhmm, TZ);

const doc: Doctor = {
  id: "d1",
  name: "Dr. Test",
  role: "Nutritionist",
  location: "Clinic, Street 1",
  durationMinutes: 45,
  travelMinutes: 20,
  prep: ["bring bloodwork results"],
};
const appt = (id: string, date: string, hhmm: string, extra: Partial<Appointment> = {}): Appointment => ({
  id,
  doctorId: "d1",
  start: at(date, hhmm),
  durationMinutes: 45,
  travelMinutes: 20,
  prep: [{ id: "p1", text: "bring bloodwork results", done: false }],
  status: "planned",
  ...extra,
});
const base = (): AppState => reduce(initState(seed), { type: "upsertDoctor", doctor: doc });
const withAppt = (s: AppState, a: Appointment) => reduce(s, { type: "upsertAppointment", appointment: a });
const lecture = (s: AppState, from: string, to: string, title = "Lecture") =>
  reduce(s, {
    type: "setCalendar",
    calendar: { events: [{ start: at(D, from), end: at(D, to), title }], updatedAt: "x" },
  });

describe("local time to instant", () => {
  it("handles winter and summer time", () => {
    expect(localToISO("2026-12-17", "17:30", TZ)).toBe("2026-12-17T15:30:00.000Z");
    expect(localToISO("2027-03-29", "12:00", TZ)).toBe("2027-03-29T09:00:00.000Z");
  });
});

describe("slot check", () => {
  const slot = (start: string, travelMinutes = 20) => ({ start, durationMinutes: 45, travelMinutes });

  it("finds calendar conflicts, travel included", () => {
    const s = lecture(base(), "13:00", "14:00");
    const c = checkSlot(s, slot(at(D, "12:00"))); // back at 13:05
    expect(c.verdict).toBe("conflict");
    expect(c.conflicts.map((x) => x.title)).toEqual(["Lecture"]);
    expect(checkSlot(s, slot(at(D, "12:00"), 0)).conflicts).toEqual([]);
  });

  it("shows the cost to the day's plan and which window it's in", () => {
    const c = checkSlot(base(), slot(at(D, "11:00")));
    expect(c.windows).toEqual([{ label: c.windows[0].label, focus: true }]);
    expect(c.capacity.base).toBe(4);
    expect(c.capacity.after).toBeLessThan(c.capacity.before);
    const dip = checkSlot(base(), slot(at(D, "14:40"), 0));
    expect(dip.capacity.after).toBe(dip.capacity.before);
    expect(dip.verdict).toBe("ok");
  });

  it("flags medication times, sleep and a hard deadline the next day", () => {
    expect(checkSlot(base(), slot(at(D, "08:10"))).routines.map((r) => r.time)).toEqual(["08:00", "08:30"]);
    expect(checkSlot(base(), slot(at(D, "02:00"))).verdict).toBe("conflict");
    const s = base();
    const due = {
      ...s,
      obligations: s.obligations.map((o) =>
        o.id === "web-app" ? { ...o, deadlines: [{ kind: "official" as const, date: "2026-12-15" }] } : o,
      ),
    };
    const c = checkSlot(due, slot(at(D, "14:40"), 0));
    expect(c.deadlines).toEqual([{ title: expect.any(String), kind: "official", date: "2026-12-15" }]);
    expect(c.verdict).toBe("ok"); // listed for information; the slot itself is cheap
    expect(checkSlot(base(), slot(at(D, "11:00"))).verdict).toBe("costly");
  });

  it("an appointment doesn't clash with itself, and its Google copy isn't counted twice", () => {
    let s = withAppt(base(), appt("a1", D, "12:00"));
    expect(checkSlot(s, { ...slot(at(D, "12:00")), ignoreId: "a1" }).conflicts).toEqual([]);
    expect(checkSlot(s, slot(at(D, "12:15"))).conflicts.map((c) => c.source)).toEqual(["appointment"]);
    s = lecture(s, "12:00", "12:45", "Dr. Test"); // the same appointment, now in the feed
    expect(checkSlot(s, slot(at(D, "12:15"))).conflicts).toHaveLength(1);
  });
});

describe("appointments in capacity and 'busy now'", () => {
  it("count once, whether or not they're in Google Calendar yet", () => {
    const only = withAppt(base(), appt("a1", D, "12:00"));
    const both = lecture(only, "12:00", "12:45", "Dr. Test");
    const c = capacityOn(effectiveCapacity(only), D);
    expect(c).toBeLessThan(4);
    expect(capacityOn(effectiveCapacity(both), D)).toBe(c);
  });

  it("is busy from leaving until back", () => {
    const s = withAppt(base(), appt("a1", D, "12:00"));
    expect(busyNow(s, at(D, "11:45"))?.title).toBe("Dr. Test");
    expect(busyNow(s, at(D, "13:10"))).toBeUndefined();
  });
});

describe("appointment reminders", () => {
  const s = withAppt(base(), appt("a1", D, "17:30"));
  const keys = (local: string, date = D) => dueReminders(s, at(date, local), new Set()).map((r) => r.key);

  it("the evening check the day before, with when to leave and the open prep", () => {
    const r = dueReminders(s, at("2026-12-13", "20:00"), new Set()).find((x) => x.key.startsWith("evening"));
    expect(r?.body).toContain("Tomorrow 17:30: Dr. Test. Leave by 17:10.");
    expect(r?.body).toContain("bring bloodwork results");
    expect(r?.dose).toBeUndefined(); // no medication listed: no Taken button
    expect(keys("19:45", "2026-12-13").some((k) => k.startsWith("evening"))).toBe(false);
  });

  it("when it's time to leave (up to 30 min early), urgent", () => {
    expect(keys("16:30").some((k) => k.startsWith("appt-leave"))).toBe(false);
    const r = dueReminders(s, at(D, "16:50"), new Set()).find((x) => x.key.startsWith("appt-leave"));
    expect(r).toMatchObject({ title: "Leave at 17:10: Dr. Test", urgent: true });
  });
});

describe("booking", () => {
  it("rejects an appointment without a known doctor", () => {
    const s = base();
    expect(
      reduce(s, { type: "upsertAppointment", appointment: appt("a1", D, "12:00", { doctorId: "nope" }) }),
    ).toBe(s);
  });

  it("ticks prep items, lists upcoming, and asks about past ones", () => {
    let s = withAppt(base(), appt("a1", D, "12:00"));
    s = withAppt(s, appt("a0", "2026-12-01", "12:00"));
    s = reduce(s, { type: "setPrepDone", appointmentId: "a1", prepId: "p1", done: true });
    expect(s.appointments?.find((a) => a.id === "a1")?.prep[0].done).toBe(true);
    expect(upcomingAppointments(s, at(D, "09:00")).map((a) => a.id)).toEqual(["a1"]);
    expect(needsFollowUp(s, at(D, "09:00")).map((a) => a.id)).toEqual(["a0"]);
  });

  it("builds a Google Calendar link with times, place and prep", () => {
    const url = new URL(googleCalendarLink(appt("a1", D, "12:00"), doc));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("dates")).toBe("20261214T100000Z/20261214T104500Z");
    expect(url.searchParams.get("text")).toBe("Dr. Test");
    expect(url.searchParams.get("location")).toBe("Clinic, Street 1");
    expect(url.searchParams.get("details")).toContain("• bring bloodwork results");
  });
});
