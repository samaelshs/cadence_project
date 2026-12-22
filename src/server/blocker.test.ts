import { afterEach, describe, expect, it, vi } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { NO_BLOCK, passesLeft, type BlockPlan } from "@/data/blocker";
import { initState, reduce, type AppState } from "@/data/state";
import { MemoryRemote } from "@/data/sync";
import { sendWebhook, spendPass, syncPlan, type BlockerDeps, type BlockerRow } from "./blocker";

/** The webhook is always a fake here: nothing reaches MacroDroid. */

const URL_OK = "https://trigger.macrodroid.com/secret-device-id/cadence";
const T = "2026-12-14T11:00:00.000Z"; // Monday 13:00 in Athens: inside the planned peak 1 (12:40-17:10)
const secs = (iso: string) => Date.parse(iso) / 1000;

const state = reduce(initState(example as Seed), {
  type: "upsertMedication",
  medication: { id: "c", name: "Concerta", focusAnchor: true },
});

function setup(over: { state?: AppState; row?: Partial<BlockerRow> | null } = {}) {
  const remote = new MemoryRemote();
  remote.doc = { rev: 1, state: structuredClone(over.state ?? state) };
  let row: BlockerRow | null =
    over.row === null
      ? null
      : {
          url: URL_OK,
          urlHint: "x",
          enabled: true,
          lastPlan: null,
          lastSentAt: null,
          lastError: null,
          ...over.row,
        };
  let time = T;
  const sent: BlockPlan[] = [];
  const answers: (string | null)[] = [];
  const deps: BlockerDeps = {
    remote,
    store: {
      load: async () => row && { ...row },
      update: async (p) => {
        if (row) row = { ...row, ...p };
      },
    },
    send: async (_url, plan) => {
      sent.push(plan);
      return answers.shift() ?? null;
    },
    now: () => new Date(time),
  };
  return { deps, remote, sent, answers, row: () => row!, setTime: (t: string) => (time = t) };
}

describe("sending the plan (tick, dose, app)", () => {
  it("sends once, stays quiet while nothing changes, and repeats after an hour", async () => {
    const t = setup();
    expect(await syncPlan(t.deps)).toEqual({ sent: true, error: null });
    expect(t.row()).toMatchObject({ lastSentAt: T, lastError: null, lastPlan: t.sent[0] });
    t.setTime("2026-12-14T11:15:00.000Z");
    expect((await syncPlan(t.deps)).sent).toBe(false);
    t.setTime("2026-12-14T12:01:00.000Z");
    expect((await syncPlan(t.deps)).sent).toBe(true);
    // Peak over at 17:10: nothing left to repeat.
    t.setTime("2026-12-14T17:00:00.000Z");
    expect((await syncPlan(t.deps)).sent).toBe(false);
  });

  it("notes a failure, keeps the last accepted plan, and tries again next time", async () => {
    const t = setup();
    t.answers.push("MacroDroid's server answered 500.");
    expect(await syncPlan(t.deps)).toMatchObject({ sent: false });
    expect(t.row()).toMatchObject({ lastPlan: null, lastError: "MacroDroid's server answered 500." });
    expect((await syncPlan(t.deps)).sent).toBe(true);
    expect(t.row().lastError).toBeNull();
  });

  it("does nothing without a row, or when off with nothing left on the phone", async () => {
    for (const row of [null, { enabled: false }]) {
      const t = setup({ row });
      expect(await syncPlan(t.deps)).toEqual({ sent: false, error: null });
      expect(t.sent).toEqual([]);
    }
  });

  it("turned off: sends all zeros", async () => {
    const t = setup();
    await syncPlan(t.deps);
    await t.deps.store.update({ enabled: false });
    await syncPlan(t.deps, true);
    expect(t.sent[1]).toEqual(NO_BLOCK);
  });
});

describe("using a pass", () => {
  const passes = (t: ReturnType<typeof setup>) => t.remote.doc!.state.blockPasses ?? [];

  it("tells the phone, then records it", async () => {
    const t = setup();
    const { passUntil } = await spendPass(t.deps, "pass-one");
    expect(passUntil).toBe(secs(T) + 90 * 60);
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]).toMatchObject({ passUntil, peakUntil: secs("2026-12-14T15:10:00Z") });
    expect(passes(t)).toEqual([{ id: "pass-one", at: T }]);
  });

  it("a failed webhook doesn't spend it", async () => {
    const t = setup();
    t.answers.push("MacroDroid's server couldn't be reached.");
    await expect(spendPass(t.deps, "pass-one")).rejects.toMatchObject({ status: 502 });
    expect(passes(t)).toEqual([]);
    expect(passesLeft(t.remote.doc!.state, T)).toBe(2);
    expect(t.row().lastError).not.toBeNull(); // so the tick sends the plan without it
  });

  it("the same id again, or two taps at once, spends one", async () => {
    const t = setup();
    await Promise.all([spendPass(t.deps, "pass-one"), spendPass(t.deps, "pass-one")]);
    await spendPass(t.deps, "pass-one");
    expect(passes(t)).toHaveLength(1);
    const two = setup();
    await Promise.allSettled([spendPass(two.deps, "pass-one"), spendPass(two.deps, "pass-two")]);
    expect(passes(two)).toHaveLength(1);
  });

  it("is refused when nothing is blocked, when none are left, or when off, without sending", async () => {
    const used = ["2026-12-14T06:00:00Z", "2026-12-14T08:00:00Z"].reduce(
      (s, at, i) => reduce(s, { type: "addBlockPass", pass: { id: `old-${i}`, at } }),
      state,
    );
    const free = setup();
    free.setTime("2026-12-14T18:00:00.000Z");
    for (const t of [free, setup({ state: used }), setup({ row: { enabled: false } })]) {
      await expect(spendPass(t.deps, "pass-new")).rejects.toMatchObject({ status: 409 });
      expect(t.sent).toEqual([]);
    }
  });

  it("retries the save when another device saves at the same moment", async () => {
    const t = setup();
    const save = t.remote.save.bind(t.remote);
    let fails = 6; // more conflicts than one round of attempts
    t.remote.save = async (rev, s) => (fails-- > 0 ? false : save(rev, s));
    await spendPass(t.deps, "pass-one");
    expect(passes(t)).toHaveLength(1);
  });

  it("takes the pass back on the phone if it can't be saved at all", async () => {
    const t = setup();
    t.remote.save = async () => {
      throw new Error("database down");
    };
    await expect(spendPass(t.deps, "pass-one")).rejects.toMatchObject({ status: 503 });
    expect(passes(t)).toEqual([]);
    expect(t.sent.map((p) => p.passUntil > 0)).toEqual([true, false]);
  });

  it("is still recorded when noting the send fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t = setup();
    t.deps.store.update = async () => {
      throw new Error("database busy");
    };
    await spendPass(t.deps, "pass-one");
    expect(passes(t)).toHaveLength(1);
  });
});

describe("the webhook call", () => {
  afterEach(() => vi.restoreAllMocks());
  const fake = (impl: () => Promise<Response>) => vi.spyOn(globalThis, "fetch").mockImplementation(impl);

  it("counts only a direct 2xx as accepted, and doesn't follow redirects", async () => {
    const f = fake(async () => new Response("ok"));
    expect(await sendWebhook(URL_OK, NO_BLOCK, 1)).toBeNull();
    expect(f.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
    fake(async () => new Response(null, { status: 302, headers: { location: "https://evil.com" } }));
    expect(await sendWebhook(URL_OK, NO_BLOCK, 1)).toContain("302");
  });

  it("never calls another host", async () => {
    const f = fake(async () => new Response("ok"));
    expect(await sendWebhook("https://evil.com/a/b", NO_BLOCK, 1)).not.toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("keeps the address out of the error", async () => {
    fake(async () => {
      throw new TypeError(`fetch failed: ${URL_OK}`);
    });
    expect(await sendWebhook(URL_OK, NO_BLOCK, 1)).not.toContain("secret-device-id");
  });
});
