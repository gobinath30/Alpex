// Alpex mobile – offline: the app files are kept on the phone; data never leaves the phone.
const V = "alpex-m-15";   // change on every app update so the phone stores the new files
const RC = "alpex-reader-1";   // bill reader files (~8 MB): own store, kept across app updates; change only when the files in reader/ change
const FILES = ["./", "index.html", "app.js", "billread.js", "pdf.js", "xlsx.js","data.js", "pdf-lib.min.js", "metrics.js", "logo.jpg", "icon-180.png", "icon-192.png", "icon-512.png", "manifest.webmanifest"];
// store every app file on the phone, one by one (addAll refuses "./" + "index.html" as a duplicate in Chrome)
self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(V);
    for (const f of FILES) {   // one after the other: never two writes of the same file at once
      const r = await fetch(f, {cache: "reload"}); if (!r.ok) throw new Error(f + " " + r.status);
      await c.delete(f); await c.put(f, r);
    }
  })());
  self.skipWaiting();
});
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== RC).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  if (new URL(e.request.url).pathname.includes("/reader/")) {   // reader files never change under the same name: fetch once, then always from the phone
    e.respondWith(caches.open(RC).then(c => c.match(e.request, {ignoreSearch: true}).then(hit => hit || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
  // offline first: always open from the phone's own copy (instant, no internet needed); if online, quietly fetch a newer copy for next time
  e.respondWith(caches.match(e.request, {ignoreSearch: true}).then(hit => {
    const net = fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(e.request, c)); } return r; }).catch(() => null);
    return hit || net.then(r => r || caches.match("index.html"));
  }));
});
