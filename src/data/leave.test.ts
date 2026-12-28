import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { localToISO, type Appointment } from "./appointments";
import type { CalendarEvent } from "./calendar";
import {
  eventRing,
  leaveRequestUrl,
  leaveRingToSend,
  lostTicks,
  nextLeaveRing,
  testRing,
  upcomingEvents,
} from "./leave";
import { dueReminders } from "./reminders";
import { eventKey } from "./schedule";
import { initState, reduce, type Action, type AppState } from "./state";

// Example seed: Athens, sleep 23:00-08:00. January is UTC+2.
const TZ = "Europe/Athens";
const DAY = "2027-01-11"; // a Monday
const on = (d: string, hm: string) => localToISO(d, hm, TZ);
const at = (hm: string) => on(DAY, hm);
const T0 = on("2027-01-01", "12:00");

const event = (title: string, start: string, minutes = 60): CalendarEvent => ({
  title,
  start,
  end: new Date(Date.parse(start) + minutes * 60_000).toISOString(),
});
const appt = (start: string, travelMinutes: number, over: Partial<Appointment> = {}): Appointment => ({
  id: "a1",
  doctorId: "d1",
  start,
  durationMinutes: 30,
  travelMinutes,
  prep: [],
  status: "planned",
  ...over,
});
const apply = (s: AppState, ...actions: Action[]) => actions.reduce(reduce, s);

function make(o: {
  events?: CalendarEvent[];
  ticked?: CalendarEvent[];
  appts?: Appointment[];
  on?: boolean;
}) {
  return apply(
    { ...initState(example as Seed), appointments: o.appts ?? [], doctors: [] },
    { type: "setCalendar", calendar: { events: o.events ?? [], updatedAt: T0 } },
    { type: "setLeaveAlarm", on: o.on ?? true },
    ...(o.ticked ?? []).map((e): Action => ({ type: "setLeaveEvent", key: eventKey(e), on: true, at: T0 })),
  );
}
const next = (s: AppState, instant = T0) => {
  const r = nextLeaveRing(s, instant);
  return r && new Date(r.ringAt).toISOString();
};

describe("when it rings", () => {
  it("rings 10 minutes before leaving for an appointment", () => {
    const s = make({ appts: [appt(at("15:00"), 20)] });
    expect(nextLeaveRing(s, T0)).toEqual({
      ringAt: Date.parse(at("14:30")),
      leaveAt: Date.parse(at("14:40")),
    });
  });

  it("not for travel 0, nor for one that's done or cancelled", () => {
    for (const a of [
      appt(at("15:00"), 0),
      appt(at("15:00"), 20, { status: "done" }),
      appt(at("15:00"), 20, { status: "cancelled" }),
    ])
      expect(next(make({ appts: [a] }))).toBeUndefined();
  });

  it("rings for a ticked event with the general travel setting, not for an unticked one", () => {
    const e = event("Exam", at("15:00"));
    expect(next(make({ events: [e] }))).toBeUndefined();
    const s = make({ events: [e], ticked: [e] });
    expect(next(s)).toBe(at("14:30"));
    expect(next(reduce(s, { type: "setTravelMinutes", minutes: 40 }))).toBe(at("14:10"));
    expect(next(reduce(s, { type: "setTravelMinutes", minutes: 0 }))).toBe(at("14:50")); // ticked by hand
  });

  it("tells apart events with the same title", () => {
    const online = event("Algorithms", on("2027-01-08", "12:00"));
    const onSite = event("Algorithms", at("12:00"));
    expect(next(make({ events: [online, onSite], ticked: [onSite] }))).toBe(at("11:30"));
  });

  it("loses the tick when the event moves, and says so", () => {
    const e = event("Viva | group 2", at("12:00"));
    const s = reduce(make({ events: [e], ticked: [e] }), {
      type: "setCalendar",
      calendar: { events: [event(e.title, at("13:00"))], updatedAt: T0 },
    });
    expect(next(s)).toBeUndefined();
    expect(lostTicks(s, T0)).toEqual([{ key: eventKey(e), start: e.start, title: e.title }]);
    expect(lostTicks(s, at("12:30"))).toEqual([]); // over: no longer worth mentioning
  });

  it("uses only the appointment for a ticked event within 10 minutes of it", () => {
    const run = (hm: string, travel: number) => {
      const e = event("Doctor", at(hm));
      const s = make({ events: [e], ticked: [e], appts: [appt(at("15:00"), travel)] });
      return { ring: next(s), after: next(s, at("14:16")), event: eventRing(s, e) };
    };
    expect(run("15:10", 35)).toEqual({ ring: at("14:15"), after: undefined, event: "appointment" });
    expect(run("14:50", 35).ring).toBe(at("14:15"));
    expect(run("15:11", 35)).toMatchObject({ ring: at("14:15"), after: at("14:41") });
    // The appointment doesn't ring (online), so the ticked event does.
    expect(run("15:00", 0).ring).toBe(at("14:30"));
  });

  it("rings during quiet hours, a session, a busy block and another event", () => {
    const exam = event("Exam", at("09:00"));
    const quiet = make({ events: [exam], ticked: [exam] });
    expect(next(quiet, at("07:45"))).toBe(at("08:30"));
    expect(leaveRingToSend(quiet, at("07:45"))).toBeDefined();
    expect(dueReminders(quiet, at("07:45"), new Set())).toEqual([]);

    const viva = event("Viva", at("13:00"));
    const s = apply(
      make({ events: [event("Lecture", at("11:00"), 120), viva], ticked: [viva] }),
      { type: "startSession", stepId: "a1", instant: at("11:30") },
      { type: "upsertBusy", block: { id: "b", start: at("11:30"), end: at("13:00") } },
    );
    expect(next(s, at("12:00"))).toBe(at("12:30"));
  });

  it("gives only the earliest ring, then the one after it, strictly in the future", () => {
    const e = event("Exam", at("12:00"));
    const s = make({ events: [e], ticked: [e], appts: [appt(at("15:00"), 20)] });
    expect(next(s, at("11:29"))).toBe(at("11:30"));
    expect(next(s, at("11:30"))).toBe(at("14:30"));
    expect(next(s, at("14:30"))).toBeUndefined();
  });

  it("is on a full minute", () => {
    const s = make({ appts: [appt(new Date(Date.parse(at("15:00")) + 45_000).toISOString(), 20)] });
    expect(next(s)).toBe(at("14:30"));
  });

  it("ignores all-day events and counts an event from two feeds once", () => {
    const allDay: CalendarEvent = { title: "Holiday", start: DAY, end: "2027-01-12", allDay: true };
    const e = event("Exam", at("12:00"));
    const s = make({ events: [allDay, e, { ...e }] });
    expect(upcomingEvents(s, T0)).toEqual([e]);
    expect(reduce(s, { type: "setLeaveEvent", key: eventKey(allDay), on: true, at: T0 })).toBe(s);
  });
});

describe("when it's sent", () => {
  const s = make({ appts: [appt(at("15:00"), 20)] });

  it("from 60 minutes ahead until it has rung", () => {
    const sent = (instant: string) => !!leaveRingToSend(s, instant);
    expect(sent(new Date(Date.parse(at("13:30")) - 1000).toISOString())).toBe(false);
    expect(["13:30", "13:45", "14:15", "14:29"].map((t) => sent(at(t)))).toEqual([true, true, true, true]);
    expect(sent(at("14:30"))).toBe(false);
  });

  it("only with the setting on, which is off by default", () => {
    expect(initState(example as Seed).leaveAlarm).toBeUndefined();
    expect(leaveRingToSend({ ...s, leaveAlarm: undefined }, at("14:00"))).toBeUndefined();
    expect(leaveRingToSend(reduce(s, { type: "setLeaveAlarm", on: false }), at("14:00"))).toBeUndefined();
  });
});

describe("the request", () => {
  const webhook = new URL("https://trigger.macrodroid.com/dev-id/cadence");
  const query = (url: string) => Object.fromEntries(new URL(url).searchParams);

  it("goes to the leave macro with exactly the agreed fields", () => {
    const ring = nextLeaveRing(make({ appts: [appt(at("09:05"), 20)] }), T0)!;
    const url = leaveRequestUrl(webhook, ring, Date.parse(at("08:00")) + 5000, TZ);
    expect(new URL(url).origin + new URL(url).pathname).toBe(
      "https://trigger.macrodroid.com/dev-id/cadence-leave",
    );
    expect(query(url)).toEqual({
      leaveRingAt: String(Date.parse(at("08:35")) / 1000),
      leaveHour: "8",
      leaveMinute: "35",
      leaveInMinutes: "34", // whole minutes only
      leaveLabel: "Leave at 08:45",
    });
    expect(url).not.toContain("+");
    expect(webhook.pathname).toBe("/dev-id/cadence");
    expect(query(leaveRequestUrl(webhook, ring, ring.ringAt - 5000, TZ)).leaveInMinutes).toBe("1");
  });

  it("holds no name, title or place", () => {
    const e = event("Secretexam", at("12:00"));
    const s: AppState = {
      ...make({ events: [e], ticked: [e], appts: [appt(at("15:00"), 20, { notes: "Secretnote" })] }),
      doctors: [
        {
          id: "d1",
          name: "Secretdoc",
          location: "Secretplace",
          durationMinutes: 30,
          travelMinutes: 20,
          prep: [],
        },
      ],
    };
    for (const t of [T0, at("12:00")])
      expect(leaveRequestUrl(webhook, nextLeaveRing(s, t)!, Date.parse(t), TZ)).not.toMatch(/secret/i);
  });

  it("is right on the days the clocks change", () => {
    // Athens: 28 March 2027 03:00 → 04:00; 31 October 2027 04:00 → 03:00.
    for (const [date, utc] of [
      ["2027-03-28", "2027-03-28T05:30:00.000Z"],
      ["2027-10-31", "2027-10-31T06:30:00.000Z"],
    ]) {
      const e = event("Exam", on(date, "09:00"));
      const ring = nextLeaveRing(make({ events: [e], ticked: [e] }), T0)!;
      expect(new Date(ring.ringAt).toISOString()).toBe(utc);
      expect(query(leaveRequestUrl(webhook, ring, ring.ringAt - 60_000, TZ))).toMatchObject({
        leaveHour: "8",
        leaveMinute: "30",
        leaveLabel: "Leave at 08:40",
      });
    }
    // Leaving across the change: 04:10 minus 30 minutes is 02:40, not 03:40.
    const early = event("Flight", on("2027-03-28", "04:10"));
    const ring = nextLeaveRing(make({ events: [early], ticked: [early] }), T0)!;
    expect(query(leaveRequestUrl(webhook, ring, ring.ringAt - 60_000, TZ))).toMatchObject({
      leaveHour: "2",
      leaveMinute: "40",
      leaveLabel: "Leave at 02:50",
    });
  });

  it("a test rings on the minute, about 3 minutes ahead", () => {
    const now = Date.parse(at("12:00")) + 20_000;
    expect(new Date(testRing(new Date(now).toISOString()).ringAt).toISOString()).toBe(at("12:03"));
  });
});

describe("the actions", () => {
  const e = event("Exam", at("12:00"));
  const key = eventKey(e);

  it("give the same result when replayed", () => {
    const s = make({ events: [e], on: false });
    for (const a of [
      { type: "setLeaveAlarm", on: true },
      { type: "setLeaveEvent", key, on: true, at: T0 },
    ] satisfies Action[]) {
      const once = reduce(s, a);
      expect(once).not.toEqual(s);
      expect(reduce(once, a)).toEqual(once);
    }
    const ticked = make({ events: [e], ticked: [e] });
    const off: Action = { type: "setLeaveEvent", key, on: false, at: T0 };
    expect(reduce(ticked, off).leaveEvents).toEqual([]);
    expect(reduce(reduce(ticked, off), off)).toEqual(reduce(ticked, off));
  });

  it("drop ticks 60 days old, but not a near one when ticking something far ahead", () => {
    const old = event("Old", on("2026-10-01", "12:00"));
    const far = event("Far", on("2027-03-29", "12:00")); // more than 60 days after the exam
    const s = apply(
      make({}),
      { type: "setLeaveEvent", key: eventKey(old), on: true, at: on("2026-09-30", "12:00") },
      { type: "setLeaveEvent", key, on: true, at: T0 },
      { type: "setLeaveEvent", key: eventKey(far), on: true, at: T0 },
    );
    expect(s.leaveEvents).toEqual([key, eventKey(far)]);
  });
});

describe("the push for ticked events", () => {
  const e = event("Exam", at("15:00"));
  const pushes = (s: AppState, hm: string, sent: string[] = []) =>
    dueReminders(s, at(hm), new Set(sent)).filter((r) => /leave:/.test(r.key));

  it("comes with the appointment push's timing, once", () => {
    const s = make({ events: [e], ticked: [e] });
    expect(pushes(s, "14:09")).toEqual([]);
    const [push] = pushes(s, "14:10");
    expect(push).toMatchObject({ title: "Leave at 14:40: Exam", body: "Starts at 15:00.", urgent: true });
    expect(pushes(s, "14:45")).toHaveLength(1);
    expect(pushes(s, "14:46")).toEqual([]);
    expect(pushes(s, "14:30", [push.key])).toEqual([]);
  });

  it("not when unticked or while the setting is off", () => {
    expect(pushes(make({ events: [e] }), "14:15")).toEqual([]);
    expect(pushes(make({ events: [e], ticked: [e], on: false }), "14:15")).toEqual([]);
  });

  it("only one for an event that duplicates an appointment, also with travel 0", () => {
    for (const [travel, hm] of [
      [20, "14:15"],
      [0, "14:40"],
    ] as const) {
      const s = make({ events: [e], ticked: [e], appts: [appt(at("15:00"), travel)] });
      expect(pushes(s, hm).map((r) => r.key)).toEqual([`appt-leave:a1:${at("15:00")}`]);
    }
  });

  it("leaves the appointment push alone when the setting is off", () => {
    expect(pushes(make({ appts: [appt(at("15:00"), 20)], on: false }), "14:15")).toHaveLength(1);
  });
});
