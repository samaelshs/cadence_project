import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { localToISO } from "./appointments";
import { captureContext, toProposals } from "./capture";
import { dueReminders } from "./reminders";
import { initState, reduce, type AppState } from "./state";
import { todoBuckets, todoDigestMinutes, type Todo } from "./todos";

// Example seed: Athens, first focus window starts 10:00. 2026-12-14 is a Monday.
const seed = example as Seed;
const TZ = "Europe/Athens";
const at = (d: string, hm: string) => localToISO(d, hm, TZ);
const todo = (id: string, date: string, extra: Partial<Todo> = {}): Todo => ({
  id,
  title: `Task ${id}`,
  date,
  done: false,
  ...extra,
});
const add = (s: AppState, t: Todo) => reduce(s, { type: "upsertTodo", todo: t });

describe("to-dos", () => {
  it("validates, ticks and deletes", () => {
    const s = initState(seed);
    expect(add(s, todo("t1", "not a date"))).toBe(s);
    expect(add(s, todo("t1", "2026-12-14", { time: "25:00" }))).toBe(s);
    let x = add(s, todo("t1", "2026-12-14"));
    x = reduce(x, { type: "setTodoDone", id: "t1", done: true });
    expect(x.todos?.[0].done).toBe(true);
    expect(reduce(x, { type: "deleteTodo", id: "t1" }).todos).toEqual([]);
  });

  it("sorts into overdue, today and upcoming", () => {
    let s = initState(seed);
    for (const t of [
      todo("a", "2026-12-12"),
      todo("b", "2026-12-14", { time: "15:00" }),
      todo("c", "2026-12-14"),
      todo("d", "2026-12-16"),
      todo("e", "2027-03-01"),
      todo("f", "2026-12-14", { done: true }),
    ])
      s = add(s, t);
    const b = todoBuckets(s, "2026-12-14", "2026-12-21");
    expect(b.overdue.map((t) => t.id)).toEqual(["a"]);
    expect(b.today.map((t) => t.id)).toEqual(["b", "c"]);
    expect(b.upcoming.map((t) => t.id)).toEqual(["d"]);
    expect(b.later).toBe(1);
    expect(b.doneToday).toBe(1);
  });

  it("reminds timed ones at their time, and untimed ones in one digest when work starts", () => {
    let s = initState(seed);
    s = add(s, todo("call", "2026-12-14", { time: "15:00", title: "Call nutritionist" }));
    s = add(s, todo("rent", "2026-12-14", { title: "Pay rent" }));
    s = add(s, todo("old", "2026-12-12", { title: "Return book" }));
    expect(todoDigestMinutes(s)).toBe(600);
    const keys = (hm: string) => dueReminders(s, at("2026-12-14", hm), new Set()).map((r) => r.key);
    expect(keys("09:50").some((k) => k.startsWith("todo"))).toBe(false);
    const digest = dueReminders(s, at("2026-12-14", "10:05"), new Set()).find(
      (r) => r.key === "todos:2026-12-14",
    );
    expect(digest).toMatchObject({ title: "2 to-dos today", body: "Pay rent · Return book (1 overdue)" });
    const call = dueReminders(s, at("2026-12-14", "15:00"), new Set()).find((r) =>
      r.key.startsWith("todo:call"),
    );
    expect(call).toMatchObject({ title: "To-do: Call nutritionist", urgent: true });
    expect(keys("16:30").some((k) => k.startsWith("todo:call"))).toBe(false);
  });
});

describe("capture: to-dos and a new doctor in one note", () => {
  const NOW = at("2026-12-13", "20:00");
  let n = 0;
  const id = (p: string) => `${p}-x${++n}`;

  it("adds the dentist, books with them by name, and adds the call as a to-do", () => {
    const s = initState(seed);
    const ps = toProposals(
      s,
      [
        { kind: "add_doctor", name: "Dentist", role: null, durationMinutes: 45, travelMinutes: 20, prep: [] },
        {
          kind: "book_appointment",
          doctorId: "dentist",
          date: "2026-12-16",
          time: "13:00",
          durationMinutes: null,
          prep: [],
          notes: null,
        },
        {
          kind: "add_todo",
          title: "Call nutritionist to reschedule",
          date: "2026-12-14",
          time: null,
          notes: null,
          appointmentId: null,
        },
      ],
      NOW,
      id,
    );
    expect(ps.map((p) => p.error)).toEqual([undefined, undefined, undefined]);
    expect(ps[1].label).toMatch(/^Book Dentist, Wed 16 Dec, 13:00/);
    expect(ps[2].label).toBe("To-do 2026-12-14: Call nutritionist to reschedule");
    const after = ps.flatMap((p) => p.actions).reduce(reduce, s);
    expect(after.appointments?.[0].doctorId).toBe(after.doctors?.[0].id);
    expect(after.todos?.[0]).toMatchObject({ date: "2026-12-14", done: false });
    expect(captureContext(after, NOW)).toContain("| 2026-12-14 |  | Call nutritionist to reschedule");
  });

  it("booking without the new doctor ticked can't be applied", () => {
    const ps = toProposals(
      initState(seed),
      [
        {
          kind: "book_appointment",
          doctorId: "Dentist",
          date: "2026-12-16",
          time: "13:00",
          durationMinutes: null,
          prep: [],
          notes: null,
        },
      ],
      NOW,
      id,
    );
    expect(ps[0].error).toBe("unknown doctor");
  });
});
