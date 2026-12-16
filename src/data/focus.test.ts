import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { currentWindow, parseClock } from "@/engine/time";
import { focusDay, liveWindows } from "./focus";
import { dueReminders } from "./reminders";
import { initState, reduce, toDispatchInput, type AppState } from "./state";
import { dispatch as rank } from "@/engine/dispatch";

// Example seed: Athens (UTC+2), sleep ("rest") 23:00–08:00, peak1 / dip / peak2 ids.
const seed = example as Seed;
const day = "2026-12-14";
const at = (local: string, d = day) => new Date(`${d}T${local}:00+02:00`).toISOString();
const concerta = (s: AppState, extra = {}) =>
  reduce(s, {
    type: "upsertMedication",
    medication: { id: "c", name: "Concerta", dose: "54 mg", focusAnchor: true, ...extra },
  });
const take = (s: AppState, local: string) =>
  reduce(s, { type: "setDoses", ids: ["c"], date: day, at: at(local) });
const windowAt = (s: AppState, local: string, d = day) =>
  currentWindow(liveWindows(s, at(local, d)), parseClock(local));

describe("focus peaks timed from Concerta", () => {
  it("without a focus medication, the seed's windows stay", () => {
    const s = initState(seed);
    expect(liveWindows(s, at("12:00"))).toBe(s.settings.windows);
  });

  it("assumes noon until it's logged: kicking in, then peak 1 at 12:40", () => {
    const s = concerta(initState(seed));
    expect(windowAt(s, "12:10")).toMatchObject({ id: "kick", allowed: [], awake: true });
    expect(windowAt(s, "12:45")?.id).toBe("peak1");
    expect(windowAt(s, "11:00")?.id).toBe("pre");
    // 12:40 + 4.5 h = 17:10 dip, 18:40 peak 2.
    expect(windowAt(s, "17:30")?.id).toBe("dip");
    expect(windowAt(s, "19:00")?.id).toBe("peak2");
  });

  it("moves when the dose is logged, and again when the time is corrected", () => {
    let s = take(concerta(initState(seed)), "13:30");
    expect(focusDay(s, at("14:00"))?.peakAt).toBe(at("14:10"));
    expect(windowAt(s, "13:50")?.id).toBe("kick");
    s = reduce(s, { type: "setDoseTime", id: "c", date: day, at: at("12:50") });
    expect(focusDay(s, at("14:00"))?.peakAt).toBe(at("13:30"));
    expect(windowAt(s, "13:50")?.id).toBe("peak1");
  });

  it("nothing is suggested while it kicks in, but reminders still go out", () => {
    const s = take(concerta(initState(seed)), "11:00");
    const r = rank(toDispatchInput(s, { instant: at("11:20"), today: day, minutes: parseClock("11:20") }));
    expect(r.now).toBeUndefined();
    // Not quiet hours: the routine nudge (water 08:00 is long past its give-up, so use a fresh one).
    const s2 = reduce(s, { type: "upsertMyRoutine", routine: { id: "x", title: "Breakfast", order: 9, time: "11:00" } });
    expect(dueReminders(s2, at("11:20"), new Set()).map((x) => x.key)).toContain(`routine:x:${day}`);
  });

  it("screens off is soft: a short overrun ends at screens off, a long one pushes it", () => {
    // Dose 13:00 → peak 2 would end 13:00+40+270+90+270 = 00:10 (seed sleep 23:00): 70 min past → pushed.
    let s = take(concerta(initState(seed)), "13:00");
    expect(windowAt(s, "23:30")?.id).toBe("peak2");
    expect(windowAt(s, "00:20", "2026-12-15")?.id).toBe("off");
    // Dose 12:00 → ends 23:10, 10 min past → stops at 23:00.
    s = take(concerta(initState(seed)), "12:00");
    expect(windowAt(s, "23:05")?.id).toBe("off");
    expect(windowAt(s, "22:55")?.id).toBe("peak2");
  });

  it("nudges when it isn't logged, then asks if it was forgotten, and stops once taken", () => {
    const s = concerta(initState(seed));
    const first = dueReminders(s, at("12:05"), new Set()).find((r) => r.key.startsWith("focus-dose"));
    expect(first).toMatchObject({ key: `focus-dose:${day}:0`, title: "Time for your Concerta", dose: { ids: ["c"] } });
    const second = dueReminders(s, at("12:50"), new Set([first!.key])).find((r) => r.key.startsWith("focus-dose"));
    expect(second).toMatchObject({ title: "Did you forget your Concerta?", urgent: true });
    expect(dueReminders(take(s, "12:40"), at("12:50"), new Set()).some((r) => r.key.startsWith("focus-dose"))).toBe(false);
    expect(dueReminders(s, at("15:30"), new Set()).some((r) => r.key.startsWith("focus-dose"))).toBe(false);
  });

  it("the peak-1 push follows the dose", () => {
    let s = take(concerta(initState(seed)), "13:00");
    s = reduce(reduce(s, { type: "setRoutine", id: "r1", today: day, done: true }), { type: "setRoutine", id: "r2", today: day, done: true });
    expect(dueReminders(s, at("10:05"), new Set()).map((r) => r.key)).not.toContain(`window:peak1:${day}`);
    expect(dueReminders(s, at("13:45"), new Set()).map((r) => r.key)).toContain(`window:peak1:${day}`);
  });

  it("only one medication times the peaks", () => {
    let s = concerta(initState(seed));
    s = reduce(s, { type: "upsertMedication", medication: { id: "o", name: "Other", focusAnchor: true } });
    expect(s.medications?.filter((m) => m.focusAnchor).map((m) => m.id)).toEqual(["o"]);
  });
});
