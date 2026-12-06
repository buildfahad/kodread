// Kodread offline support. Books live in IndexedDB already; this keeps the app itself
// (and anything it fetched from a CDN, e.g. Pyodide) available without a network.
//
//   app files (same origin): network first, cached copy if offline or slow (3 s)
//   CDN files (versioned URLs): cache first, they never change
//   cover images from book sites: cache first
//   everything else (Compiler Explorer, searches, downloads): straight to the network

const VERSION = "kodread-v14";
const APP = `${VERSION}-app`, CDN = `${VERSION}-cdn`, COVERS = "kodread-covers";
const CORE = [
  "./", "index.html", "reader.css", "reader.js", "manifest.webmanifest", "sandbox.html", "sandbox.js",
  "lib/annotate.js", "lib/bookcode.js", "lib/darkpage.js", "lib/editor.js", "lib/flowdoc.js", "lib/flowview.js",
  "lib/runners.js", "lib/shell.js", "lib/vfs.js", "lib/discover.js", "lib/covers.js", "lib/narrator.js", "lib/narrator-worker.js", "lib/footnotes.js",
  "vendor/fflate/fflate.umd.js", "vendor/isomorphic-git/isomorphic-git.umd.min.js", "vendor/marked/marked.min.js",
  "vendor/pdfjs/layers.css", "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs",
  "icons/kodread.svg", "icons/kodread-32.png", "icons/kodread-180.png", "icons/kodread-192.png", "icons/kodread-512.png",
];
const CDN_HOSTS = ["cdn.jsdelivr.net", "unpkg.com", "cdnjs.cloudflare.com"];
const COVER_HOSTS = ["standardebooks.org", "archive.org"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("kodread-v") && !k.startsWith(VERSION)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin) return e.respondWith(appFile(req, e));
  if (CDN_HOSTS.includes(url.hostname)) return e.respondWith(cacheFirst(CDN, req));
  if (req.destination === "image" && COVER_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith("." + h))) return e.respondWith(cacheFirst(COVERS, req));
});

async function appFile(req, e) {
  const cache = await caches.open(APP);
  const key = req.mode === "navigate" ? "index.html" : req;
  // no-cache: always ask the server (a cheap 304 if unchanged), never the browser's 10-minute HTTP cache
  const net = fetch(req, { cache: "no-cache" }).then((res) => {
    if (res.ok) e.waitUntil(cache.put(key, res.clone()));
    return res;
  });
  const cached = await cache.match(key, { ignoreSearch: true });
  if (!cached) return net;
  // prefer fresh files, but don't wait long for a slow phone network
  const slow = new Promise((r) => setTimeout(() => r(cached), 3000));
  return Promise.race([net.catch(() => cached), slow]);
}

async function cacheFirst(name, req) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") cache.put(req, res.clone()).catch(() => {});
  return res;
}
