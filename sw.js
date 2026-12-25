// Keeps the page itself for when there is no internet. What Gumroad answers is never kept here.
const CACHE = "phone-3";
const FILES = ["./", "phone.css", "phone.js", "core.js", "sales.js", "products.js", "create.js", "making.js", "pictures.js", "manage.js", "changes.js", "prices.js", "lock.js", "api.js", "digest.js", "words.js", "manifest.webmanifest", "icons/icon-192.png"];

self.addEventListener("install", (event) => event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", (event) => event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name.startsWith("phone-") && name !== CACHE).map((name) => caches.delete(name)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(
    // Always asks whether there is a newer file, so files of two versions are never mixed.
    fetch(event.request.url, { cache: "no-cache" })
      .then(async (response) => {
        if (response.ok) await (await caches.open(CACHE)).put(event.request, response.clone());
        return response;
      })
      .catch(async () => (await caches.match(event.request, { ignoreSearch: true })) ?? Response.error()),
  );
});
