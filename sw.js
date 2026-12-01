'use strict';

const SCOPE = new URL(self.registration.scope);
// 发布静态资源的任何变更时递增版本号；不同部署目录互不清理缓存。
const VERSION = '1.0.5';
const CACHE_PREFIX = `yeding-reader:${encodeURIComponent(SCOPE.href)}:`;
const CACHE_NAME = `${CACHE_PREFIX}${VERSION}`;
const STATIC_URLS = new Set([
  './',
  'styles.css?v=1.0.5',
  'app.mjs?v=1.0.5',
  'reader-core.mjs?v=1.0.5',
  'storage.mjs?v=1.0.5',
  'tts.mjs?v=1.0.5',
  'sync.mjs?v=1.0.5',
  'download.mjs?v=1.0.5',
  'manifest.webmanifest?v=1.0.5',
  'icon-192.png?v=1.0.5',
  'icon-512.png?v=1.0.5',
  'apple-touch-icon.png?v=1.0.5',
].map((path) => new URL(path, SCOPE).href));
const ENTRY_URL = new URL('index.html', SCOPE);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll([...STATIC_URLS].map((href) => new Request(href, {
      cache: 'reload',
      mode: 'same-origin',
      redirect: 'error',
    })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => (
      name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME
    )).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('Range')) return;
  const url = new URL(request.url);
  if (url.origin !== SCOPE.origin) return;

  let cacheKey;
  if (request.mode === 'navigate') {
    if (url.pathname !== SCOPE.pathname && url.pathname !== ENTRY_URL.pathname) return;
    cacheKey = SCOPE.href;
  } else if (STATIC_URLS.has(url.href)) {
    cacheKey = url.href;
  } else {
    return;
  }

  // 在线优先获取最新版，离线时自动回退本地缓存
  event.respondWith((async () => {
    let fresh;
    try {
      fresh = await fetch(request);
    } catch {}
    if (fresh?.ok) {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(cacheKey, fresh.clone());
      } catch {}
      return fresh;
    }
    if (fresh && fresh.status < 500) return fresh;
    const cached = await caches.match(cacheKey, { cacheName: CACHE_NAME }).catch(() => null);
    if (cached || fresh) return cached || fresh;
    throw new Error('offline-and-uncached');
  })());
});
