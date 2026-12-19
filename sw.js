/*
  オフラインでも開けるようにする仕組み。
  ネットにつながるときは新しいファイルを取りに行くので、
  data.js などを直して公開し直せば、次に開いたときに届く。
  つながらないときや遅いときは、前回のファイルで開く。
*/
const CACHE = "landmark-app-v1";
const FILES = ["./", "index.html", "style.css", "data.js", "store.js", "app.js", "manifest.webmanifest",
  "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];
const TIMEOUT = 3000;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys
      .filter((k) => k.startsWith("landmark-app-") && k !== CACHE)
      .map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;

  const fromNetwork = (async () => {
    const response = await fetch(request.url, { cache: "no-cache" });
    if (response.ok) await (await caches.open(CACHE)).put(request.url, response.clone());
    return response;
  })();
  event.waitUntil(fromNetwork.catch(() => {}));

  event.respondWith((async () => {
    const cached = await caches.match(request.url, { ignoreSearch: true });
    if (!cached) return fromNetwork;
    const timer = new Promise((resolve) => setTimeout(() => resolve(cached), TIMEOUT));
    const network = fromNetwork.then((r) => (r.ok ? r : cached)).catch(() => cached);
    return Promise.race([network, timer]);
  })());
});
