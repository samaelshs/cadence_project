import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import {
  blockedUntil,
  blockPlan,
  blockStatus,
  dayOffProblem,
  epochSeconds,
  isBlocked,
  maskWebhookUrl,
  mayChangePlan,
  NO_BLOCK,
  parseWebhookUrl,
  passesLeft,
  shouldSend,
  webhookRequestUrl,
  type BlockPlan,
  type SendRecord,
} from "./blocker";
import { initState, reduce, type Action, type AppState } from "./state";

// Example seed: Athens (UTC+2 in winter), sleep 23:00-08:00; step a1 = 90 min, a2 = 60 min.
// 2026-12-14 is a Monday, so 2026-12-19/20 is the weekend.
const seed = example as Seed;
const MON = "2026-12-14";
const SAT = "2026-12-19";
const SUN = "2026-12-20";
const at = (day: string, local: string, offset = "+02:00") =>
  new Date(`${day}T${local}:00${offset}`).toISOString();
const sec = (day: string, local: string, offset?: string) => epochSeconds(at(day, local, offset));

const run = (s: AppState, ...actions: Action[]) => actions.reduce(reduce, s);
/** Concerta at noon: peak 1 is planned 12:40-17:10, peak 2 18:40-23:00. */
const base = run(initState(seed), {
  type: "upsertMedication",
  medication: { id: "c", name: "Concerta", focusAnchor: true },
});
const dose = (day: string, local: string): Action => ({
  type: "setDoses",
  ids: ["c"],
  date: day,
  at: at(day, local),
});
const start = (day: string, local: string, stepId = "a1"): Action => ({
  type: "startSession",
  stepId,
  instant: at(day, local),
});
const end = (day: string, local: string, minutes: number): Action => ({
  type: "endSession",
  instant: at(day, local),
  today: day,
  minutes,
  finished: false,
});
const pass = (id: string, when: string): Action => ({ type: "addBlockPass", pass: { id, at: when } });
const off = (day: string, when: string): Action => ({ type: "setDayOff", day, at: when });
const planAt = (s: AppState, day: string, local: string) => blockPlan(s, at(day, local));
const blockedAt = (s: AppState, day: string, local: string) =>
  isBlocked(planAt(s, day, local), sec(day, local));

describe("peak 1", () => {
  it("uses the planned time until the dose is logged, then the real one", () => {
    expect(planAt(base, MON, "09:00")).toEqual({
      ...NO_BLOCK,
      peakFrom: sec(MON, "12:40"),
      peakUntil: sec(MON, "17:10"),
    });
    const taken = run(base, dose(MON, "13:30"));
    expect(planAt(taken, MON, "13:31")).toMatchObject({
      peakFrom: sec(MON, "14:10"),
      peakUntil: sec(MON, "18:40"),
    });
  });

  it("blocks without a session, on weekends too, from its start up to its end", () => {
    for (const day of [MON, SAT, SUN]) {
      expect(blockedAt(base, day, "12:39")).toBe(false);
      expect(blockedAt(base, day, "12:40")).toBe(true);
      expect(blockedAt(base, day, "17:09")).toBe(true);
      expect(blockedAt(base, day, "17:10")).toBe(false);
    }
  });

  it("without a focus medication there's no peak blocking", () => {
    expect(planAt(initState(seed), MON, "11:00")).toEqual(NO_BLOCK);
  });

  it("peak 2 isn't blocked without a session, and is with one", () => {
    expect(blockedAt(base, MON, "19:30")).toBe(false);
    expect(blockedAt(run(base, start(MON, "19:00")), MON, "19:30")).toBe(true);
  });

  it("can cross midnight, also seen from after midnight", () => {
    const late = run(base, dose(MON, "21:00"));
    const want = { peakFrom: sec(MON, "21:40"), peakUntil: sec("2026-12-15", "02:10") };
    expect(planAt(late, MON, "22:00")).toMatchObject(want);
    expect(planAt(late, "2026-12-15", "01:00")).toMatchObject(want);
    expect(blockedAt(late, "2026-12-15", "01:00")).toBe(true);
    expect(blockedAt(late, "2026-12-15", "02:10")).toBe(false);
  });

  it("is right on the days the clocks change, planned or logged", () => {
    // Athens: forward on 2027-03-28 (03:00 → 04:00), back on 2027-10-31 (04:00 → 03:00).
    for (const [day, offset] of [
      ["2027-03-28", "+03:00"],
      ["2027-10-31", "+02:00"],
    ]) {
      const now = at(day, "12:30", offset);
      const want = { peakFrom: sec(day, "12:40", offset), peakUntil: sec(day, "17:10", offset) };
      expect(blockPlan(base, now)).toMatchObject(want);
      const taken = run(base, { type: "setDoses", ids: ["c"], date: day, at: at(day, "12:00", offset) });
      expect(blockPlan(taken, now)).toMatchObject(want);
    }
  });
});

describe("sessions and breaks", () => {
  it("a session blocks until its planned end + 120 min, then stops even if forgotten", () => {
    const s = run(base, start(MON, "19:00")); // 90 min → 20:30, + 2 h
    expect(planAt(s, MON, "19:05").studyUntil).toBe(sec(MON, "22:30"));
    expect(blockedAt(s, MON, "22:29")).toBe(true);
    expect(blockedAt(s, MON, "22:30")).toBe(false);
  });

  it("ending moves to the break; skipping it, a short block or cancelling ends it", () => {
    const running = run(base, start(MON, "19:00"));
    const ended = run(running, end(MON, "20:30", 90));
    expect(planAt(ended, MON, "20:31").studyUntil).toBe(sec(MON, "21:15"));
    expect(blockedAt(ended, MON, "21:15")).toBe(false);
    const skipped = run(ended, { type: "skipBreak", endedAt: at(MON, "20:30") });
    expect(planAt(skipped, MON, "20:35").studyUntil).toBe(0);
    expect(planAt(run(running, end(MON, "19:30", 30)), MON, "19:31").studyUntil).toBe(0);
    expect(planAt(run(running, { type: "cancelSession" }), MON, "19:31").studyUntil).toBe(0);
  });

  it("a session whose step was deleted doesn't block", () => {
    const s = run(base, start(MON, "19:00"));
    expect(planAt({ ...s, steps: [] }, MON, "19:05").studyUntil).toBe(0);
  });
});

describe("blockedUntil", () => {
  const p = (x: Partial<BlockPlan>): BlockPlan => ({ ...NO_BLOCK, ...x });
  it("merges overlapping and touching blocks, not separate ones", () => {
    expect(blockedUntil(p({ studyUntil: 200, peakFrom: 150, peakUntil: 300 }), 100)).toBe(300);
    expect(blockedUntil(p({ studyUntil: 200, peakFrom: 200, peakUntil: 300 }), 100)).toBe(300);
    expect(blockedUntil(p({ studyUntil: 200, peakFrom: 201, peakUntil: 300 }), 100)).toBe(200);
    expect(blockedUntil(p({ studyUntil: 400, peakFrom: 50, peakUntil: 300 }), 100)).toBe(400);
    expect(blockedUntil(p({ studyUntil: 100 }), 100)).toBe(0);
  });
  it("a pass lifts everything, then blocking resumes", () => {
    const plan = p({ studyUntil: 200, peakFrom: 50, peakUntil: 300, passUntil: 150 });
    expect(blockStatus(plan, 100)).toEqual({ kind: "pass", until: 150, resumes: true });
    expect(blockStatus(plan, 150)).toEqual({ kind: "blocked", until: 300 });
    expect(blockStatus({ ...plan, passUntil: 300 }, 100)).toMatchObject({ resumes: false });
  });
  it("names a peak still to come", () => {
    expect(blockStatus(p({ peakFrom: 200, peakUntil: 300 }), 100)).toEqual({ kind: "free", next: 200 });
    expect(blockStatus(p({ peakFrom: 20, peakUntil: 30 }), 100)).toEqual({ kind: "free" });
  });
});

describe("passes", () => {
  it("lifts all blocking for 90 minutes, sessions included", () => {
    const s = run(base, start(MON, "13:00"), pass("p1", at(MON, "13:10")));
    expect(planAt(s, MON, "13:11").passUntil).toBe(sec(MON, "14:40"));
    expect(blockedAt(s, MON, "14:39")).toBe(false);
    expect(blockedAt(s, MON, "14:40")).toBe(true);
  });

  it("allows two a week, and a repeated id counts once", () => {
    let s = run(base, pass("p1", at(MON, "13:00")), pass("p1", at(MON, "16:00")));
    expect(s.blockPasses).toEqual([{ id: "p1", at: at(MON, "13:00") }]);
    expect(passesLeft(s, at(MON, "16:00"))).toBe(1);
    s = run(s, pass("p2", at(SAT, "13:00")));
    expect(passesLeft(s, at(SAT, "16:00"))).toBe(0);
    expect(run(s, pass("p3", at(SUN, "13:00")))).toBe(s);
  });

  it("the week turns over at midnight local time between Sunday and Monday", () => {
    const s = run(base, pass("p1", at(MON, "00:05")), pass("p2", at(SUN, "23:50")));
    expect(passesLeft(s, at(SUN, "23:59"))).toBe(0);
    expect(passesLeft(s, at("2026-12-21", "00:00"))).toBe(2);
    // Sunday 23:50 in Athens is still Sunday, though not everywhere.
    expect(passesLeft(s, at("2026-12-13", "23:59"))).toBe(2);
  });

  it("ignores a second pass while one is running (two taps with different ids)", () => {
    const s = run(base, pass("p1", at(MON, "13:00")));
    expect(run(s, pass("p2", at(MON, "13:01")))).toBe(s);
    expect(run(s, pass("p2", at(MON, "14:30"))).blockPasses).toHaveLength(2);
  });
});

describe("days off", () => {
  it("a weekend day can be set the same day: at once before the peak", () => {
    const s = run(base, off(SAT, at(SAT, "10:00")));
    expect(planAt(s, SAT, "10:01")).toEqual(NO_BLOCK);
    expect(planAt(s, SUN, "13:00").peakFrom).toBe(sec(SUN, "12:40")); // only that day
  });

  it("during the peak it takes 10 minutes, and never lengthens it", () => {
    const s = run(base, off(SAT, at(SAT, "14:00")));
    expect(planAt(s, SAT, "14:01")).toMatchObject({
      peakFrom: sec(SAT, "12:40"),
      peakUntil: sec(SAT, "14:10"),
    });
    expect(planAt(run(base, off(SAT, at(SAT, "17:05"))), SAT, "17:06").peakUntil).toBe(sec(SAT, "17:10"));
  });

  it("a weekday can only be set the day before or earlier", () => {
    const tue = "2026-12-15";
    expect(run(base, off(tue, at(tue, "09:00")))).toBe(base);
    expect(dayOffProblem(base, tue, at(tue, "09:00"))).toContain("day before");
    expect(planAt(run(base, off(tue, at(MON, "22:00"))), tue, "13:00")).toEqual(NO_BLOCK);
    // Until waking (08:00) it's still the day before, as for the peaks.
    expect(dayOffProblem(base, tue, at(tue, "00:30"))).toBeNull();
    expect(dayOffProblem(base, tue, at(tue, "08:00"))).not.toBeNull();
  });

  it("refuses past days and nonsense", () => {
    expect(run(base, off(SAT, at(SUN, "10:00")))).toBe(base);
    expect(run(base, off("tomorrow", at(MON, "10:00")))).toBe(base);
  });

  it("sessions and their breaks still block, and no pass is used", () => {
    const s = run(base, off(SAT, at(SAT, "10:00")), start(SAT, "13:00"));
    expect(planAt(s, SAT, "13:05")).toMatchObject({ peakUntil: 0, studyUntil: sec(SAT, "16:30") });
    expect(passesLeft(s, at(SAT, "13:05"))).toBe(2);
  });

  it("can be cancelled at any time; setting it twice keeps the first time", () => {
    const s = run(base, off(SAT, at(SAT, "14:00")), off(SAT, at(SAT, "15:00")));
    expect(s.daysOff).toEqual({ [SAT]: at(SAT, "14:00") });
    expect(blockedAt(run(s, { type: "clearDayOff", day: SAT }), SAT, "15:00")).toBe(true);
  });
});

describe("when to send", () => {
  const now = sec(MON, "13:00");
  const plan = planAt(base, MON, "13:00");
  const rec = (x: Partial<SendRecord> = {}): SendRecord => ({
    enabled: true,
    lastPlan: plan,
    lastSentAt: at(MON, "12:30"),
    lastError: null,
    ...x,
  });

  it("only a new plan, a failed send, or a block with the last send over an hour ago", () => {
    expect(shouldSend(plan, rec(), now)).toBe(false);
    expect(shouldSend(plan, rec({ lastPlan: null, lastSentAt: null }), now)).toBe(true);
    expect(shouldSend({ ...plan, studyUntil: now + 60 }, rec(), now)).toBe(true);
    expect(shouldSend(plan, rec({ lastError: "timeout" }), now)).toBe(true);
    expect(shouldSend(plan, rec({ lastSentAt: at(MON, "12:00") }), now)).toBe(false);
    expect(shouldSend(plan, rec({ lastSentAt: at(MON, "11:59") }), now)).toBe(true);
  });

  it("stays quiet when a block has simply ended", () => {
    const evening = sec(MON, "20:00");
    const old = rec({ lastPlan: { ...plan, studyUntil: sec(MON, "19:00") }, lastSentAt: at(MON, "18:00") });
    expect(shouldSend(plan, old, evening)).toBe(false);
  });

  it("when off, only until the phone holds no block any more", () => {
    expect(shouldSend(NO_BLOCK, rec({ enabled: false }), now)).toBe(true);
    expect(shouldSend(NO_BLOCK, rec({ enabled: false }), sec(MON, "17:10"))).toBe(false);
    expect(shouldSend(NO_BLOCK, rec({ enabled: false, lastPlan: NO_BLOCK }), now)).toBe(false);
  });

  it("the client asks only after changes that can move the plan", () => {
    expect(mayChangePlan(start(MON, "13:00"), base)).toBe(true);
    expect(mayChangePlan(dose(MON, "12:00"), base)).toBe(true);
    expect(mayChangePlan({ type: "setDoses", ids: ["x"], date: MON, at: null }, base)).toBe(false);
    expect(mayChangePlan({ type: "setDoseTime", id: "x", date: MON, at: at(MON, "12:00") }, base)).toBe(
      false,
    );
    expect(mayChangePlan({ type: "removeWater", id: "w" }, base)).toBe(false);
  });
});

describe("the webhook address", () => {
  const good = "https://trigger.macrodroid.com/0a1b2c3d-1111-2222-3333-444455556666/cadence";

  it("accepts only MacroDroid's https address", () => {
    expect(parseWebhookUrl(` ${good} `)?.toString()).toBe(good);
    for (const bad of [
      good.replace("https", "http"),
      good.replace("trigger.macrodroid.com", "trigger.macrodroid.com.evil.com"),
      good.replace("trigger.macrodroid.com", "evil.com"),
      good.replace("https://", "https://evil.com@"),
      good.replace("https://", "https://user:pw@"),
      good.replace(".com/", ".com:8443/"),
      `${good}?peakFrom=1`,
      `${good}#x`,
      `${good}/more`,
      "https://trigger.macrodroid.com/",
      "https://127.0.0.1/a/b",
      "not a url",
      "",
    ])
      expect(parseWebhookUrl(bad), bad).toBeNull();
  });

  it("masks the device id and sends the complete plan", () => {
    const u = parseWebhookUrl(good)!;
    expect(maskWebhookUrl(u)).toBe("trigger.macrodroid.com/••••/cadence");
    expect(webhookRequestUrl(u, { peakFrom: 1, peakUntil: 2, studyUntil: 0, passUntil: 4 }, 5)).toBe(
      `${good}?peakFrom=1&peakUntil=2&studyUntil=0&passUntil=4&sentAt=5`,
    );
  });
});
