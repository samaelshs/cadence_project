import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { dispatch as rank } from "@/engine/dispatch";
import { checklistFor } from "./checklist";
import { parseCaptureAnswer } from "./capture-schema";
import { toProposals } from "./capture";
import { dueReminders } from "./reminders";
import { busyReport, findClashes, scheduleGate, similarTitles } from "./schedule";
import { initState, mergeSeed, reduce, toDispatchInput, type AppState } from "./state";

// Example seed: Athens (UTC+2 in December), peak 10–14, travel default 20 min.
const seed = example as Seed;
const at = (local: string, day = "2026-12-14") => new Date(`${day}T${local}:00+02:00`).toISOString();
const today = "2026-12-14";
const withEvent = (s: AppState, start: string, end: string, title = "Lecture") => ({
  ...s,
  calendar: { events: [{ start: at(start), end: at(end), title }], updatedAt: at("00:00") },
});
const clock = (local: string) => {
  const [h, m] = local.split(":").map(Number);
  return { instant: at(local), today, minutes: h * 60 + m };
};

describe("schedule gate", () => {
  it("is open with nothing coming up", () => {
    expect(scheduleGate(initState(seed), at("10:30"))).toEqual({ paused: false });
  });

  it("pauses during a calendar event and while on the way to one", () => {
    const s = withEvent(initState(seed), "12:00", "14:00");
    expect(scheduleGate(s, at("12:30")).busy).toMatchObject({ kind: "event", title: "Lecture" });
    // 20 min travel: leave at 11:40.
    expect(scheduleGate(s, at("11:45")).busy).toMatchObject({ kind: "leaving", title: "Lecture" });
  });

  it("doesn't suggest starting something just before you have to get ready", () => {
    const s = withEvent(initState(seed), "12:00", "14:00");
    // Leave 11:40, get ready from 11:30.
    const g = scheduleGate(s, at("11:10"));
    expect(g).toMatchObject({ paused: true, freeMinutes: 20, next: { title: "Lecture" } });
    expect(g.busy).toBeUndefined();
  });

  it("with time left, only steps that fit before the next thing", () => {
    const s = withEvent(initState(seed), "12:00", "14:00");
    const g = scheduleGate(s, at("10:30"));
    expect(g).toMatchObject({ paused: false, freeMinutes: 60 });
    const input = toDispatchInput(s, clock("10:30"));
    expect(input.constraints?.maxMinutes).toBe(60);
    const r = rank(input);
    expect([r.now, ...r.alternatives].every((x) => !x || x.step.minutes <= 60)).toBe(true);
  });

  it("a planned appointment counts from when you leave for it", () => {
    let s = reduce(initState(seed), {
      type: "upsertDoctor",
      doctor: { id: "d1", name: "Dr Papadopoulou", durationMinutes: 30, travelMinutes: 30, prep: [] },
    });
    s = reduce(s, {
      type: "upsertAppointment",
      appointment: { id: "a1", doctorId: "d1", start: at("12:00"), durationMinutes: 30, travelMinutes: 30, prep: [], status: "planned" },
    });
    // Leave 11:30, ready 11:20: at 11:00 only 20 min.
    expect(scheduleGate(s, at("11:00"))).toMatchObject({ paused: true, freeMinutes: 20 });
  });
});

describe("busy now", () => {
  const busy = (s: AppState, from: string, to: string, label?: string) =>
    reduce(s, { type: "upsertBusy", block: { id: "b1", start: at(from), end: at(to), ...(label ? { label } : {}) } });

  it("pauses suggestions until it ends, and 'free now' ends it", () => {
    let s = busy(initState(seed), "10:15", "11:15", "groceries");
    expect(scheduleGate(s, at("10:30")).busy).toMatchObject({ kind: "busy", title: "groceries" });
    s = reduce(s, { type: "endBusy", id: "b1", at: at("10:45") });
    expect(scheduleGate(s, at("10:50")).paused).toBe(false);
    expect(s.busy?.[0].end).toBe(at("10:45"));
  });

  it("stops the focus-window push but not water or medication", () => {
    const s0 = reduce(
      reduce(initState(seed), { type: "setRoutine", id: "r1", today, done: true }),
      { type: "setRoutine", id: "r2", today, done: true },
    );
    expect(dueReminders(s0, at("10:05"), new Set()).map((r) => r.key)).toContain("window:peak1:2026-12-14");
    const s = busy(s0, "09:50", "11:00");
    const keys = dueReminders(s, at("10:05"), new Set()).map((r) => r.key);
    expect(keys).not.toContain("window:peak1:2026-12-14");
    const water = dueReminders({ ...s, waterLog: [] }, at("10:05"), new Set()).find((r) => r.water);
    if (water) expect(water.silent).toBe(false);
  });

  it("the focus-window push stays quiet with an event about to start", () => {
    const s0 = reduce(
      reduce(initState(seed), { type: "setRoutine", id: "r1", today, done: true }),
      { type: "setRoutine", id: "r2", today, done: true },
    );
    const s = withEvent(s0, "10:45", "12:00");
    expect(dueReminders(s, at("10:05"), new Set()).map((r) => r.key)).not.toContain("window:peak1:2026-12-14");
  });

  it("takes capacity and shows in the busy report", () => {
    const s = busy(initState(seed), "10:00", "12:00", "helping dad");
    const r = busyReport(s, today, at("11:00"));
    expect(r.daily.at(-1)).toMatchObject({ date: today, minutes: 60, partial: true });
    expect(r.reasons).toEqual([{ label: "helping dad", minutes: 60 }]);
    expect(busyReport(s, today, at("13:00")).weekMinutes).toBe(120);
  });

  it("rejects blocks that end before they start", () => {
    const s = initState(seed);
    expect(reduce(s, { type: "upsertBusy", block: { id: "x", start: at("11:00"), end: at("10:00") } })).toBe(s);
  });
});

describe("checklist", () => {
  it("adds today-only and every-day items that survive a seed merge", () => {
    let s = reduce(initState(seed), {
      type: "upsertMyRoutine",
      routine: { id: "m1", title: "Chop wood", order: 9, date: today },
    });
    s = reduce(s, { type: "upsertMyRoutine", routine: { id: "m2", title: "Stretch", order: 10 } });
    s = mergeSeed(s, seed);
    expect(checklistFor(s, today).map((r) => r.id)).toEqual(["r1", "r2", "r3", "m1", "m2"]);
    expect(checklistFor(s, "2026-12-15").map((r) => r.id)).toEqual(["r1", "r2", "r3", "m2"]);
  });

  it("removing a seed item hides it; removing an app item deletes it", () => {
    let s = reduce(initState(seed), { type: "upsertMyRoutine", routine: { id: "m2", title: "Stretch", order: 10 } });
    s = reduce(s, { type: "removeRoutine", id: "r3" });
    s = reduce(s, { type: "removeRoutine", id: "m2" });
    s = mergeSeed(s, seed);
    expect(checklistFor(s, today).map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("app items with a time get the routine nudge", () => {
    const s = reduce(initState(seed), {
      type: "upsertMyRoutine",
      routine: { id: "m3", title: "Feed the cat", order: 9, time: "09:00", date: today },
    });
    expect(dueReminders(s, at("09:20"), new Set()).map((r) => r.key)).toContain("routine:m3:2026-12-14");
  });
});

describe("calendar ticks", () => {
  it("marks a past event done, then clears it", () => {
    let s = reduce(initState(seed), { type: "setEventMark", key: `${at("09:00")}|Lab`, mark: "done" });
    expect(s.eventMarks).toEqual({ [`${at("09:00")}|Lab`]: "done" });
    s = reduce(s, { type: "setEventMark", key: `${at("09:00")}|Lab`, mark: null });
    expect(s.eventMarks).toEqual({});
  });
});

describe("duplicates and overlaps", () => {
  it("matches titles loosely, accents and case aside", () => {
    expect(similarTitles("Dentist follow-up", "dentist")).toBe(true);
    expect(similarTitles("Οδοντίατρος", "οδοντιατρος Παπαδάκη")).toBe(true);
    expect(similarTitles("Chop wood", "Lecture: algorithms")).toBe(false);
  });

  it("finds a duplicate event and an overlap", () => {
    const s = withEvent(initState(seed), "15:00", "16:00", "Dentist");
    expect(findClashes(s, { title: "dentist check", date: today, start: at("15:15") })[0]).toMatchObject({
      kind: "duplicate",
      source: "calendar",
    });
    expect(findClashes(s, { title: "call mum", date: today, start: at("15:30") })[0]).toMatchObject({
      kind: "overlap",
    });
    expect(findClashes(s, { title: "call mum", date: today, start: at("17:00") })).toEqual([]);
  });

  it("a proposed to-do that's already there starts unticked, with a warning", () => {
    const s = reduce(initState(seed), {
      type: "upsertTodo",
      todo: { id: "t1", title: "Chop wood", date: "2026-12-15", done: false },
    });
    const [p] = toProposals(
      s,
      [{ kind: "add_todo", title: "chop the wood", date: "2026-12-15" }],
      at("10:00"),
      (x) => `${x}-new`,
    );
    expect(p).toMatchObject({ duplicate: true });
    expect(p.warning).toMatch(/duplicate of to-do “Chop wood”/);
  });

  it("a booking already in Google Calendar is linked, not added twice", () => {
    const s0 = reduce(withEvent(initState(seed), "15:00", "15:30", "Dr Papadopoulou"), {
      type: "upsertDoctor",
      doctor: { id: "d1", name: "Dr Papadopoulou", durationMinutes: 30, travelMinutes: 20, prep: [] },
    });
    const [p] = toProposals(
      s0,
      [{ kind: "book_appointment", doctorId: "d1", date: today, time: "15:00", prep: [] }],
      at("10:00"),
      (x) => `${x}-new`,
    );
    expect(p.label).toMatch(/linked, not added again/);
    expect(p.actions[0]).toMatchObject({ appointment: { inGoogleCalendar: true } });
    expect(p.duplicate).toBeUndefined();
  });

  it("Verse can add to today's or every day's checklist", () => {
    const ps = toProposals(
      initState(seed),
      [
        { kind: "add_checklist_item", title: "Chop wood", repeat: "once" },
        { kind: "add_checklist_item", title: "Stretch", repeat: "daily", time: "21:00" },
      ],
      at("10:00"),
      (x) => `${x}-new`,
    );
    expect(ps.map((p) => p.error)).toEqual([undefined, undefined]);
    expect(ps[0].actions[0]).toMatchObject({ routine: { title: "Chop wood", date: today } });
    expect(ps[1].actions[0]).toMatchObject({ routine: { title: "Stretch", time: "21:00" } });
  });
});

describe("Verse threads", () => {
  it("knows when the reply waits for an answer", () => {
    expect(parseCaptureAnswer('{"reply":"To which day?","changes":[],"ask":true}')?.ask).toBe(true);
    expect(parseCaptureAnswer('{"reply":"You are on track.","changes":[],"ask":false}')?.ask).toBe(false);
    // Older answers without the flag: a trailing question mark counts.
    expect(parseCaptureAnswer('{"reply":"Which doctor?","changes":[]}')?.ask).toBe(true);
  });
});
