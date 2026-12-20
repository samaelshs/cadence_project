import type { ISODate, ISODateTime } from "@/domain/types";
import { addDays, parseClock, toLocal } from "@/engine/time";
import type { AppState } from "./state";
import type { Local, Remote } from "./sync";

/**
 * Snapshots, export and restore (ADR 0017). Pure: the tick and the restore
 * route do the Supabase calls; these decide what to do.
 */

/** The daily snapshot is taken from this local time (after the 02:00 water/tally day change). */
export const SNAPSHOT_AT = "03:00";
/** Snapshots older than this many days are deleted (the newest one never is). */
export const KEEP_DAYS = 30;

export type SnapshotKind = "daily" | "pre-restore";

/** A snapshot row without its state. */
export interface SnapshotMeta {
  id: number;
  day: ISODate;
  kind: SnapshotKind;
  takenAt: ISODateTime;
  rev: number;
  hash?: string;
}

/** The user's local date at `instant`, and whether today's daily snapshot is due. */
export function snapshotDue(
  state: AppState,
  instant: ISODateTime,
  existing: SnapshotMeta[],
): { due: boolean; day: ISODate } {
  const { date, minutes } = toLocal(new Date(instant), state.settings.timeZone);
  const taken = existing.some((s) => s.kind === "daily" && s.day === date);
  return { due: !taken && minutes >= parseClock(SNAPSHOT_AT), day: date };
}

const newestFirst = (a: SnapshotMeta, b: SnapshotMeta) => Date.parse(b.takenAt) - Date.parse(a.takenAt);

/** The state hasn't changed since the newest snapshot: no need to store it again. */
export function unchangedSince(hash: string, existing: SnapshotMeta[]): boolean {
  return [...existing].sort(newestFirst)[0]?.hash === hash;
}

/** Ids to delete: older than KEEP_DAYS before `today`, never the newest snapshot. */
export function toPrune(existing: SnapshotMeta[], today: ISODate, keepDays = KEEP_DAYS): number[] {
  const cutoff = addDays(today, -keepDays);
  const newest = [...existing].sort(newestFirst)[0];
  return existing.filter((s) => s.day < cutoff && s !== newest).map((s) => s.id);
}

/**
 * JSON with object keys sorted, so the same state always gives the same
 * text (and hash), whatever order the database returned its keys in.
 */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, (v as Record<string, unknown>)[k]]),
        )
      : v,
  );
}

// ---------------------------------------------------------------- restore

const MAX_ATTEMPTS = 4;

/**
 * Replace the account's document with `state` (a snapshot), through the
 * same conditional save as sync: first `savePrevious` keeps the document
 * being replaced, then the save sets rev + 1 only if nobody saved
 * meanwhile. On a conflict it reads again (and keeps that newer version
 * too) and retries.
 */
export async function restoreSnapshot(
  remote: Remote,
  state: AppState,
  savePrevious: (doc: { rev: number; state: AppState }) => Promise<void>,
): Promise<{ rev: number; state: AppState }> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const doc = await remote.load();
    if (!doc) throw new Error("This account has no data to replace yet.");
    await savePrevious(doc);
    if (await remote.save(doc.rev, state)) return { rev: doc.rev + 1, state };
  }
  throw new Error("The data kept changing while restoring. Try again.");
}

/**
 * What the device keeps after a restore: exactly like taking a newer
 * document in a sync, except that its own unsynced actions are dropped.
 */
export const restoredLocal = (doc: { rev: number; state: AppState }): Local => ({
  state: doc.state,
  rev: doc.rev,
  pending: [],
});

// ---------------------------------------------------------------- files

export interface DataFile {
  filename: string;
  json: string;
}

/** The device's current data as a download: cadence-YYYY-MM-DD.json (local date). */
export function exportFile(local: Local, instant: ISODateTime): DataFile {
  const { date } = toLocal(new Date(instant), local.state.settings.timeZone);
  const body = {
    format: "cadence-export",
    version: 1,
    exportedAt: instant,
    rev: local.rev,
    unsyncedChanges: local.pending.length,
    state: local.state,
  };
  return { filename: `cadence-${date}.json`, json: JSON.stringify(body, null, 2) };
}

/** One snapshot as a download. */
export function snapshotFile(meta: SnapshotMeta, state: AppState): DataFile {
  const body = {
    format: "cadence-snapshot",
    version: 1,
    day: meta.day,
    kind: meta.kind,
    takenAt: meta.takenAt,
    rev: meta.rev,
    state,
  };
  const suffix = meta.kind === "daily" ? "" : `-${meta.kind}-${meta.id}`;
  return { filename: `cadence-snapshot-${meta.day}${suffix}.json`, json: JSON.stringify(body, null, 2) };
}
