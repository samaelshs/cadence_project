"use client";

import { useState } from "react";
import type { SnapshotMeta } from "@/data/snapshots";
import { downloadMyData, downloadSnapshot, listSnapshots, restore } from "@/data/snapshots-client";
import { useSyncStatus } from "@/data/store";

/**
 * "Your data" in the footer (ADR 0017): download this device's data as
 * JSON; when signed in, the daily snapshots with download and restore.
 */
export function YourData({ timeZone }: { timeZone: string }) {
  const status = useSyncStatus();
  const signedIn = status?.mode === "signed-in";
  const [snapshots, setSnapshots] = useState<SnapshotMeta[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const when = (s: SnapshotMeta) =>
    new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }).format(Date.parse(s.takenAt));

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const load = () => run(async () => setSnapshots(await listSnapshots()));

  const btn = "rounded border border-zinc-700 px-2 py-1 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40";
  return (
    <details
      className="w-full text-xs text-zinc-500"
      onToggle={(e) => {
        if (e.currentTarget.open && signedIn && snapshots === null) load();
      }}
    >
      <summary className="cursor-pointer select-none hover:text-zinc-300">Your data</summary>
      <div className="mt-2 flex flex-col gap-3 rounded-lg border border-zinc-800 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btn} onClick={downloadMyData}>
            Download my data (JSON)
          </button>
          <span>This device&apos;s copy, including changes not synced yet.</span>
        </div>

        {signedIn ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold uppercase tracking-wider text-zinc-400">Snapshots</span>
              <button type="button" className="underline hover:text-zinc-300" disabled={busy} onClick={load}>
                refresh
              </button>
            </div>
            <p>
              One a day from 03:00, kept 30 days. Restoring one keeps your current data as a snapshot first.
            </p>
            {snapshots === null ? (
              <p>{busy ? "Loading…" : ""}</p>
            ) : snapshots.length === 0 ? (
              <p>No snapshots yet.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {snapshots.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 flex-1 text-zinc-300">
                      {when(s)}
                      <span className="text-zinc-500">
                        {" "}
                        · rev {s.rev}
                        {s.kind === "pre-restore" && " · before a restore"}
                      </span>
                    </span>
                    <button
                      type="button"
                      className={btn}
                      disabled={busy}
                      onClick={() => run(() => downloadSnapshot(s))}
                      aria-label={`Download the snapshot from ${when(s)}`}
                    >
                      download
                    </button>
                    <button
                      type="button"
                      className={btn}
                      disabled={busy}
                      aria-label={`Restore the snapshot from ${when(s)}`}
                      onClick={() => {
                        if (
                          !confirm(
                            `Replace your data with the snapshot from ${when(s)}? Changes not synced from this device are discarded. Your current data is saved as a snapshot first, so this can be undone.`,
                          )
                        )
                          return;
                        setNote(null);
                        run(async () => {
                          await restore(s);
                          setNote(`Restored the snapshot from ${when(s)}.`);
                          setSnapshots(await listSnapshots());
                        });
                      }}
                    >
                      restore
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : status?.mode === "signed-out" ? (
          <p>Sign in to see the daily snapshots of your account.</p>
        ) : null}
        {note && <p className="text-emerald-400">{note}</p>}
        {error && <p className="text-rose-300">{error}</p>}
      </div>
    </details>
  );
}
