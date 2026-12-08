// Character Forge offline cache.
// Serves the saved copy right away (works with no signal), then fetches a
// fresh copy in the background. If the fresh page differs from the saved
// one, open tabs are told so they can offer a reload.
const CACHE = "cf-v1.0";
const FLAG = "./__cf-update-ready";
const FILES = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// A page asks once it has loaded, in case the check finished before it existed.
self.addEventListener("message", (e) => {
  if (!e.data || e.data.type !== "cf-check") return;
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.match(FLAG))
      .then((hit) => { if (hit && e.source) e.source.postMessage({ type: "cf-update" }); })
  );
});

async function tellClients() {
  const list = await self.clients.matchAll({ type: "window" });
  for (const c of list) c.postMessage({ type: "cf-update" });
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  const nav = req.mode === "navigate";
  const key = nav ? "./" : req;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(key, { ignoreSearch: true });
      // This load already gets the newest saved copy.
      if (nav) await cache.delete(FLAG);
      // Read the saved copy now: once it is handed to the page it can't be read again.
      const oldText = nav && hit ? hit.clone().text() : null;
      const fresh = fetch(req)
        .then(async (res) => {
          if (res.ok) {
            if (nav && hit) {
              const [a, b] = await Promise.all([oldText, res.clone().text()]);
              await cache.put(key, res.clone());
              if (a !== b) {
                await cache.put(FLAG, new Response("1"));
                await tellClients();
              }
            } else {
              await cache.put(key, res.clone());
            }
          }
          return res;
        })
        .catch(() => hit || Response.error());
      e.waitUntil(fresh.then(() => {}, () => {}));
      return hit || fresh;
    })
  );
});
