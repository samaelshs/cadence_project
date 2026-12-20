import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import {
  exportFile,
  restoredLocal,
  restoreSnapshot,
  snapshotDue,
  stableJson,
  toPrune,
  unchangedSince,
  type SnapshotMeta,
} from "./snapshots";
import { initState, reduce, type AppState } from "./state";
import { MemoryRemote, syncOnce, type Local } from "./sync";

const seed = example as Seed;
const athens = initState(seed); // Europe/Athens, UTC+2 in December
const newYork: AppState = { ...athens, settings: { ...athens.settings, timeZone: "America/New_York" } };

let nextId = 1;
const snap = (day: string, extra: Partial<SnapshotMeta> = {}): SnapshotMeta => ({
  id: nextId++,
  day,
  kind: "daily",
  takenAt: `${day}T01:00:00Z`,
  rev: 1,
  ...extra,
});

describe("daily snapshot due", () => {
  it("waits until 03:00 local", () => {
    expect(snapshotDue(athens, "2026-12-20T00:59:00Z", [])).toEqual({ due: false, day: "2026-12-20" }); // 02:59
    expect(snapshotDue(athens, "2026-12-20T01:00:00Z", [])).toEqual({ due: true, day: "2026-12-20" }); // 03:00
  });

  it("is taken once per local day; pre-restore snapshots don't count", () => {
    const at = "2026-12-20T10:00:00Z";
    expect(snapshotDue(athens, at, [snap("2026-12-20")]).due).toBe(false);
    expect(snapshotDue(athens, at, [snap("2026-12-19")]).due).toBe(true);
    expect(snapshotDue(athens, at, [snap("2026-12-20", { kind: "pre-restore" })]).due).toBe(true);
  });

  it("uses the user's own date around midnight", () => {
    // 01:30 UTC on the 20th: 03:30 in Athens (due for the 20th), 20:30 on the 19th in New York.
    const at = "2026-12-20T01:30:00Z";
    expect(snapshotDue(athens, at, [snap("2026-12-19")])).toEqual({ due: true, day: "2026-12-20" });
    expect(snapshotDue(newYork, at, [snap("2026-12-19")])).toEqual({ due: false, day: "2026-12-19" });
    expect(snapshotDue(newYork, at, [])).toEqual({ due: true, day: "2026-12-19" });
    // 07:30 UTC: 02:30 in New York on the 20th, not yet 03:00.
    expect(snapshotDue(newYork, "2026-12-20T07:30:00Z", [snap("2026-12-19")])).toEqual({
      due: false,
      day: "2026-12-20",
    });
  });
});

describe("identical state", () => {
  it("is skipped when the newest snapshot has the same hash", () => {
    const list = [snap("2026-12-18", { hash: "a" }), snap("2026-12-19", { hash: "b" })];
    expect(unchangedSince("b", list)).toBe(true);
    expect(unchangedSince("a", list)).toBe(false); // same as an older one, but changed since the newest
    expect(unchangedSince("a", [])).toBe(false);
  });

  it("hashes the same state the same way whatever the key order", () => {
    expect(stableJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe(
      stableJson({ a: { c: null, d: [2, { x: 2, y: 1 }] }, b: 1 }),
    );
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }));
  });
});

describe("pruning", () => {
  it("keeps 30 days", () => {
    const keep = snap("2026-11-20");
    const old = snap("2026-11-19");
    const older = snap("2026-10-01", { kind: "pre-restore" });
    expect(toPrune([older, old, keep, snap("2026-12-20")], "2026-12-20")).toEqual([older.id, old.id]);
  });

  it("never deletes the newest snapshot, however old", () => {
    const a = snap("2026-09-01");
    const newest = snap("2026-10-01");
    expect(toPrune([a, newest], "2026-12-20")).toEqual([a.id]);
    expect(toPrune([newest], "2026-12-20")).toEqual([]);
  });
});

describe("restore", () => {
  const before = reduce(athens, { type: "setRoutine", id: "r1", today: "2026-12-20", done: true });

  async function account(state: AppState) {
    const remote = new MemoryRemote();
    await remote.create(state);
    return remote;
  }

  it("keeps the current document first, then saves the snapshot with rev + 1", async () => {
    const remote = await account(before);
    const kept: { rev: number; state: AppState }[] = [];
    const result = await restoreSnapshot(remote, athens, async (doc) => void kept.push(doc));
    expect(result.rev).toBe(2);
    expect(remote.doc).toEqual({ rev: 2, state: athens });
    expect(kept).toEqual([{ rev: 1, state: before }]);
  });

  it("re-reads and retries when another device saved meanwhile", async () => {
    const remote = await account(before);
    let raced = false;
    const kept: number[] = [];
    const result = await restoreSnapshot(remote, athens, async (doc) => {
      kept.push(doc.rev);
      if (!raced) {
        raced = true;
        await remote.save(doc.rev, reduce(doc.state, { type: "skipBreak", endedAt: "x" })); // the phone saves first
      }
    });
    expect(kept).toEqual([1, 2]); // the newer version is kept too
    expect(result.rev).toBe(3);
    expect(remote.doc).toEqual({ rev: 3, state: athens });
  });

  it("refuses an account without data", async () => {
    await expect(restoreSnapshot(new MemoryRemote(), athens, async () => {})).rejects.toThrow();
  });

  it("drops the device's unsynced actions; other devices take the restored document on their next sync", async () => {
    const remote = await account(before);
    const { rev } = await restoreSnapshot(remote, athens, async () => {});
    expect(restoredLocal({ rev, state: athens })).toEqual({ state: athens, rev: 2, pending: [] });

    // The phone, with a change of its own made before the restore: rebased onto the restored document.
    const action = { type: "setRoutine", id: "r2", today: "2026-12-20", done: true } as const;
    const phone: Local = { state: reduce(before, action), rev: 1, pending: [action] };
    const synced = await syncOnce(phone, remote);
    expect(synced.local.rev).toBe(3);
    expect(synced.local.state.routineLog["2026-12-20"]).toEqual(["r2"]); // not r1: that came from before the restore
  });
});

describe("export", () => {
  it("names the file by the local date and keeps rev and the state", () => {
    const local: Local = { state: athens, rev: 7, pending: [{ type: "clearConstraints" }] };
    const f = exportFile(local, "2026-12-20T22:30:00Z"); // 00:30 on the 21st in Athens
    expect(f.filename).toBe("cadence-2026-12-21.json");
    const body = JSON.parse(f.json);
    expect(body).toMatchObject({ format: "cadence-export", version: 1, rev: 7, unsyncedChanges: 1 });
    expect(body.state).toEqual(JSON.parse(JSON.stringify(athens)));
  });
});
