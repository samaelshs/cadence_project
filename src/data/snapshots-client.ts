"use client";

import type { AppState } from "./state";
import {
  exportFile,
  restoredLocal,
  snapshotFile,
  type DataFile,
  type SnapshotKind,
  type SnapshotMeta,
} from "./snapshots";
import { accessToken, currentLocal, replaceLocal, withSyncPaused } from "./store";
import { getSupabase } from "./supabase";

/** Browser side of export, snapshots and restore (ADR 0017). */

/** Save a file through the browser's download. */
function download(file: DataFile) {
  const url = URL.createObjectURL(new Blob([file.json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file.filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "Download my data": this device's copy, signed in or not. */
export function downloadMyData() {
  const local = currentLocal();
  if (local) download(exportFile(local, new Date().toISOString()));
}

/** The signed-in user's snapshots, newest first (read through their own session: RLS). */
export async function listSnapshots(): Promise<SnapshotMeta[]> {
  const sb = getSupabase();
  if (!sb) return [];
  const { data, error } = await sb
    .from("state_snapshots")
    .select("id, day, kind, taken_at, rev")
    .order("taken_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: Number(r.id),
    day: r.day,
    kind: r.kind as SnapshotKind,
    takenAt: r.taken_at,
    rev: Number(r.rev),
  }));
}

export async function downloadSnapshot(meta: SnapshotMeta) {
  const sb = getSupabase();
  if (!sb) return;
  const { data, error } = await sb.from("state_snapshots").select("state").eq("id", meta.id).single();
  if (error) throw new Error(error.message);
  download(snapshotFile(meta, data.state as AppState));
}

/**
 * Restore a snapshot: the server keeps the current document as a
 * "pre-restore" snapshot and saves this one with a higher rev; this device
 * then takes it and drops its unsynced actions. Sync is paused meanwhile.
 */
export async function restore(meta: SnapshotMeta) {
  await withSyncPaused(async () => {
    const token = await accessToken();
    if (!token) throw new Error("Sign in to restore a snapshot.");
    const res = await fetch("/api/snapshots/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ id: meta.id }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.state || typeof body.rev !== "number")
      throw new Error(body?.error ?? `Restore failed (${res.status}).`);
    replaceLocal(restoredLocal({ rev: body.rev, state: body.state as AppState }));
  });
}
