"use client";

import { useEffect, useRef } from "react";
import { isResolved } from "@/data/notifications";
import type { AppState } from "@/data/state";

/** Wait this long after a state change, so a burst of actions checks once. */
const DEBOUNCE_MS = 1000;

/**
 * Close this device's Cadence notifications whose subject has been dealt
 * with (a glass logged, a dose taken, the block closed). Never throws: no
 * service worker, no notification support or a failure just closes nothing.
 * Returns how many were closed.
 */
export async function closeResolved(state: AppState): Promise<number> {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return 0;
    // getRegistration, not `ready`: `ready` never settles when no worker is registered.
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || typeof reg.getNotifications !== "function") return 0;
    let closed = 0;
    for (const n of await reg.getNotifications()) {
      if (isResolved(n.data, state)) {
        n.close();
        closed++;
      }
    }
    return closed;
  } catch {
    return 0;
  }
}

/**
 * Run `closeResolved` when the app starts, after every state change
 * (debounced) and whenever the page becomes visible again.
 */
export function useNotificationCleanup(state: AppState | null) {
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
    if (!state) return;
    const t = setTimeout(() => void closeResolved(state), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [state]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && latest.current) void closeResolved(latest.current);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
}
