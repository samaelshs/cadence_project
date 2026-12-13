import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { dueReminders } from "./reminders";
import { initState, reduce, type AppState } from "./state";

// Example seed windows (Athens, UTC+2 in December): warm-up 08–10, peak 10–14,
// dip 14–16, afternoon 16–20, evening 20–23, rest 23–08.
// Routines: water 08:00, medication 08:30, screens off 23:00.
const seed = example as Seed;
const at = (local: string) => new Date(`2026-12-14T${local}:00+02:00`).toISOString();
const keys = (s: AppState, local: string, sent: string[] = []) =>
  dueReminders(s, at(local), new Set(sent)).map((r) => r.key);

describe("reminders", () => {
  it("sends nothing during quiet hours", () => {
    expect(keys(initState(seed), "02:00")).toEqual([]);
  });

  it("nudges an unticked routine after the grace period, once", () => {
    const s = initState(seed);
    expect(keys(s, "08:40")).toContain("routine:r1:2026-12-14");
    expect(keys(s, "08:40")).not.toContain("routine:r2:2026-12-14"); // 08:30 + 15 not reached
    expect(keys(s, "08:50", ["routine:r1:2026-12-14"])).not.toContain("routine:r1:2026-12-14");
  });

  it("stays quiet once the routine is ticked", () => {
    const s = reduce(initState(seed), { type: "setRoutine", id: "r1", today: "2026-12-14", done: true });
    expect(keys(s, "08:40")).not.toContain("routine:r1:2026-12-14");
  });

  it("announces the focus window with the first action", () => {
    const s = reduce(initState(seed), { type: "setRoutine", id: "r1", today: "2026-12-14", done: true });
    const r = dueReminders(
      reduce(s, { type: "setRoutine", id: "r2", today: "2026-12-14", done: true }),
      at("10:05"),
      new Set(),
    );
    const w = r.find((x) => x.key === "window:peak1:2026-12-14")!;
    expect(w.title).toMatch(/^peak starts: /);
    expect(w.body).toMatch(/^First action: /);
    expect(keys(s, "10:30")).not.toContain("window:peak1:2026-12-14"); // too late in the window
  });

  it("escalates a block that runs over (hyperfocus guard)", () => {
    // a1 is planned for 90 min.
    const s = reduce(initState(seed), { type: "startSession", stepId: "a1", instant: at("10:00") });
    expect(keys(s, "11:35")).not.toContain(`overrun0:${at("10:00")}`);
    expect(keys(s, "11:41")).toContain(`overrun0:${at("10:00")}`);
    const late = dueReminders(s, at("12:11"), new Set([`overrun0:${at("10:00")}`]));
    expect(late[0].key).toBe(`overrun1:${at("10:00")}`);
    expect(late[0].urgent).toBe(true);
  });

  it("flags chase dates and near hard deadlines in the daily slot", () => {
    const s = initState(seed); // waiting-on wo1 chase-by 2026-12-14
    expect(keys(s, "12:00")).not.toContain("chase:wo1:2026-12-14");
    expect(keys(s, "12:50")).toContain("chase:wo1:2026-12-14");

    const tomorrow = { ...s, obligations: s.obligations.map((o) =>
      o.id === "web-app" ? { ...o, deadlines: [{ kind: "official" as const, date: "2026-12-15" }] } : o) };
    expect(keys(tomorrow, "13:00")).toContain("due1:web-app:2026-12-15");
  });

  it("sends at most three at once", () => {
    const s = reduce(initState(seed), { type: "startSession", stepId: "a1", instant: at("08:00") });
    expect(dueReminders(s, at("12:50"), new Set()).length).toBeLessThanOrEqual(3);
  });
});
