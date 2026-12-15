const CACHE_NAME = "sugi-cmms-shell-v15";
const APP_SHELL_URL = "/";
const SHELL_ASSETS = [APP_SHELL_URL, "/manifest.webmanifest", "/requester.webmanifest", "/icons/cmms-icon.svg", "/brand/sugi_logo.png", "/brand/sugi_logo_white.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(SHELL_ASSETS);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
    }).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Leave other origins alone, e.g. the local label print service on 127.0.0.1:9123.
  if (url.origin !== self.location.origin) {
    return;
  }

  if (url.pathname.startsWith("/api") || url.pathname.startsWith("/uploads")) {
    return;
  }

  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(() => caches.match(APP_SHELL_URL)));
    return;
  }

  event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "A CMMS update is available." };
  }

  event.waitUntil(self.registration.showNotification(payload.title || "Sugi CMMS", {
    body: payload.body || "A CMMS update is available.",
    icon: payload.icon || "/icons/cmms-icon.svg",
    badge: payload.badge || "/icons/cmms-icon.svg",
    tag: payload.tag || "sugi-cmms",
    data: { url: payload.url || "/" }
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin);
  const targetUrl = target.href;
  const targetPath = target.pathname + target.search + target.hash;

  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clients) => {
    const appClients = clients.filter((client) => new URL(client.url).origin === self.location.origin);
    // Prefer the window the user last looked at, then any open CMMS window.
    const client = appClients.find((item) => item.focused) || appClients.find((item) => item.visibilityState === "visible") || appClients[0];
    if (client) {
      // The app routes in place (no reload) so unsaved work elsewhere is kept.
      client.postMessage({ type: "sugi:open-url", url: targetPath });
      try { await client.focus(); } catch { /* focus can be refused; the route still changes */ }
      return;
    }
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  }));
});
