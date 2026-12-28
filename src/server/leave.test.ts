import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { initState, type AppState } from "@/data/state";
import { sendLeaveAlarms, sendTestAlarm } from "./leave";

/** `fetch` is always a fake here: nothing reaches MacroDroid. */

const URL_OK = "https://trigger.macrodroid.com/secret-device-id/cadence";
const NOW = "2027-01-11T12:00:00.000Z"; // 14:00 in Athens
const state: AppState = {
  ...initState(example as Seed),
  leaveAlarm: true,
  appointments: [
    {
      id: "a1",
      doctorId: "d1",
      start: "2027-01-11T13:00:00.000Z",
      durationMinutes: 30,
      travelMinutes: 20,
      prep: [],
      status: "planned",
    },
  ],
};

/** A database that can only be read: any write throws, and is counted. */
function fakeDb(row: { url: string; enabled: boolean } | null, error: object | null = null) {
  const writes: string[] = [];
  const reads: string[] = [];
  const sb = {
    from: (table: string) => {
      const write = (kind: string) => () => {
        writes.push(`${kind} ${table}`);
        throw new Error("no writes here");
      };
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              reads.push(table);
              return table === "app_state" ? { data: { state }, error: null } : { data: row, error };
            },
          }),
        }),
        update: write("update"),
        upsert: write("upsert"),
        insert: write("insert"),
        delete: write("delete"),
      };
    },
  };
  return { sb: sb as unknown as SupabaseClient, writes, reads };
}

const docs = (s: AppState = state) => [{ user_id: "u1", state: s }];
let fetched: ReturnType<typeof vi.spyOn>;
let logged: ReturnType<typeof vi.spyOn>;
const answer = (impl: () => Promise<Response>) => fetched.mockImplementation(impl);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  fetched = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("ok"));
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the tick's leave step", () => {
  it("sends the ring, also with app blocking off, and again on the next tick", async () => {
    const db = fakeDb({ url: URL_OK, enabled: false });
    await sendLeaveAlarms(db.sb, docs(), NOW);
    await sendLeaveAlarms(db.sb, docs(), "2027-01-11T12:15:00.000Z");
    expect(fetched).toHaveBeenCalledTimes(2);
    const [url, options] = fetched.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://trigger.macrodroid.com/secret-device-id/cadence-leave" +
        `?leaveRingAt=${Date.parse("2027-01-11T12:30:00Z") / 1000}` +
        "&leaveHour=14&leaveMinute=30&leaveInMinutes=30&leaveLabel=Leave%20at%2014%3A40",
    );
    expect(options).toMatchObject({ redirect: "manual" });
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(db.writes).toEqual([]);
  });

  it("reads nothing and sends nothing when there's no ring to send", async () => {
    const db = fakeDb({ url: URL_OK, enabled: true });
    await sendLeaveAlarms(db.sb, docs({ ...state, leaveAlarm: false }), NOW);
    await sendLeaveAlarms(db.sb, docs(), "2027-01-11T11:00:00.000Z"); // 90 minutes ahead
    expect(db.reads).toEqual([]);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("a failed send writes nothing (last_error, last_plan) and logs no address", async () => {
    const db = fakeDb({ url: URL_OK, enabled: true });
    const failures = [
      async () => new Response(null, { status: 500 }),
      async () => new Response(null, { status: 302, headers: { location: "https://evil.com" } }),
      async () => {
        throw new TypeError(`fetch failed: ${URL_OK}`);
      },
    ];
    for (const f of failures) {
      answer(f);
      await expect(sendLeaveAlarms(db.sb, docs(), NOW)).resolves.toBeUndefined();
    }
    expect(fetched).toHaveBeenCalledTimes(3);
    expect(db.writes).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("secret-device-id");
  });

  it("never throws, and one user's bad data doesn't stop the next", async () => {
    const db = fakeDb({ url: URL_OK, enabled: true });
    const broken = { leaveAlarm: true, appointments: 5 } as unknown as AppState;
    await sendLeaveAlarms(db.sb, [...docs(broken), ...docs()], NOW);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("does nothing without an address, before migration 0007, or with another host", async () => {
    await sendLeaveAlarms(fakeDb(null).sb, docs(), NOW);
    await sendLeaveAlarms(fakeDb(null, { code: "PGRST205", message: "no table" }).sb, docs(), NOW);
    expect(logged).not.toHaveBeenCalled();
    await sendLeaveAlarms(fakeDb({ url: "https://evil.com/a/b", enabled: true }).sb, docs(), NOW);
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("the test alarm", () => {
  it("rings 3 minutes ahead and writes nothing", async () => {
    const db = fakeDb({ url: URL_OK, enabled: false });
    expect(await sendTestAlarm(db.sb, "u1")).toEqual({ ringAt: "2027-01-11T12:03:00.000Z" });
    const url = new URL(fetched.mock.calls[0][0] as string);
    expect(url.pathname).toBe("/secret-device-id/cadence-leave");
    expect(url.searchParams.get("leaveInMinutes")).toBe("3");
    expect(db.writes).toEqual([]);
  });

  it("says why it failed, without the address", async () => {
    await expect(sendTestAlarm(fakeDb(null).sb, "u1")).rejects.toMatchObject({ status: 400 });
    answer(async () => new Response(null, { status: 404 }));
    const db = fakeDb({ url: URL_OK, enabled: true });
    const e = await sendTestAlarm(db.sb, "u1").catch((x) => x);
    expect(e).toMatchObject({ status: 502 });
    expect(e.message).toContain("404");
    expect(e.message).not.toContain("secret-device-id");
    expect(db.writes).toEqual([]);
  });
});
