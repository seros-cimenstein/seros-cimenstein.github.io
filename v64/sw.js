/* Offline support. Network-first: online visits always get the current files; the cache is the offline copy.
 * The page shell is precached on install; the Level 0 engine files are cached when a visit fetches them. */
'use strict';

const PREFIX = 'seref-portfolio-v64-';
const VERSION = PREFIX + 'v64';
const PRECACHE = [
  './',
  'index.html',
  'page/styles.css',
  'page/app.js',
  'manifest.webmanifest',
  'Seref_Cimen_CV.pdf',
  'page/fonts/clark-hand.woff2',
  'page/fonts/clark-hand-calm.woff2',
  'page/media/horus-sitl.jpg',
  'page/icons/icon.svg',
  'page/icons/icon-192.png',
  'page/icons/icon-512.png',
  'page/icons/icon-maskable-512.png',
  'page/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith(PREFIX) && key !== VERSION)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Serve a byte range from a full cached response (PDF viewers ask for ranges).
async function rangeResponse(request, cached) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (!match) return cached;
  const blob = await cached.blob();
  const size = blob.size;
  let start, end;
  if (match[1] === '') {
    const suffix = Number(match[2]);
    if (!suffix) return cached;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start >= size || start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  }
  const headers = new Headers(cached.headers);
  headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(blob.slice(start, end + 1), { status: 206, statusText: 'Partial Content', headers });
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const nav = request.mode === 'navigate';
    const ranged = request.headers.has('range');
    try {
      // Revalidate every file: a heuristically fresh HTTP cache would mix old and new engine files.
      const res = await fetch(request, { cache: 'no-cache' });
      if (res.status === 200 && res.type === 'basic' && !ranged) cache.put(nav ? new Request(url.pathname) : request, res.clone());
      return res;
    } catch (err) {
      const cached = await cache.match(nav ? new Request(url.pathname) : request, { ignoreSearch: true, ignoreVary: true }) ||
        (nav ? await cache.match('./') : undefined);
      if (!cached) throw err;
      return ranged ? rangeResponse(request, cached) : cached;
    }
  })());
});
