"use client";

import { useSyncExternalStore } from "react";
import type { Seed } from "@/domain/types";
import { initState, reduce, stamp, type Action, type AppState, type SeedSource } from "./state";
import { getSupabase } from "./supabase";
import { supabaseRemote } from "./supabase-remote";
import { rebase, syncOnce, type Local, type SyncOutcome } from "./sync";

/**
 * The client-side store.
 *
 * - State lives on the device (localStorage) so the app works offline.
 * - Every change is an Action: applied locally at once, queued, and
 *   synced to Supabase when signed in (ADR 0003).
 * - React reads it through useSyncExternalStore, the standard hook for
 *   data that lives outside React.
 */

const KEY = "cadence:v2";
const LEGACY_KEY = "cadence:v1";
const SYNC_EVERY_MS = 60_000;

export interface SyncStatus {
  /** local: no Supabase configured. */
  mode: "local" | "signed-out" | "signed-in";
  email?: string;
  phase: "idle" | "syncing" | "error" | "offline";
  lastOutcome?: SyncOutcome;
  lastSyncedAt?: string;
  message?: string;
  pending: number;
}

let local: Local | null = null;
let status: SyncStatus = { mode: "local", phase: "idle", pending: 0 };
let userId: string | null = null;
let started = false;
/** Bumped when the local copy is replaced wholesale (restore): an older sync's result is then dropped. */
let generation = 0;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

function setStatus(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch, pending: local?.pending.length ?? 0 };
  emit();
}

// ------------------------------------------------------------ persistence

function read(seed: Seed, source: SeedSource): Local {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Local;
    const legacy = localStorage.getItem(LEGACY_KEY);
    if (legacy) {
      // v1 stored the bare state. Keep its progress.
      const state = JSON.parse(legacy) as AppState;
      return { state: { ...state, seedSource: state.seedSource ?? source }, rev: 0, pending: [] };
    }
  } catch {
    /* corrupt or unavailable storage: start fresh */
  }
  return { state: initState(seed, source), rev: 0, pending: [] };
}

function write() {
  if (!local) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(local));
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* storage full or blocked: keep working in memory */
  }
}

// ------------------------------------------------------------ actions

/** Queue actions only when they can reach an account. */
const shouldQueue = () => userId !== null || (local?.rev ?? 0) > 0;

/** Apply an action locally, save it, and schedule a sync. */
export function dispatch(action: Action) {
  if (!local) return;
  local = {
    ...local,
    state: reduce(local.state, action),
    pending: shouldQueue() ? [...local.pending, action] : local.pending,
  };
  write();
  setStatus({});
  scheduleSync(800);
}

/** Wipe this device's copy. If signed in, the account's data comes back on the next sync. */
export function reset(seed: Seed, source: SeedSource) {
  local = { state: initState(seed, source), rev: 0, pending: [] };
  write();
  setStatus({});
  scheduleSync(0);
}

/** This device's copy, for "Download my data". */
export const currentLocal = (): Local | null => local;

/**
 * Take a restored document (ADR 0017): replace this device's copy and drop
 * its unsynced actions, as the user confirmed. A sync still in flight from
 * before is ignored.
 */
export function replaceLocal(next: Local) {
  generation++;
  local = next;
  write();
  setStatus({ phase: "idle", lastOutcome: "pulled", lastSyncedAt: new Date().toISOString(), message: undefined });
}

/** The signed-in user's access token, for the app's own API routes. */
export async function accessToken(): Promise<string | null> {
  const sb = getSupabase();
  if (!sb || !userId) return null;
  const { data } = await sb.auth.getSession();
  return data.session?.access_token ?? null;
}

// ------------------------------------------------------------ sync

type SavedListener = (actions: Action[], state: AppState) => void;
const savedListeners = new Set<SavedListener>();

/** Be told which of this device's actions have just reached the account. */
export function onSaved(listener: SavedListener) {
  savedListeners.add(listener);
  return () => savedListeners.delete(listener);
}

let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
let again = false;
/** While a restore runs, no sync starts, so none can save this device's old actions on top of it. */
let paused = false;
/** Resolves when the sync in flight (if any) has finished. */
let idle: Promise<void> = Promise.resolve();
let markIdle = () => {};

/**
 * Run `fn` (a restore) with syncing paused: waits for a sync in flight,
 * keeps new ones from starting, and syncs again afterwards.
 */
export async function withSyncPaused<T>(fn: () => Promise<T>): Promise<T> {
  paused = true;
  clearTimeout(timer);
  try {
    await idle;
    return await fn();
  } finally {
    paused = false;
    scheduleSync(0);
  }
}

function scheduleSync(delay: number) {
  clearTimeout(timer);
  timer = setTimeout(runSync, delay);
}

/** Sync now, e.g. right after the server changed the state. */
export function syncNow(): Promise<void> {
  return runSync();
}

async function runSync() {
  const sb = getSupabase();
  if (!sb || !userId || !local || paused) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  idle = new Promise((resolve) => (markIdle = resolve));
  const snapshot = local;
  const gen = generation;
  setStatus({ phase: "syncing" });
  try {
    const result = await syncOnce(snapshot, supabaseRemote(sb, userId));
    if (gen !== generation) return; // replaced by a restore meanwhile: this result is stale
    // Actions taken while the request was in flight: replay them on the result.
    const extra = local.pending.slice(snapshot.pending.length);
    local = {
      state: rebase(result.local.state, extra),
      rev: result.local.rev,
      pending: [...result.local.pending, ...extra],
    };
    write();
    setStatus({
      phase: "idle",
      lastOutcome: result.outcome,
      lastSyncedAt: new Date().toISOString(),
      message:
        result.outcome === "no-remote-data"
          ? "Your account is empty and this page only has example data. On the laptop, run `npm run dev`, open http://localhost:3000 and sign in there: that uploads your real data."
          : undefined,
    });
    if (result.outcome === "saved" || result.outcome === "uploaded")
      savedListeners.forEach((l) => l(snapshot.pending, result.local.state));
  } catch (e) {
    if (gen !== generation) return;
    setStatus({
      phase: navigator.onLine ? "error" : "offline",
      message: e instanceof Error ? e.message : String(e),
    });
  } finally {
    running = false;
    markIdle();
    if (again || (local?.pending.length ?? 0) > snapshot.pending.length) {
      again = false;
      scheduleSync(500);
    }
  }
}

/** Wire up auth and sync triggers once, in the browser. */
function start() {
  if (started) return;
  started = true;
  const sb = getSupabase();
  if (!sb) return;

  setStatus({ mode: "signed-out" });
  sb.auth.onAuthStateChange((_event, session) => {
    const id = session?.user.id ?? null;
    const changed = id !== userId;
    userId = id;
    setStatus({ mode: id ? "signed-in" : "signed-out", email: session?.user.email });
    if (id && changed) scheduleSync(0);
    // After arriving from the email link, drop "?code=…" from the address bar.
    if (id && new URL(window.location.href).searchParams.has("code")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") scheduleSync(0);
  });
  window.addEventListener("online", () => scheduleSync(0));
  setInterval(() => scheduleSync(0), SYNC_EVERY_MS);
}

// ------------------------------------------------------------ auth

export async function sendCode(email: string) {
  const sb = getSupabase();
  if (!sb) throw new Error("Sync is not configured");
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: window.location.origin },
  });
  if (error) throw error;
}

export async function verifyCode(email: string, token: string) {
  const sb = getSupabase();
  if (!sb) throw new Error("Sync is not configured");
  const { error } = await sb.auth.verifyOtp({ email, token, type: "email" });
  if (error) throw error;
}

/**
 * Sign out of this device only. Supabase's default ("global") revokes every
 * session of the account, which silently signs out the phone, the laptop and
 * the installed app as soon as their short-lived tokens expire.
 */
export async function signOut() {
  await getSupabase()?.auth.signOut({ scope: "local" });
}

// ------------------------------------------------------------ React hooks

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The current app state; null during server rendering. */
export function useCadence(seed: Seed, source: SeedSource): AppState | null {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!local) {
        local = read(seed, source);
        // A changed seed is applied as an action, so it syncs like any change.
        // Example data is never merged into real data.
        const fresh = stamp(seed) !== local.state.seedStamp;
        if (fresh && (source === "personal" || local.state.seedSource === "example")) {
          local = {
            ...local,
            state: reduce(local.state, { type: "mergeSeed", seed, source }),
            pending: local.rev > 0 ? [...local.pending, { type: "mergeSeed", seed, source }] : local.pending,
          };
        }
        write();
        queueMicrotask(start);
      }
      return local.state;
    },
    () => null,
  );
}

export function useSyncStatus(): SyncStatus | null {
  return useSyncExternalStore(
    subscribe,
    () => status,
    () => null,
  );
}
