// Keeps the app working with no internet or a weak signal (e.g. at the track). The saved copy always opens first;
// a new version is fetched in the background and shown once all of it has arrived.
// The offline copy is saved in one go when a new version installs, so it can never be a mix of old and new files.
// Change the number in CACHE with every change to the app.
const CACHE = "bpd-gauge-v36";
const FILES = ["./", "index.html", "app.js", "haltech.js", "gauge.js", "demo.js", "cars.js", "logs.js", "keys.js", "bpddot.ttf", "logo-flames.png", "manifest.webmanifest",
  "icon-192.png", "icon-512.png", "icon-maskable-512.png"];
// "reload" skips the browser's own 10-minute cache.
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => c.add(new Request(f, { cache: "reload" })))))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request, { cache: "no-cache" })));
});
