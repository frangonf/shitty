/// <reference lib="webworker" />
// This worker belongs exclusively to the standalone Potty example.
declare const __GUEST_FILES__: { url: string; integrity: string }[];
declare const __GUEST_REV__: string;
const scope = self as unknown as ServiceWorkerGlobalScope;
const prefix = "shittyui-guest-";
const revision = prefix + __GUEST_REV__;
const paths = new Set(__GUEST_FILES__.map((file) => file.url));

scope.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(revision);
      // addAll is atomic and verifies each response before committing it.
      await cache.addAll(
        __GUEST_FILES__.map(
          ({ url, integrity }) =>
            new Request(url, {
              integrity,
              cache: "no-store",
              credentials: "omit",
              redirect: "error",
            }),
        ),
      );
    })(),
  );
});

// Let existing clients finish on their original build before replacing it.
scope.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(prefix) && name !== revision)
          await caches.delete(name);
      }
    })(),
  );
});

// The page can't tell which cache belongs to this worker. Answer for it.
scope.addEventListener("message", (event) => {
  const port = event.ports[0];
  if (event.data !== "saved" || !port) return;
  event.waitUntil(
    (async () => {
      const stored =
        (await caches.has(revision)) &&
        (await (await caches.open(revision)).keys()).length >= paths.size;
      port.postMessage(stored);
    })(),
  );
});

scope.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin || url.search) return;
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!paths.has(path)) return;
  event.respondWith(
    (async () =>
      (await caches.match(path, { cacheName: revision })) ?? fetch(request))(),
  );
});
export {};
