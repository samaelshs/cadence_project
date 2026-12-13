import { describe, expect, it } from "vitest";
import example from "../../seed/example.json";
import type { Seed } from "@/domain/types";
import { initState, reduce, type Action } from "./state";
import { MemoryRemote, syncOnce, type Local } from "./sync";

const seed = example as Seed;
const today = "2026-12-14";

/** A device: local state plus a way to act and sync, like the real store. */
function device(local: Local) {
  return {
    local,
    act(a: Action) {
      this.local = { ...this.local, state: reduce(this.local.state, a), pending: [...this.local.pending, a] };
    },
    async sync(remote: MemoryRemote) {
      const r = await syncOnce(this.local, remote);
      this.local = r.local;
      return r.outcome;
    },
  };
}

const session = (stepId: string, start: string, end: string, minutes: number): Action[] => [
  { type: "startSession", stepId, instant: start },
  { type: "endSession", instant: end, today, minutes, finished: false },
];

describe("sync", () => {
  it("uploads on first sign-in, then the second device adopts it", async () => {
    const remote = new MemoryRemote();
    const laptop = device({ state: initState(seed, "personal"), rev: 0, pending: [] });
    expect(await laptop.sync(remote)).toBe("uploaded");

    const phone = device({ state: initState(seed, "example"), rev: 0, pending: [] });
    expect(await phone.sync(remote)).toBe("adopted");
    expect(phone.local.rev).toBe(1);
    expect(phone.local.state.seedSource).toBe("personal");
  });

  it("never uploads example data into an empty account", async () => {
    const remote = new MemoryRemote();
    const phone = device({ state: initState(seed, "example"), rev: 0, pending: [] });
    expect(await phone.sync(remote)).toBe("no-remote-data");
    expect(remote.doc).toBeNull();
  });

  it("keeps both devices' work when they change things at the same time", async () => {
    const remote = new MemoryRemote();
    const laptop = device({ state: initState(seed, "personal"), rev: 0, pending: [] });
    await laptop.sync(remote);
    const phone = device({ state: initState(seed, "example"), rev: 0, pending: [] });
    await phone.sync(remote);

    // Offline on both: the laptop logs a session, the phone ticks a routine and logs another session.
    session("a1", "2026-12-14T13:00:00Z", "2026-12-14T14:00:00Z", 60).forEach((a) => laptop.act(a));
    phone.act({ type: "setRoutine", id: "r2", today, done: true });
    session("d1", "2026-12-14T15:00:00Z", "2026-12-14T15:10:00Z", 10).forEach((a) => phone.act(a));

    expect(await laptop.sync(remote)).toBe("saved");
    expect(await phone.sync(remote)).toBe("saved"); // conflict, rebased, saved
    expect(await laptop.sync(remote)).toBe("pulled");

    for (const d of [laptop, phone]) {
      const s = d.local.state;
      expect(s.sessions.map((x) => x.stepId)).toEqual(["a1", "d1"]);
      expect(s.routineLog[today]).toEqual(["r2"]);
      expect(s.obligations.find((o) => o.id === "algo-guide")?.doneHours).toBe(3);
    }
    expect(laptop.local.rev).toBe(phone.local.rev);
    expect(remote.doc?.rev).toBe(3);
  });

  it("is up to date when nothing changed anywhere", async () => {
    const remote = new MemoryRemote();
    const laptop = device({ state: initState(seed, "personal"), rev: 0, pending: [] });
    await laptop.sync(remote);
    expect(await laptop.sync(remote)).toBe("up-to-date");
  });
});
