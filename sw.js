// Lets Piano Guide open offline once installed.
// Online it always fetches the newest files (so new songs and edits show up right away)
// and keeps a copy of each one; offline it uses those copies.
const CACHE = "piano-guide-v1";
const APP_FILES = [
  "./",
  "./style.css",
  "./script.js",
  "./song-picker.js",
  "./voice.js",
  "./voice-help.js",
  "./songs/list.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (req.headers.has("range")) return; // audio seeking: leave it to the browser

  // Songs load as songs/x.js?t=<time>; keep one copy per file, whatever the ?t= is.
  const key = url.origin + url.pathname;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.status === 200) {
          const copy = res.clone();
          event.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)));
        }
        return res;
      })
      .catch(() =>
        caches.match(key).then((hit) => hit || (req.mode === "navigate" ? caches.match("./") : Response.error()))
      )
  );
});
