"use client";

import { useEffect, useSyncExternalStore } from "react";
import { mayChangePlan } from "./blocker";
import { accessToken, currentLocal, onSaved, syncNow, useSyncStatus } from "./store";
import { getSupabase } from "./supabase";

/** Browser side of the phone blocker (ADR 0018). */

export interface BlockerSettings {
  urlHint: string;
  enabled: boolean;
  lastSentAt: string | null;
  lastError: string | null;
}

/** undefined: not known (loading, offline, signed out); null: no address saved; "missing": no table yet. */
export type BlockerView = BlockerSettings | null | undefined | "missing";

let view: BlockerView;
const listeners = new Set<() => void>();
const set = (v: BlockerView) => {
  view = v;
  listeners.forEach((l) => l());
};

/** Read the user's own row. The webhook address itself is never fetched. */
export async function loadBlocker(): Promise<void> {
  const sb = getSupabase();
  if (!sb) return;
  const { data, error } = await sb
    .from("phone_blocker")
    .select("url_hint, enabled, last_sent_at, last_error")
    .maybeSingle();
  if (error) {
    if (error.code === "PGRST205" || error.code === "42P01") set("missing");
    return; // offline or similar: keep what we had
  }
  set(
    data && {
      urlHint: data.url_hint,
      enabled: data.enabled,
      lastSentAt: data.last_sent_at,
      lastError: data.last_error,
    },
  );
}

async function post<T>(path: string, body: object): Promise<T> {
  const token = await accessToken();
  if (!token) throw new Error("Sign in first.");
  let res: Response;
  try {
    res = await fetch(`/api/blocker/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      keepalive: true, // finishes even if the app is closed right after
    });
  } catch {
    throw new OfflineError();
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? `The server answered ${res.status}.`);
  return json as T;
}

class OfflineError extends Error {
  constructor() {
    super("Couldn't reach Cadence's server. Check the connection and try again.");
  }
}

export async function saveBlocker(s: { url?: string; enabled?: boolean }) {
  set((await post<{ status: BlockerSettings | null }>("settings", s)).status);
}

export async function sendTest() {
  set((await post<{ status: BlockerSettings | null }>("send", { test: true })).status);
}

/** "Test alarm" (ADR 0022): returns when the phone should ring. */
export const sendTestAlarm = async () => (await post<{ ringAt: string }>("leave", {})).ringAt;

/** Kept until the server has answered, so trying again can't spend a second pass. */
let passId: string | undefined;

/** Use a pass; returns when it ends (epoch seconds). Throws, with what to show, if it wasn't used. */
export async function ignoreBlock(): Promise<number> {
  await syncNow(); // so the server sees what this device sees
  // An earlier try that got through after all is spent: this is a new pass.
  if (currentLocal()?.state.blockPasses?.some((p) => p.id === passId)) passId = undefined;
  passId ??= `p-${crypto.randomUUID()}`;
  try {
    const { passUntil } = await post<{ passUntil: number }>("pass", { id: passId });
    passId = undefined;
    return passUntil;
  } catch (e) {
    if (e instanceof OfflineError)
      throw new Error(
        "Couldn't reach Cadence's server, so the block stays. Trying again won't use a second pass.",
      );
    throw e;
  } finally {
    void syncNow(); // brings the pass into this device's copy
    void loadBlocker();
  }
}

export function useBlocker(): BlockerView {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => view,
    () => undefined,
  );
}

/**
 * Load the settings once signed in, and after a change that can alter the
 * block times has been saved, ask the server to look. Fire and forget: a
 * failure never touches sync, and the tick catches up within 15 minutes.
 */
export function useBlockerSync() {
  const signedIn = useSyncStatus()?.mode === "signed-in";
  useEffect(() => {
    if (!signedIn) {
      set(undefined);
      return;
    }
    void loadBlocker().catch(() => {});
    const stop = onSaved((actions, state) => {
      if (view === null || view === "missing") return; // never set up
      if (!actions.some((a) => mayChangePlan(a, state))) return;
      post<{ status: BlockerSettings | null }>("send", {})
        .then((r) => set(r.status))
        .catch(() => {});
    });
    return () => void stop();
  }, [signedIn]);
}
