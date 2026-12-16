'use strict';

const scope = self.registration.scope;
const cachePrefix = 'mito-shell-' + new URL(scope).pathname + '-';
const cacheName = cachePrefix + 'v43-1';
const shell = [
  'index.html', 'app.css', 'app.js', 'ui.js', 'backup.js', 'ledger.js', 'quick-entry.js', 'calendar.js',
  'calendar.css', 'dashboard.js', 'shift-rates.js', 'sa-holidays.js', 'shift-dates.js', 'sync.js', 'manifest.webmanifest', 'manifest.json', 'icon-192.png',
  'icon-512.png', 'vendor/xlsx.full.min.js'
].map(name => new URL(name, scope).href);
const assets = new Set(shell);
const home = new URL('index.html',scope).href;

self.addEventListener('install',event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll(shell.map(url=>new Request(url,{cache:'reload'})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate',event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name === 'mito-pwa-v1' || (name.startsWith(cachePrefix) && name !== cacheName)) {
        await caches.delete(name);
      }
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch',event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const indexRequest = request.mode === 'navigate' && (url.origin+url.pathname === scope || url.origin+url.pathname === home);
  if (!indexRequest && !assets.has(url.href)) return;
  // Only this version's app files belong in the offline cache.
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(indexRequest ? home : request);
    return cached || fetch(request);
  })());
});
