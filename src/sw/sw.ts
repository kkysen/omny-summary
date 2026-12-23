/**
 * The service worker, which saves the website itself, so the page can tell when there's a new version.
 * It never sees the user's files, and only asks for the website's own.
 */
import type { Precache } from "./precache.ts";

declare const self: ServiceWorkerGlobalScope;

/** `scripts/build.ts` fills this in. */
declare const __PRECACHE__: Precache;

const { id, files } = __PRECACHE__;

/** Every site on `kkysen.github.io` shares the same caches, so only ever touch the ones with this prefix. */
const CACHE_PREFIX = "omny-summary-";
const CACHE_NAME = `${CACHE_PREFIX}${id}`;

function urlOf(path: string): string {
  return new URL(path, self.registration.scope).href;
}

async function save(): Promise<void> {
  const cache = await caches.open(CACHE_NAME);
  // GitHub Pages lets browsers reuse files for 10 minutes, so skip their copies.
  // If a file is still from another version, its integrity fails, and the browser installs this again later.
  await cache.addAll(
    Object.entries(files).map(
      ([path, integrity]) =>
        new Request(urlOf(path), { cache: "reload", integrity }),
    ),
  );
}

async function deleteOldVersions(): Promise<void> {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)),
  );
}

async function respond(request: Request, path: string): Promise<Response> {
  const cache = await caches.open(CACHE_NAME);
  return (await cache.match(urlOf(path))) ?? fetch(request);
}

self.addEventListener("install", (event) => event.waitUntil(save()));

self.addEventListener("activate", (event) =>
  event.waitUntil(deleteOldVersions()),
);

// A new version waits until the user reloads to it, or until the old one is closed everywhere.
self.addEventListener("message", (event) => {
  if (event.data === "activate") {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  const url = `${origin}${pathname}`;
  const { scope } = self.registration;
  if (request.method !== "GET" || !url.startsWith(scope)) {
    return;
  }
  const path = url.slice(scope.length).replace(/^index\.html$/, "");
  if (Object.hasOwn(files, path)) {
    event.respondWith(respond(request, path));
  }
});
