"use client";

import { useSyncExternalStore } from "react";
import type { Seed } from "@/domain/types";
import { initState, mergeSeed, stamp, type AppState } from "./state";

/**
 * v0.1 persistence: the app state lives in this device's localStorage.
 * React reads it through useSyncExternalStore, the standard hook for
 * subscribing to data that lives outside React. The Supabase version
 * will keep the same `update(fn)` API and change only where state is saved.
 */

const KEY = "cadence:v1";
let state: AppState | null = null;
const listeners = new Set<() => void>();

function load(seed: Seed): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as AppState;
      if (saved.version === 1) {
        return saved.seedStamp === stamp(seed) ? saved : mergeSeed(saved, seed);
      }
    }
  } catch {
    /* corrupt or unavailable storage: start fresh */
  }
  return initState(seed);
}

function save(s: AppState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Keep tabs in sync: another tab saving fires a "storage" event here.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY && e.newValue) {
      state = JSON.parse(e.newValue);
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Apply a pure action (old state → new state), save it, re-render. */
export function update(action: (s: AppState) => AppState) {
  if (!state) return;
  state = action(state);
  save(state);
  listeners.forEach((l) => l());
}

/** Wipe local data and start again from the seed. */
export function reset(seed: Seed) {
  state = initState(seed);
  save(state);
  listeners.forEach((l) => l());
}

/** The current app state; null during server rendering. */
export function useCadence(seed: Seed): AppState | null {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!state) {
        state = load(seed);
        save(state);
      }
      return state;
    },
    () => null,
  );
}
