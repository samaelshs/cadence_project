"use client";

import { useEffect } from "react";

/** Registers /sw.js, which makes the app installable and receives push. */
export function ServiceWorker() {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
        /* not fatal: the app works without it */
      });
    }
  }, []);
  return null;
}
