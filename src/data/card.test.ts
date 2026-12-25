import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { cardChange, cardKey, type LogRow } from "@/server/card";
import { localToISO } from "./appointments";
import { buildCard } from "./card";
import { initState, reduce, type AppState } from "./state";

// Example seed: Athens, windows change at 08, 10, 14, 16, 20 and 23. 2026-12-14 is a Monday.
const seed = example as Seed;
const D = "2026-12-14";
const at = (hm: string, d = D) => localToISO(d, hm, "Europe/Athens");
const quarter = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const addTodo = (s: AppState, id: string) =>
  reduce(s, { type: "upsertTodo", todo: { id, title: `Invented ${id}`, date: D, done: false } });

describe("the summary card", () => {
  it("shows the window, the next step and the counts that aren't zero", () => {
    let s = initState(seed);
    expect(buildCard(s, at("10:15"))).toEqual({
      title: "peak until 14:00",
      body: "Next: Login page\n1 to chase",
    });
    s = reduce(s, { type: "upsertMedication", medication: { id: "m", name: "Loose", time: "12:00" } });
    s = addTodo(addTodo(s, "a"), "b");
    expect(buildCard(s, at("10:15"))?.body.split("\n")[1]).toBe("1 dose left · 2 to-dos · 1 to chase");
    s = reduce(s, { type: "setDoses", ids: ["m"], date: D, at: at("10:20") });
    s = reduce(s, { type: "setWaitingResolved", id: "wo1", resolved: true });
    expect(buildCard(s, at("10:30"))?.body.split("\n")[1]).toBe("2 to-dos");
  });

  it("shows the running block, with its planned end, and doesn't suggest the same step", () => {
    const s = reduce(initState(seed), { type: "startSession", stepId: "a1", instant: at("10:00") });
    const card = buildCard(s, at("10:15"))!;
    expect(card.title).toBe("Block until 11:30: Graphs: shortest paths");
    expect(card.body).toMatch(/^Next: /);
    expect(card.body).not.toContain("shortest paths");
    expect(buildCard(s, at("12:30"))).toEqual(card); // still the same when it runs over
  });

  it("says what's on instead of a step while busy", () => {
    const s = reduce(initState(seed), {
      type: "upsertBusy",
      block: { id: "b", start: at("10:00"), end: at("11:00"), label: "groceries" },
    });
    expect(buildCard(s, at("10:15"))?.body).toMatch(/^groceries until 11:00/);
  });

  it("flags a plan over capacity, without a number that moves", () => {
    const s = initState(seed);
    const over = {
      ...s,
      obligations: s.obligations.map((o) => (o.id === "web-app" ? { ...o, estimateHours: 900 } : o)),
    };
    expect(buildCard(over, at("10:15"))?.body).toMatch(/over capacity$/);
  });

  it("leaves the checklist out, and is silent during sleep", () => {
    const s = initState(seed);
    for (let m = 0; m < 1440; m += 15) {
      const card = buildCard(s, at(quarter(m)));
      if (m < 480 || m >= 1380) expect(card, quarter(m)).toBeUndefined();
      else expect(card!.title + card!.body).not.toMatch(/Glass of water|Morning medication|Screens off/);
    }
  });
});

describe("when the card is sent", () => {
  /** What the server does with the log: the new row replaces the old ones. */
  const send = (log: LogRow[], s: AppState, instant: string) => {
    const change = cardChange(buildCard(s, instant), log);
    if (!change) return { sent: false, log };
    const kept = log.filter((r) => r.key !== change.key && !change.old.includes(r.key));
    return { sent: true, log: [...kept, { key: change.key, sent_at: instant }] };
  };

  it("only when a window starts, if nothing else changes", () => {
    let log: LogRow[] = [{ key: "water:x", sent_at: at("07:00") }];
    const times: string[] = [];
    for (let m = 0; m < 1440; m += 15) {
      const r = send(log, initState(seed), at(quarter(m)));
      if (r.sent) times.push(quarter(m));
      log = r.log;
    }
    expect(times).toEqual(["08:00", "10:00", "14:00", "16:00", "20:00"]);
    expect(log.filter((r) => r.key.startsWith("card:"))).toHaveLength(1);
    expect(log.some((r) => r.key === "water:x")).toBe(true);
  });

  it("again on A, B, A", () => {
    const a = initState(seed);
    const b = addTodo(a, "x");
    let r = send([], a, at("10:15"));
    expect(r.sent).toBe(true);
    expect((r = send(r.log, a, at("10:30"))).sent).toBe(false);
    expect((r = send(r.log, b, at("10:45"))).sent).toBe(true);
    expect((r = send(r.log, a, at("11:00"))).sent).toBe(true);
    expect(send(r.log, a, at("11:15")).sent).toBe(false);
  });

  it("judges by the newest row, if an old one couldn't be deleted", () => {
    const a = buildCard(initState(seed), at("10:15"))!;
    const b = buildCard(addTodo(initState(seed), "x"), at("10:15"))!;
    const log = [
      { key: cardKey(a), sent_at: "2026-12-14T08:15:00.123456+00:00" },
      { key: cardKey(b), sent_at: "2026-12-14T08:30:00.123456+00:00" },
    ];
    expect(cardChange(b, log)).toBeUndefined();
    expect(cardChange(a, log)).toEqual({ key: cardKey(a), old: [cardKey(b)] });
  });
});
