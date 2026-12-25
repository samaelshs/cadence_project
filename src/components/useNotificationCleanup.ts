"use client";

import { useEffect, useRef } from "react";
import { buildCard, CARD_TAG } from "@/data/card";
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
 * Rewrite the summary card (ADR 0021) with this device's state, silently, if
 * it's showing and out of date. Never brings back a card that was swiped
 * away: the server's next change does. Never throws.
 */
export async function refreshCard(state: AppState): Promise<boolean> {
  try {
    // Example data (signed out) says nothing about the account the card is for.
    if (state.seedSource === "example") return false;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return false;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || typeof reg.getNotifications !== "function") return false;
    const [shown] = await reg.getNotifications({ tag: CARD_TAG });
    const card = shown && buildCard(state, new Date().toISOString());
    if (!card || (shown.title === card.title && shown.body === card.body)) return false;
    await reg.showNotification(card.title, {
      body: card.body,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: CARD_TAG,
      silent: true,
      data: { url: "/" },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Run `closeResolved` when the app starts, after every state change
 * (debounced) and whenever the page becomes visible again. The card is
 * refreshed only after a change: the state loaded at start may be older than
 * the one the server built the card from.
 */
export function useNotificationCleanup(state: AppState | null) {
  const latest = useRef(state);
  const first = useRef<AppState | null>(null);
  useEffect(() => {
    latest.current = state;
    if (!state) return;
    first.current ??= state;
    const changed = state !== first.current;
    const t = setTimeout(() => {
      void closeResolved(state);
      if (changed) void refreshCard(state);
    }, DEBOUNCE_MS);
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
