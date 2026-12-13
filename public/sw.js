// Cadence service worker.
// Makes the app installable and shows push notifications sent by the
// server (/api/tick). It deliberately does not cache pages: the app's data
// already lives on the device, and stale code is worse than a reload.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const data = event.data ? event.data.json() : {};
  const water = data.water;
  event.waitUntil(
    self.registration.showNotification(data.title || "Cadence", {
      body: data.body || "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: data.tag,
      // Same tag replaces the previous nudge; make the new one alert again unless silent.
      renotify: !!data.tag && !data.silent,
      silent: !!data.silent,
      requireInteraction: !!data.urgent,
      actions: water
        ? [
            { action: "drank", title: `Drank ${water.glassMl} ml` },
            { action: "skip", title: "Skip" },
          ]
        : [],
      data: { url: data.url || "/", water },
    }),
  );
});

function openApp(url) {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
    const target = new URL(url, self.location.origin);
    const open = wins.find((w) => new URL(w.url).origin === target.origin);
    return open ? open.navigate(target.href).then((w) => (w || open).focus()) : self.clients.openWindow(target.href);
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url = "/", water } = event.notification.data || {};

  // Hydration buttons: record the answer on the server, without opening the app.
  if (water && (event.action === "drank" || event.action === "skip")) {
    const ml = event.action === "drank" ? water.glassMl : 0;
    event.waitUntil(
      fetch("/api/water", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: water.token, ml }),
      })
        .then((res) => {
          if (!res.ok) throw new Error(String(res.status));
        })
        // Offline or failed: let the app record it instead.
        .catch(() => openApp(`/?water=${ml}&nudge=${encodeURIComponent(water.key)}`)),
    );
    return;
  }

  // Tapping a water nudge itself opens the water panel (other amounts).
  event.waitUntil(openApp(water ? `/?water=open&nudge=${encodeURIComponent(water.key)}` : url));
});
