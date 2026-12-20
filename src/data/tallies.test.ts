import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { initState, reduce, type Action, type AppState } from "./state";
import { isOver, latestToday, tallyDay, talliesToday, tallyReport, tallyWeek, type Tally } from "./tallies";
import { weeklyReview } from "./weekly";

// Example seed: Athens (UTC+2 in December). Water day starts at 02:00.
// Week under review: Monday 2026-12-14 to Sunday 2026-12-20.
const seed = example as Seed;
const at = (date: string, local: string) => new Date(`${date}T${local}:00+02:00`).toISOString();

const monster: Tally = {
  id: "monster",
  name: "Monster",
  dailyLimit: 1,
  createdAt: at("2026-12-01", "10:00"),
};
const sugar: Tally = { id: "sugar", name: "Sugar", streakAt: 3, createdAt: at("2026-12-01", "10:00") };

const base = () =>
  [monster, sugar].reduce((s, tally) => reduce(s, { type: "upsertTally", tally }), initState(seed));

let n = 0;
const tap = (s: AppState, tallyId: string, date: string, local: string, id = `e${++n}`) =>
  reduce(s, { type: "logTally", entry: { id, tallyId, at: at(date, local) } });
const now = (s: AppState, date: string, local: string, id: string) =>
  talliesToday(s, at(date, local)).find((t) => t.tally.id === id)!;

describe("tally day (starts with the water day, 02:00)", () => {
  it("counts 01:30 for the previous day and starts a new day at 02:00", () => {
    const s = base();
    expect(tallyDay(s, at("2026-12-15", "01:30"))).toBe("2026-12-14");
    expect(tallyDay(s, at("2026-12-15", "02:00"))).toBe("2026-12-15");
    const late = tap(tap(s, "monster", "2026-12-14", "21:00"), "monster", "2026-12-15", "01:30");
    expect(now(late, "2026-12-15", "01:45", "monster").count).toBe(2);
    expect(now(late, "2026-12-15", "02:00", "monster").count).toBe(0);
  });
});

describe("over the limit", () => {
  it("is neutral at the limit and over at limit + 1; never over without a limit", () => {
    expect(isOver(1, 1)).toBe(false);
    expect(isOver(2, 1)).toBe(true);
    expect(isOver(0, 0)).toBe(false);
    expect(isOver(1, 0)).toBe(true);
    expect(isOver(99, undefined)).toBe(false);

    let s = tap(base(), "monster", "2026-12-14", "09:00");
    expect(now(s, "2026-12-14", "10:00", "monster").over).toBe(false);
    s = tap(s, "monster", "2026-12-14", "15:00");
    expect(now(s, "2026-12-14", "16:00", "monster")).toMatchObject({ count: 2, over: true });
  });
});

describe("streaks", () => {
  // Sugar on Sat 12, Sun 13 (at 01:00 on the 14th: still Sunday), Mon 14.
  const s = ["2026-12-12 20:00", "2026-12-14 01:00", "2026-12-14 12:00"].reduce((acc, x) => {
    const [d, t] = x.split(" ");
    return tap(acc, "sugar", d, t);
  }, base());

  it("counts across day boundaries and flags the threshold", () => {
    expect(now(s, "2026-12-14", "18:00", "sugar")).toMatchObject({ count: 1, streak: 3, streakHit: true });
  });

  it("still counts through yesterday while today has none, and breaks after a day at zero", () => {
    expect(now(s, "2026-12-15", "09:00", "sugar")).toMatchObject({ count: 0, streak: 3, streakHit: true });
    expect(now(s, "2026-12-16", "09:00", "sugar")).toMatchObject({ streak: 0, streakHit: false });
    const again = tap(s, "sugar", "2026-12-16", "10:00");
    expect(now(again, "2026-12-16", "11:00", "sugar").streak).toBe(1);
  });

  it("counts the days before Monday in the week's longest streak", () => {
    const sugarWeek = tallyWeek(s, "2026-12-14", at("2026-12-20", "16:00")).find(
      (r) => r.tally.id === "sugar",
    )!;
    expect(sugarWeek.longestStreak).toEqual({ days: 3, from: "2026-12-12", to: "2026-12-14", hit: true });
    // The week before sees the run up to its Sunday only.
    const before = tallyWeek(s, "2026-12-07", at("2026-12-20", "16:00")).find((r) => r.tally.id === "sugar")!;
    expect(before.longestStreak).toEqual({ days: 2, from: "2026-12-12", to: "2026-12-13", hit: false });
  });
});

describe("undo", () => {
  it("removes only today's latest entry of that tally", () => {
    let s = tap(base(), "monster", "2026-12-13", "22:00", "old");
    s = tap(s, "monster", "2026-12-14", "09:00", "first");
    s = tap(s, "monster", "2026-12-14", "13:00", "latest");
    s = tap(s, "sugar", "2026-12-14", "14:00", "other");
    const id = latestToday(s, "monster", at("2026-12-14", "15:00"));
    expect(id).toBe("latest");
    s = reduce(s, { type: "removeTallyEntry", id: id! });
    expect(s.tallyLog!.map((e) => e.id)).toEqual(["old", "first", "other"]);
    // A new day with nothing yet: nothing to undo (yesterday's entries stay).
    expect(latestToday(s, "monster", at("2026-12-15", "09:00"))).toBeUndefined();
  });
});

describe("tally actions", () => {
  it("counts a replayed logTally once", () => {
    const a: Action = {
      type: "logTally",
      entry: { id: "uuid-1", tallyId: "monster", at: at("2026-12-14", "09:00") },
    };
    const once = reduce(base(), a);
    expect(reduce(once, a)).toBe(once);
    expect(once.tallyLog).toHaveLength(1);
  });

  it("ignores entries for a tally that doesn't exist", () => {
    const s = base();
    expect(tap(s, "nope", "2026-12-14", "09:00")).toBe(s);
  });

  it("renames in place, keeps createdAt, and rejects bad rules", () => {
    const s = reduce(base(), {
      type: "upsertTally",
      tally: {
        ...monster,
        name: "  Energy drink ",
        dailyLimit: undefined,
        createdAt: at("2026-12-14", "10:00"),
      },
    });
    expect(s.tallies!.map((t) => t.name)).toEqual(["Energy drink", "Sugar"]);
    expect(s.tallies![0]).toEqual({ id: "monster", name: "Energy drink", createdAt: monster.createdAt });
    expect(reduce(s, { type: "upsertTally", tally: { ...sugar, streakAt: 1 } })).toBe(s);
    expect(reduce(s, { type: "upsertTally", tally: { ...sugar, dailyLimit: 1.5 } })).toBe(s);
    expect(reduce(s, { type: "upsertTally", tally: { ...sugar, name: " " } })).toBe(s);
  });

  it("reorders, keeping tallies the order doesn't name at the end", () => {
    let s = reduce(base(), { type: "upsertTally", tally: { ...sugar, id: "salt", name: "Salt" } });
    s = reduce(s, { type: "reorderTallies", ids: ["sugar", "ghost", "monster"] });
    expect(s.tallies!.map((t) => t.id)).toEqual(["sugar", "monster", "salt"]);
  });

  it("removing a tally removes its entries", () => {
    let s = tap(tap(base(), "monster", "2026-12-14", "09:00"), "sugar", "2026-12-14", "10:00");
    s = reduce(s, { type: "removeTally", id: "monster" });
    expect(s.tallies!.map((t) => t.id)).toEqual(["sugar"]);
    expect(s.tallyLog!.map((e) => e.tallyId)).toEqual(["sugar"]);
  });
});

describe("weekly figures", () => {
  it("leaves the section out with no tallies or no entries that week", () => {
    expect(tallyWeek(initState(seed), "2026-12-14", at("2026-12-20", "16:00"))).toEqual([]);
    expect(tallyWeek(base(), "2026-12-14", at("2026-12-20", "16:00"))).toEqual([]);
  });

  it("gives the total, the count per day and the days over the limit", () => {
    let s = tap(base(), "monster", "2026-12-14", "09:00");
    s = tap(s, "monster", "2026-12-16", "09:00");
    s = tap(s, "monster", "2026-12-16", "17:00");
    s = tap(s, "monster", "2026-12-21", "01:00"); // Sunday night, after midnight: still the 20th
    s = tap(s, "monster", "2026-12-21", "09:00"); // next week
    const r = weeklyReview(s, "2026-12-14", "2026-12-20", at("2026-12-20", "16:00")).tallies;
    // Read on Monday, once the whole week (including Sunday night) is in.
    const m = tallyWeek(s, "2026-12-14", at("2026-12-21", "12:00")).find((x) => x.tally.id === "monster")!;
    expect(m.days.map((d) => d.count)).toEqual([1, 0, 2, 0, 0, 0, 1]);
    expect(m.total).toBe(4);
    expect(m.overDays).toEqual(["2026-12-16"]);
    expect(m.longestStreak).toBeUndefined(); // no streak rule
    expect(r.map((x) => x.tally.id)).toEqual(["monster", "sugar"]);
  });

  it("marks days before the tally existed and after today as not tracked", () => {
    let s = reduce(initState(seed), {
      type: "upsertTally",
      tally: { ...monster, createdAt: at("2026-12-16", "08:00") },
    });
    s = tap(s, "monster", "2026-12-16", "09:00");
    const [m] = tallyWeek(s, "2026-12-14", at("2026-12-18", "12:00"));
    expect(m.days.map((d) => d.count)).toEqual([null, null, 1, 0, 0, null, null]);
  });
});

describe("14-day report", () => {
  it("counts per day, marks days over the limit and untracked days", () => {
    let s = reduce(initState(seed), {
      type: "upsertTally",
      tally: { ...monster, createdAt: at("2026-12-10", "08:00") },
    });
    s = tap(s, "monster", "2026-12-12", "09:00");
    s = tap(s, "monster", "2026-12-12", "10:00");
    s = tap(s, "monster", "2026-12-20", "09:00");
    const [m] = tallyReport(s, at("2026-12-20", "12:00"));
    expect(m.daily).toHaveLength(14);
    expect(m.daily[0]).toMatchObject({ date: "2026-12-07", count: null });
    expect(m.daily.find((d) => d.date === "2026-12-10")?.count).toBe(0);
    expect(m.daily.find((d) => d.date === "2026-12-12")).toMatchObject({ count: 2, over: true });
    expect(m.daily.at(-1)).toMatchObject({ date: "2026-12-20", count: 1, partial: true, over: false });
    expect([m.total, m.overDays]).toEqual([3, 1]);
  });
});
