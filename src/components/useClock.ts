"use client";

import { useSyncExternalStore } from "react";
import { toLocal } from "@/engine/time";

const TICK_MS = 15_000;

function subscribe(onTick: () => void) {
  const id = setInterval(onTick, TICK_MS);
  return () => clearInterval(id);
}

/** Current time, refreshed every 15 s. Null during server rendering. */
export function useClock(timeZone: string | undefined) {
  const tick = useSyncExternalStore(
    subscribe,
    () => Math.floor(Date.now() / TICK_MS),
    () => null,
  );
  if (tick === null || !timeZone) return null;
  const now = new Date();
  const local = toLocal(now, timeZone);
  return { instant: now.toISOString(), today: local.date, minutes: local.minutes };
}

export type Clock = NonNullable<ReturnType<typeof useClock>>;

/** Seconds since a start instant, refreshed every second (for timers). */
export function useElapsedSeconds(startedAt: string | undefined) {
  return useSyncExternalStore(
    (cb) => {
      const id = setInterval(cb, 1000);
      return () => clearInterval(id);
    },
    () => (startedAt ? Math.max(0, Math.floor((Date.now() - Date.parse(startedAt)) / 1000)) : 0),
    () => 0,
  );
}
