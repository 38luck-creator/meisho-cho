/*
  オフラインでも開けるようにする仕組み。
  アプリを開くたびに新しいファイルを取りに行くので、
  data.js などを直して公開し直せば、次に開いたときに届く。
  つながらないときや遅いときは、前回のファイルで開く。

  新しいファイルと古いファイルが混ざると動かなくなることがあるため、
  全部そろってからまとめて入れ替える。
  ファイルを増やしたときは、FILES に足す。
*/
const CACHE = "landmark-app-v2";
const FILES = ["./", "index.html", "style.css", "data.js", "game.js", "store.js", "photos.js", "app.js", "manifest.webmanifest",
  "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];
const TIMEOUT = 3000;

async function update() {
  const files = await Promise.all(FILES.map(async (file) => {
    const response = await fetch(file, { cache: "no-cache" });
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    const headers = { "Content-Type": response.headers.get("Content-Type") };
    return [file, new Response(await response.blob(), { headers })];
  }));
  const cache = await caches.open(CACHE);
  await Promise.all(files.map(([file, response]) => cache.put(file, response)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(update().then(() => self.skipWaiting()));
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

  let updated = null;
  if (request.mode === "navigate") {
    updated = update().catch(() => {});
    event.waitUntil(updated);
  }
  event.respondWith((async () => {
    if (updated) await Promise.race([updated, new Promise((resolve) => setTimeout(resolve, TIMEOUT))]);
    const cache = await caches.open(CACHE);
    return (await cache.match(request.url, { ignoreSearch: true })) || fetch(request);
  })());
});
