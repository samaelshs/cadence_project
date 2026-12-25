import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { localToISO } from "./appointments";
import { buildCard } from "./card";
import { dueDoses, lastTaken, medsForDay, trackedOn, type Medication } from "./meds";
import { dueReminders } from "./reminders";
import { initState, reduce, type AppState } from "./state";

// Example seed: Athens. 2026-12-14 is a Monday.
const seed = example as Seed;
const at = (d: string, hm: string) => localToISO(d, hm, "Europe/Athens");
const MON = "2026-12-14";
const med = (id: string, extra: Partial<Medication> = {}): Medication => ({
  id,
  name: `Med ${id}`,
  ...extra,
});
const add = (s: AppState, m: Medication) => reduce(s, { type: "upsertMedication", medication: m });
const take = (s: AppState, ids: string[], date: string, when: string | null) =>
  reduce(s, { type: "setDoses", ids, date, at: when });

function world() {
  let s = initState(seed);
  s = add(s, med("ladose", { name: "Ladose", time: "11:30", strict: true }));
  s = add(s, med("omega", { name: "Omega-3", dose: "1 capsule", time: "11:30", strict: true }));
  s = add(s, med("mj", { name: "Mounjaro", time: "10:00", days: [1], strict: true }));
  s = add(s, med("vitd", { name: "Vitamin D", optional: true }));
  return s;
}

describe("medication", () => {
  it("validates and refuses bad input", () => {
    const s = initState(seed);
    expect(add(s, med("x", { name: " " }))).toBe(s);
    expect(add(s, med("x", { time: "7:00" }))).toBe(s);
    expect(add(s, med("x", { days: [] }))).toBe(s);
    expect(add(s, med("x", { repeatMinutes: 5 }))).toBe(s);
    expect(add(s, med("x", { strict: true }))).toBe(s); // on time, but no time given
    // All seven days means "every day".
    expect(add(s, med("x", { days: [0, 1, 2, 3, 4, 5, 6] })).medications?.[0].days).toBeUndefined();
  });

  it("keeps the first time a dose was taken, and can undo", () => {
    let s = world();
    s = take(s, ["ladose"], MON, at(MON, "11:40"));
    const again = take(s, ["ladose"], MON, at(MON, "12:10"));
    expect(again).toBe(s); // a double tap changes nothing
    expect(lastTaken(s, "ladose")).toBe(at(MON, "11:40"));
    expect(take(s, ["unknown"], MON, at(MON, "12:00"))).toBe(s);
    expect(take(s, ["ladose"], MON, null).doseLog?.[MON]?.ladose).toBeUndefined();
  });

  it("lists today's doses; optional ones don't count", () => {
    const s = take(world(), ["vitd", "omega"], MON, at(MON, "12:00"));
    const d = medsForDay(s, MON);
    expect(d.items.map((x) => x.med.id)).toEqual(["mj", "ladose", "omega", "vitd"]);
    expect([d.taken, d.required]).toEqual([1, 3]);
    expect(medsForDay(s, "2026-12-15").items.map((x) => x.med.id)).not.toContain("mj"); // Mondays only
  });

  it("days before a medication was added are not tracked, not missed", () => {
    const m = med("new", { since: MON });
    expect(trackedOn(m, "2026-12-13")).toBe(false);
    expect(trackedOn(m, MON)).toBe(true);
    expect(trackedOn(med("old"), "2026-12-01")).toBe(true);
  });

  it("groups doses by time and counts repeats until taken or given up", () => {
    const s = world();
    expect(dueDoses(s, MON, 11 * 60 + 29)).toHaveLength(1); // only Mounjaro (10:00)
    const g = dueDoses(s, MON, 12 * 60 + 45).find((x) => x.time === "11:30")!;
    expect(g.meds.map((m) => m.id)).toEqual(["ladose", "omega"]);
    expect(g.round).toBe(1);
    expect(dueDoses(s, MON, 17 * 60 + 30).find((x) => x.time === "11:30")).toBeUndefined(); // 6 h later
    const half = take(s, ["ladose"], MON, at(MON, "12:00"));
    expect(
      dueDoses(half, MON, 12 * 60 + 45)
        .find((x) => x.time === "11:30")!
        .meds.map((m) => m.id),
    ).toEqual(["omega"]);
  });

  it("reminds at the time, again every hour, urgently, and first in the tick", () => {
    const s = world();
    const at1130 = dueReminders(s, at(MON, "11:30"), new Set());
    // Mounjaro (10:00) is also still pending: one notification per time slot.
    expect(at1130.map((r) => r.key).slice(0, 2)).toEqual([`med:${MON}:10:00:1`, `med:${MON}:11:30:0`]);
    expect(at1130[1]).toMatchObject({
      key: `med:${MON}:11:30:0`,
      title: "Medication: Ladose, Omega-3 (1 capsule)",
      dose: { ids: ["ladose", "omega"], date: MON },
      tag: `med:${MON}:11:30`,
    });
    const sent = new Set(dueReminders(s, at(MON, "11:30"), new Set()).map((r) => r.key));
    expect(dueReminders(s, at(MON, "11:45"), sent).some((r) => r.key.startsWith(`med:${MON}:11:30`))).toBe(
      false,
    );
    const later = dueReminders(s, at(MON, "12:30"), sent).find((r) => r.key === `med:${MON}:11:30:1`);
    expect(later).toMatchObject({ title: "Still not taken: Ladose, Omega-3 (1 capsule)", urgent: true });
    const done = take(s, ["ladose", "omega"], MON, at(MON, "12:00"));
    expect(dueReminders(done, at(MON, "12:30"), sent).some((r) => r.key.startsWith(`med:${MON}:11:30`))).toBe(
      false,
    );
  });

  it("mentions a weekly dose on the card the day before; optional ones never remind", () => {
    const s = world();
    expect(buildCard(s, at("2026-12-13", "10:00"))?.body).toContain("Mounjaro tomorrow");
    expect(buildCard(s, at(MON, "10:00"))?.body).not.toContain("tomorrow");
    for (const hm of ["15:00", "20:00"])
      expect(dueReminders(s, at(MON, hm), new Set()).some((r) => /Vitamin D/.test(r.title + r.body))).toBe(
        false,
      );
  });
});
