/* Phone comforts while roaming: full screen (and landscape where the browser allows it), the
   screen kept awake, and tilt to look (the phone's gyroscope turns the view, opt-in). */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { $, coarse } = S;
    let turn, requestFrame;
    const fullBtn = $('roam-full');
    const doc = document.documentElement;
    const canFull = !!(coarse && (doc.requestFullscreen || doc.webkitRequestFullscreen));
    const fullEl = () => document.fullscreenElement || document.webkitFullscreenElement || null;

    // ---- Full screen: hides the browser bars; on Android it also turns to landscape. ----
    function syncFull() {
      if (!fullBtn) return;
      fullBtn.hidden = !(canFull && state.roam);
      fullBtn.setAttribute('aria-pressed', String(!!fullEl()));
    }
    async function setFull(on) {
      try {
        if (on && !fullEl()) {
          await (doc.requestFullscreen ? doc.requestFullscreen({ navigationUI: 'hide' }) : doc.webkitRequestFullscreen());
          if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {});
        } else if (!on && fullEl()) {
          if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
          await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
        }
      } catch (e) { /* refused: the page stays as it is */ }
      syncFull();
    }
    if (fullBtn) fullBtn.addEventListener('click', () => { if (state.roam) setFull(!fullEl()); });
    document.addEventListener('fullscreenchange', syncFull);
    document.addEventListener('webkitfullscreenchange', syncFull);

    // ---- Keep the screen awake while roaming (the lock drops when the tab hides). ----
    let wake = null;
    async function syncWake() {
      const want = !!state.roam && !document.hidden && 'wakeLock' in navigator;
      if (want && !wake) {
        try {
          wake = await navigator.wakeLock.request('screen');
          wake.addEventListener('release', () => { wake = null; });
        } catch (e) { wake = null; }
      } else if (!want && wake) {
        const w = wake; wake = null;
        w.release().catch(() => {});
      }
    }
    document.addEventListener('visibilitychange', syncWake);

    // ---- Tilt to look: the gyroscope's turn rate, mapped to the screen's own axes. ----
    const canTilt = !!(coarse && 'DeviceMotionEvent' in window);
    let tilt = false, lastT = 0;
    function onMotion(e) {
      const rr = e.rotationRate;
      if (!tilt || !state.roam || !rr || rr.beta === null) { lastT = 0; return; }
      const t = e.timeStamp, dt = lastT ? Math.min(0.1, (t - lastT) / 1000) : 0;
      lastT = t;
      if (!dt) return;
      // rotationRate is in the device frame (deg/s); screen.orientation.angle says how far the
      // device is turned from portrait, so rotate it into screen right and screen up.
      const a = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * Math.PI / 180;
      const ca = Math.cos(a), sa = Math.sin(a);
      const right = rr.beta * ca - rr.gamma * sa, up = rr.beta * sa + rr.gamma * ca;
      // Hand tremor stays still: below 2°/s nothing turns.
      const q = (w) => (Math.abs(w) < 2 ? 0 : w);
      const dyaw = -q(up) * dt, dpitch = -q(right) * dt * (S.aim.invert ? -1 : 1);
      if (!dyaw && !dpitch) return;
      turn(dyaw, dpitch);
      requestFrame();
    }
    async function setTilt(on) {
      if (on && typeof DeviceMotionEvent.requestPermission === 'function') {
        // iOS asks once per visit, and only from a tap.
        try { if (await DeviceMotionEvent.requestPermission() !== 'granted') on = false; } catch (e) { on = false; }
      }
      tilt = !!on && canTilt;
      lastT = 0;
      if (tilt) window.addEventListener('devicemotion', onMotion);
      else window.removeEventListener('devicemotion', onMotion);
      S.syncSettings();
      return tilt;
    }

    // Called from syncRoamUi on entering and leaving free roam.
    function syncPhone() {
      syncFull();
      syncWake();
      if (!state.roam && fullEl()) setFull(false);
    }

    Object.assign(S, { syncPhone, setTilt, tiltOn: () => tilt, canTilt });
    return function link() { ({ turn, requestFrame } = S); syncFull(); };
  }
  (win.WorldParts || (win.WorldParts = {}))['15-phone'] = install;
})(window);
