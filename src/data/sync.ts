import { reduce, type Action, type AppState } from "./state";

/**
 * Sync engine (ADR 0003): optimistic concurrency + replaying pending actions.
 *
 * It talks to storage only through the `Remote` interface, so the same
 * logic runs against Supabase in the app and an in-memory fake in tests.
 */

export interface RemoteDoc {
  rev: number;
  state: AppState;
}

export interface Remote {
  /** The stored document, or null if this account has none yet. */
  load(): Promise<RemoteDoc | null>;
  /** Save only if the stored rev is still `expectedRev`. True on success. */
  save(expectedRev: number, state: AppState): Promise<boolean>;
  /** Create the document. False if one already exists. */
  create(state: AppState): Promise<boolean>;
}

/** What a device keeps locally between syncs. */
export interface Local {
  state: AppState;
  /** Revision of the remote document `state` was last based on. 0 = never synced. */
  rev: number;
  /** Actions applied locally but not yet saved remotely. */
  pending: Action[];
}

export type SyncOutcome =
  | "saved" // pending actions were saved
  | "pulled" // nothing pending; took a newer remote version
  | "up-to-date"
  | "uploaded" // first upload of this device's state
  | "adopted" // first sync on this device; took the account's state
  | "no-remote-data"; // account empty and local data is example data: nothing to do

/** Replay pending actions on top of a newer state. Like `git rebase`. */
export function rebase(base: AppState, pending: Action[]): AppState {
  return pending.reduce(reduce, base);
}

const MAX_ATTEMPTS = 4;

export async function syncOnce(
  local: Local,
  remote: Remote,
): Promise<{ local: Local; outcome: SyncOutcome }> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // First sync on this device.
    if (local.rev === 0) {
      const doc = await remote.load();
      if (doc) {
        // The account already has data: it wins. Only actions taken since
        // this device signed in (pending) are replayed onto it.
        return {
          local: { state: rebase(doc.state, local.pending), rev: doc.rev, pending: local.pending },
          outcome: local.pending.length ? "pulled" : "adopted",
        };
      }
      if (local.state.seedSource === "example") {
        return { local, outcome: "no-remote-data" };
      }
      if (await remote.create(local.state)) {
        return { local: { ...local, rev: 1, pending: [] }, outcome: "uploaded" };
      }
      continue; // another device created it just now: retry as a normal sync
    }

    // Nothing to save: just check for a newer version.
    if (local.pending.length === 0) {
      const doc = await remote.load();
      if (!doc || doc.rev === local.rev) return { local, outcome: "up-to-date" };
      return { local: { state: doc.state, rev: doc.rev, pending: [] }, outcome: "pulled" };
    }

    // Try to save on top of the revision we started from.
    if (await remote.save(local.rev, local.state)) {
      return { local: { ...local, rev: local.rev + 1, pending: [] }, outcome: "saved" };
    }

    // Someone saved first: take theirs, replay ours, try again.
    const doc = await remote.load();
    if (!doc) {
      local = { ...local, rev: 0 };
      continue;
    }
    local = { state: rebase(doc.state, local.pending), rev: doc.rev, pending: local.pending };
  }
  throw new Error("sync: too many concurrent updates, will retry later");
}

/** In-memory Remote, for tests and for reasoning about the protocol. */
export class MemoryRemote implements Remote {
  doc: RemoteDoc | null = null;
  async load() {
    return this.doc && structuredClone(this.doc);
  }
  async save(expectedRev: number, state: AppState) {
    if (!this.doc || this.doc.rev !== expectedRev) return false;
    this.doc = { rev: expectedRev + 1, state: structuredClone(state) };
    return true;
  }
  async create(state: AppState) {
    if (this.doc) return false;
    this.doc = { rev: 1, state: structuredClone(state) };
    return true;
  }
}
