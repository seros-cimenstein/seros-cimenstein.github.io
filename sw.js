/* Retires the offline service worker of earlier versions of this site. The page no longer
 * registers a worker; a browser that still has the old one fetches this file on its next
 * update check, and this script deletes the offline caches and unregisters itself. */
'use strict';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith('seref-portfolio-'))
        .map((key) => caches.delete(key))))
      .then(() => self.registration.unregister())
  );
});
