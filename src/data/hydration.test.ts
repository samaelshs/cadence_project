import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { DEFAULT_HYDRATION, waterDay, waterNudge, waterToday } from "./hydration";
import { dueReminders } from "./reminders";
import { initState, reduce, type AppState } from "./state";

// Example seed: Athens (UTC+2 in December), asleep 23:00–08:00.
const seed = example as Seed;
const at = (date: string, local: string) => new Date(`${date}T${local}:00+02:00`).toISOString();
const D = "2026-12-14";
const drink = (s: AppState, local: string, ml = 250, reminderKey?: string, date = D) =>
  reduce(s, { type: "logWater", entry: { id: reminderKey ?? `w-${date}-${local}`, at: at(date, local), ml, reminderKey } });

describe("water day (starts 02:00)", () => {
  it("counts 01:30 as the previous evening", () => {
    expect(waterDay(at("2026-12-15", "01:30"), "Europe/Athens", "02:00")).toEqual({ day: D, minute: 1410 });
    expect(waterDay(at("2026-12-15", "02:00"), "Europe/Athens", "02:00")).toEqual({ day: "2026-12-15", minute: 0 });
  });

  it("sums the day's glasses and the nudge answers", () => {
    let s = drink(initState(seed), "09:00", 250, "water:a");
    s = drink(s, "13:00", 0, "water:b"); // skipped
    s = drink(s, "01:30", 500, undefined, "2026-12-15"); // late night: still the 14th
    s = drink(s, "03:00", 250, undefined, "2026-12-15"); // next water day
    const t = waterToday(s, at(D, "22:00"));
    expect(t.totalMl).toBe(750);
    expect([t.drank, t.skipped]).toEqual([1, 1]);
    expect(t.targetMl).toBe(DEFAULT_HYDRATION.targetMl);
  });
});

describe("water log actions", () => {
  it("counts a double tap once and rejects silly amounts", () => {
    const once = drink(initState(seed), "09:00", 250, "water:x");
    expect(drink(once, "09:01", 250, "water:x")).toBe(once);
    expect(drink(once, "09:05", 9000)).toBe(once);
    expect(reduce(once, { type: "removeWater", id: "water:x" }).waterLog).toEqual([]);
  });
});

describe("water nudges", () => {
  const s = initState(seed);

  it("starts an interval after waking and repeats while unanswered", () => {
    expect(waterNudge(s, at(D, "08:30"))).toBeUndefined();
    expect(waterNudge(s, at(D, "09:00"))?.key).toBe(`water:${D}:360:1`);
    expect(waterNudge(s, at(D, "10:00"))?.key).toBe(`water:${D}:360:2`);
  });

  it("restarts the interval after a glass or a skip", () => {
    const after = drink(s, "09:10", 0, `water:${D}:360:1`);
    expect(waterNudge(after, at(D, "09:30"))).toBeUndefined();
    expect(waterNudge(after, at(D, "10:10"))?.key).toBe(`water:${D}:430:1`);
  });

  it("is quiet while asleep or when turned off", () => {
    expect(waterNudge(s, at(D, "23:30"))).toBeUndefined();
    const off = reduce(s, { type: "setHydration", settings: { ...DEFAULT_HYDRATION, enabled: false } });
    expect(waterNudge(off, at(D, "12:00"))).toBeUndefined();
  });

  it("arrives silently during a focus block", () => {
    const focus = reduce(s, { type: "startSession", stepId: "a1", instant: at(D, "10:00") });
    const r = dueReminders(focus, at(D, "10:05"), new Set()).find((x) => x.water);
    expect(r?.silent).toBe(true);
    expect(r?.water).toEqual({ glassMl: 250 });
  });

  it("refuses an interval under 15 minutes", () => {
    const bad = reduce(s, { type: "setHydration", settings: { ...DEFAULT_HYDRATION, intervalMinutes: 5 } });
    expect(bad).toBe(s);
  });
});
