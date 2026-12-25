// Trientes service worker. Lives at /sw.js so it can claim the root scope.
// Responsibilities: web push (show + open), and since slice IW — work without
// network for the documents a person shows at a door: ticket, pass card and
// receipt copy. Those are bearer pages by design (the screenshot is meant to
// work), so caching them on the device leaks nothing new. Personal cabinet pages
// are NOT cached: on a shared device they would outlive a sign-out.

const DOCS = "trn-docs-v1";
const STATIC = "trn-static-v1";
const OFFLINE_URL = "/offline.html";
const DOC_RE = /^\/[a-zA-Z-]+\/(ticket|receipt)\/[^/]+$|^\/[a-zA-Z-]+\/pass\/(?!activate$)[^/]+$/;
const DOCS_MAX = 40;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STATIC).then((c) => c.add(OFFLINE_URL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([DOCS, STATIC]);
      for (const key of await caches.keys()) if (!keep.has(key)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - DOCS_MAX; i++) await cache.delete(keys[i]);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Chunks and fonts are content-addressed: once fetched they never change, so
  // the copy kept here is what lets a cached ticket render with styles offline.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.open(STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      }),
    );
    return;
  }

  if (req.mode !== "navigate") return;

  if (DOC_RE.test(url.pathname)) {
    // Network first: the ticket must show the fresh state (paid, attended) when
    // there is network, and the last seen state when there is none.
    event.respondWith(
      (async () => {
        const cache = await caches.open(DOCS);
        try {
          const res = await fetch(req);
          if (res.ok) {
            await cache.put(url.pathname, res.clone());
            await trim(cache);
          }
          return res;
        } catch (_) {
          const hit = await cache.match(url.pathname);
          if (hit) return hit;
          return (await caches.match(OFFLINE_URL)) || Response.error();
        }
      })(),
    );
    return;
  }

  // Any other page without network: say so in words instead of the browser's
  // dinosaur, and point to what does work offline.
  event.respondWith(
    fetch(req).catch(async () => (await caches.match(OFFLINE_URL)) || Response.error()),
  );
});

self.addEventListener("push", (event) => {
  let payload = { title: "Trientes", body: "", url: "/" };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch (_) {
    // Not JSON — fall back to plain text body.
    if (event.data) payload.body = event.data.text();
  }
  const { title, body, url, tag, icon, badge } = payload;
  event.waitUntil(
    self.registration.showNotification(title || "Trientes", {
      body: body || "",
      tag: tag || undefined,
      icon: icon || "/icon.png",
      badge: badge || "/icon.png",
      data: { url: url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data?.url || "/";
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of all) {
        // If a tab is already open at our origin, focus it and navigate.
        if ("focus" in client) {
          try {
            await client.focus();
            if ("navigate" in client) await client.navigate(target);
            return;
          } catch (_) { /* fall through */ }
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
