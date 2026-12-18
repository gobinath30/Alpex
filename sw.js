// Alpex mobile – offline: the app files are kept on the phone; data never leaves the phone.
const V = "alpex-m-2";   // change on every app update so the phone stores the new files
const FILES = ["./", "index.html", "app.js", "pdf.js", "data.js", "metrics.js", "logo.jpg", "icon-180.png", "icon-192.png", "icon-512.png", "manifest.webmanifest"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k))))); self.clients.claim(); });
// offline first: always open from the phone's own copy (instant, no internet needed); if online, quietly fetch a newer copy for next time
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(hit => {
    const net = fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); } return r; }).catch(() => null);
    return hit || net.then(r => r || caches.match("index.html"));
  }));
});
