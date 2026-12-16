const CACHE_PREFIX = 'anakbijak-offline-';
const CACHE_NAME = CACHE_PREFIX + 'shell-v1';
const APP_SHELL = ['/', '/tailwind-3.4.17.js', '/paut-telefon.js', '/manifest.webmanifest'];
const CACHED_FILES = new Set(APP_SHELL.slice(1));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL.map(path => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' && ['/', '/index.html', '/index'].includes(url.pathname)) {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        return (await caches.match('/', { cacheName: CACHE_NAME })) || Response.error();
      }
    })());
    return;
  }

  if (CACHED_FILES.has(url.pathname)) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) return response;
      } catch {
        // The installed copy is available when the network is disconnected.
      }
      return (await caches.match(url.pathname, { cacheName: CACHE_NAME })) || Response.error();
    })());
  }
});
