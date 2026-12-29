// Focus Tasks: the small helper that lets your phone install the page as an app.
// It only handles the page's own files (always fetching the newest copy, with the last copy
// as a fallback when you're offline). It never touches sign-in or your OneDrive data.
const CACHE = "focus-tasks-v28";
// The two Bibles (BSB, KJV) never change, so they're kept apart and survive updates: downloaded once, then offline.
const BIBLES = "focus-bibles-v1";
const FILES = ["./", "index.html", "boot.js?v=28", "native.js?v=28", "app.js?v=28", "reminders.js?v=28", "logic.js?v=28", "config.js?v=28", "msal-browser.min.js?v=28", "manifest.json", "icon-192.png", "icon-512.png",
  "training.css?v=28", "training-data.js?v=28", "footnotes.js?v=28", "training-reader.js?v=28", "training-ui.js?v=28", "scripture.js?v=28",
  "fonts/literata-latin-wght-normal.woff2", "fonts/literata-latin-wght-italic.woff2", "fonts/literata-latin-ext-wght-normal.woff2", "fonts/literata-latin-ext-wght-italic.woff2",
  "fonts/literata-greek-wght-normal.woff2", "fonts/literata-greek-wght-italic.woff2", "fonts/source-serif-4-latin-wght-normal.woff2", "fonts/source-serif-4-latin-wght-italic.woff2",
  "fonts/source-serif-4-greek-wght-normal.woff2", "fonts/source-serif-4-greek-wght-italic.woff2", "fonts/atkinson-hyperlegible-latin-400-normal.woff2",
  "fonts/atkinson-hyperlegible-latin-400-italic.woff2", "fonts/atkinson-hyperlegible-latin-700-normal.woff2"];

self.addEventListener("install", event => {
  // One missing file (say, a font) never stops the update.
  event.waitUntil(caches.open(CACHE).then(cache => Promise.all(FILES.map(f => cache.add(f).catch(() => {})))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== BIBLES).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin) return; // Microsoft and OneDrive: hands off
  if (url.pathname.includes("/bible/")) {
    event.respondWith(caches.open(BIBLES).then(cache => cache.match(event.request).then(hit => hit || fetch(event.request).then(response => {
      if (response.ok) cache.put(event.request, response.clone());
      return response;
    }))));
    return;
  }
  event.respondWith(
    // Always ask for the newest copy (never an old one from the browser's own cache), so the files always match.
    fetch(event.request, { cache: "no-cache" })
      .then(response => {
        const copy = response.clone();
        if (response.ok) caches.open(CACHE).then(cache => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request).then(hit => hit || caches.match("index.html")))
  );
});
