import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AppState } from "@/data/state";
import { supabaseRemote } from "@/data/supabase-remote";
import {
  restoreSnapshot,
  snapshotDue,
  stableJson,
  toPrune,
  unchangedSince,
  type SnapshotKind,
  type SnapshotMeta,
} from "@/data/snapshots";
import { toLocal } from "@/engine/time";

/**
 * Server side of snapshots (ADR 0017), with the secret-key client. Only
 * import from API routes.
 */

export const stateHash = (state: AppState) => createHash("sha256").update(stableJson(state)).digest("hex");

const META = "id, day, kind, taken_at, rev, hash";
const toMeta = (r: {
  id: number;
  day: string;
  kind: string;
  taken_at: string;
  rev: number;
  hash: string;
}): SnapshotMeta => ({
  id: Number(r.id),
  day: r.day,
  kind: r.kind as SnapshotKind,
  takenAt: r.taken_at,
  rev: Number(r.rev),
  hash: r.hash,
});

/**
 * The tick's snapshot step: for each user, take today's daily snapshot once
 * it's due (unless nothing changed since the last one), then delete old
 * ones. Never throws: the first error (e.g. before migration 0006 has been
 * run) is logged and the step stops for this tick.
 */
export async function takeSnapshots(
  sb: SupabaseClient,
  docs: { user_id: string; rev: number; state: AppState }[],
  instant: string,
): Promise<{ taken: number; pruned: number }> {
  let taken = 0;
  let pruned = 0;
  try {
    for (const doc of docs) {
      const { data, error } = await sb.from("state_snapshots").select(META).eq("user_id", doc.user_id);
      if (error) throw error;
      const existing = (data ?? []).map(toMeta);

      const { due, day } = snapshotDue(doc.state, instant, existing);
      if (due) {
        const hash = stateHash(doc.state);
        if (!unchangedSince(hash, existing)) {
          const { error: insertError } = await sb.from("state_snapshots").insert({
            user_id: doc.user_id,
            day,
            kind: "daily",
            rev: doc.rev,
            hash,
            state: doc.state,
          });
          // 23505: another tick took it a moment ago. Fine.
          if (insertError && insertError.code !== "23505") throw insertError;
          if (!insertError) taken++;
        }
      }

      const old = toPrune(existing, day);
      if (old.length) {
        const { error: deleteError } = await sb.from("state_snapshots").delete().in("id", old);
        if (deleteError) throw deleteError;
        pruned += old.length;
      }
    }
  } catch (e) {
    console.error("snapshots skipped", (e as { message?: string }).message ?? String(e));
  }
  return { taken, pruned };
}

/** The signed-in user behind a request's bearer token, or null. */
export async function userFromRequest(sb: SupabaseClient, request: Request) {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

export class RestoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Restore one of the user's snapshots: keep the current document as a
 * "pre-restore" snapshot, then save the snapshot's state with rev + 1.
 */
export async function restoreForUser(
  sb: SupabaseClient,
  userId: string,
  snapshotId: number,
): Promise<{ rev: number; state: AppState }> {
  const { data: snap, error } = await sb
    .from("state_snapshots")
    .select("state")
    .eq("id", snapshotId)
    .eq("user_id", userId) // never someone else's
    .maybeSingle();
  if (error) throw error;
  if (!snap) throw new RestoreError("That snapshot doesn't exist (any more).", 404);

  return restoreSnapshot(supabaseRemote(sb, userId), snap.state as AppState, async (doc) => {
    const { error: saveError } = await sb.from("state_snapshots").insert({
      user_id: userId,
      day: toLocal(new Date(), doc.state.settings.timeZone).date,
      kind: "pre-restore",
      rev: doc.rev,
      hash: stateHash(doc.state),
      state: doc.state,
    });
    // Never replace data without keeping the old version first.
    if (saveError) throw saveError;
  });
}
