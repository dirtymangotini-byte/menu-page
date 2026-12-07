// App shell only. Other restaurants' menu pages are never cached here.
// Bump VERSION whenever the shell file list or its behaviour changes.
const VERSION = 'v3';
const CACHE = `menu-shell-${VERSION}`;

const SHELL = [
  './',
  './index.html',
  './app.css',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-192.png',
  './icons/maskable-512.png',
  './src/app.js',
  './src/flow.js',
  './src/fetch/budget.js',
  './src/fetch/job.js',
  './src/fetch/links.js',
  './src/fetch/memory.js',
  './src/fetch/routes.js',
  './src/parse/currency.js',
  './src/parse/dish.js',
  './src/parse/gate.js',
  './src/parse/index.js',
  './src/parse/jsonld.js',
  './src/parse/merge.js',
  './src/parse/microdata.js',
  './src/parse/pdftext.js',
  './src/parse/prices.js',
  './src/parse/text.js',
  './src/parse/wording.js',
  './src/pdf/read.js',
  './src/store/filters.js',
  './src/store/library.js',
  './src/store/samples.js',
  './src/store/schema.js',
  './src/store/search.js',
  './src/store/transfer.js',
  './src/ui/dom.js',
  './src/ui/filterbar.js',
  './src/ui/library.js',
  './src/ui/picture.js',
  './src/ui/preview.js',
  './src/ui/progress.js',
  './src/ui/start.js',
  './vendor/pdfjs/pdf.min.mjs',
  './vendor/pdfjs/pdf.worker.min.mjs',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('menu-shell-') && key !== CACHE)
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
  })());
});

async function cacheResponse(request, response) {
  if (response && response.ok) {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

async function navigationResponse(request) {
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) {
      const cache = await caches.open(CACHE);
      await cache.put('./index.html', fresh.clone());
      return fresh;
    }
  } catch {
    // Offline: fall through to the cached shell.
  }
  const cache = await caches.open(CACHE);
  return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Same origin only: the app shell, never a restaurant's site or the reader.
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigationResponse(request));
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    // Stale-while-revalidate: an open page keeps working, and the next load
    // gets the new deploy instead of staying on this cached shell forever.
    const update = fetch(request)
      .then((response) => cacheResponse(request, response))
      .catch(() => null);
    if (cached) {
      event.waitUntil(update);
      return cached;
    }
    const fresh = await update;
    return fresh || Response.error();
  })());
});
