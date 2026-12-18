// Service worker: guarda la app para abrir sin conexión y recibe fotos desde «Compartir».
const VERSION = "nutriapp-v1";
const SHELL = ["./", "index.html", "styles.css", "app.js", "logic.js", "api.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== "shared").map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method === "POST" && url.pathname.endsWith("/share-target")) {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const files = form.getAll("image").filter((f) => f && typeof f !== "string");
      const cache = await caches.open("shared");
      for (const k of await cache.keys()) await cache.delete(k); // limpia fotos de un envío anterior
      for (const [i, f] of files.slice(0, 5).entries()) {
        await cache.put(`shared-image-${i}`, new Response(f, { headers: { "Content-Type": f.type || "image/jpeg" } }));
      }
      return Response.redirect("./?shared=1", 303);
    })());
    return;
  }
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // las APIs van siempre a la red
  e.respondWith(fetch(e.request)
    .then((r) => { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
