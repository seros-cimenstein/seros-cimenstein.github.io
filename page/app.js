/* Page behaviour outside the 3D room: offline service worker, install button. */
'use strict';

(function install() {
  const button = document.getElementById('install');
  if (!button) return;
  let deferred = null;
  // Only browsers that fire beforeinstallprompt get a button; others keep their own menu entry.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    button.hidden = false;
  });
  button.addEventListener('click', async () => {
    if (!deferred) return;
    button.hidden = true;
    deferred.prompt();
    await deferred.userChoice.catch(() => null);
    deferred = null;
  });
  window.addEventListener('appinstalled', () => { button.hidden = true; deferred = null; });
})();

(function offline() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  if (navigator.connection && navigator.connection.saveData) return;
  const note = document.getElementById('offline-status');

  navigator.serviceWorker.register('sw.js')
    .catch(() => { /* Offline mode is optional; the site works without it. */ });

  navigator.serviceWorker.ready
    .then(() => caches.match('Seref_Cimen_CV.pdf'))
    .then((hit) => { if (hit && note) note.textContent = 'Saved for offline use, CV included.'; })
    .catch(() => {});
})();
