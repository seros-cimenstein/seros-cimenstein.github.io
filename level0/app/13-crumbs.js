/* Breadcrumbs (Hansel and Gretel): while you walk, a point of the trail drops every CRUMB_STEP
   metres of floor. Two separate settings use it: the trail on the sketch map (on by default) and
   crumbs drawn flat on the carpet as projected elements (off until B or Settings turns them on).
   The building re-collapses out of sight; a crumb whose floor moved or turned to wall is gone
   ("eaten"), and the sketch map marks where it was. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { L, clamp, shown, quadMatrix } = S;
    let notice, syncSketch, syncSettings;

    const CRUMB_STEP = 1.5;   // metres walked between crumbs
    const MAX_CRUMBS = 240;   // the oldest is swept when the bag is full
    const SEEN = 13;          // projected up to this distance (m)
    const PX = 32;            // element size in pixels; the crumb is 8 to 12 cm across

    const crumbs = [];        // { x, z, y, a, m, el, gone, t }
    const eaten = [];         // { x, z, y } where a crumb vanished, for the sketch map
    let on = false, trail = true, layer = null, lastX = NaN, lastZ = NaN, walked = 0, checkAt = 0, toldEaten = false;
    try {
      on = localStorage.getItem('level0-crumbs') === 'on';
      trail = localStorage.getItem('level0-trail') !== 'off';
    } catch (e) { /* private mode */ }

    // A fixed tiny hash so every crumb keeps its own shape, size and turn.
    const hash = (x, z) => {
      let h = Math.imul(Math.round(x * 97) | 0, 73856093) ^ Math.imul(Math.round(z * 97) | 0, 19349663);
      h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
      return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
    };

    function ensureLayer() {
      if (layer) return layer;
      layer = document.createElement('div');
      layer.id = 'crumbs';
      layer.className = 'crumbs';
      layer.setAttribute('aria-hidden', 'true');
      document.getElementById('main').prepend(layer);
      return layer;
    }

    function hide(c) {
      if (shown.get(c.el) === S.OFF) return;
      shown.set(c.el, S.OFF);
      c.el.style.transform = S.OFF;
      c.el.style.opacity = '0';
      c.el.setAttribute('data-off', '');
    }

    function drop(x, z, y) {
      const h = hash(x, z);
      const el = document.createElement('i');
      el.dataset.k = String(Math.floor(h * 3));
      // A crumb lands a hand's width either side of the path.
      const side = (hash(z, x) - 0.5) * 0.24;
      const c = { x: x + side * 0.7, z: z - side * 0.7, y, a: h * Math.PI * 2, m: (0.08 + 0.04 * hash(x + 1, z)) / PX, el, gone: false, t: performance.now() };
      ensureLayer().appendChild(el);
      crumbs.push(c);
      hide(c);
      if (crumbs.length > MAX_CRUMBS) crumbs.shift().el.remove();
    }

    // A crumb is eaten when its floor is no longer where it was dropped.
    function stillThere(c) {
      const sup = L.supportAt(c.x, c.z, c.y + 0.3);
      return !!sup && !sup.solid && Math.abs(sup.floorY - c.y) <= 0.1;
    }

    function eat(c, i) {
      c.gone = true;
      c.el.remove();
      crumbs.splice(i, 1);
      eaten.push({ x: c.x, z: c.z, y: c.y });
      if (eaten.length > MAX_CRUMBS) eaten.shift();
    }

    // Called every roaming frame from computeCamera.
    function syncTrail() {
      const r = state.roam;
      if (!r) return;
      const feet = r.ey - r.eyeH;
      if ((on || trail) && !state.noclip && !r.air && !r.climb && !r.intro) {
        if (Number.isNaN(lastX)) { lastX = r.x; lastZ = r.z; }
        walked += Math.hypot(r.x - lastX, r.z - lastZ);
        if (walked >= CRUMB_STEP) { walked = 0; drop(r.x, r.z, feet); }
      }
      lastX = r.x; lastZ = r.z;
      // Look at a few crumbs a frame (and only ones the loaded window can answer for).
      let gone = 0;
      for (let n = 0; n < 6 && crumbs.length; n++) {
        checkAt = (checkAt + 1) % crumbs.length;
        const c = crumbs[checkAt];
        if (Math.abs(c.x - r.x) > 30 || Math.abs(c.z - r.z) > 30 || stillThere(c)) continue;
        eat(c, checkAt);
        gone++;
      }
      if (gone && on && !toldEaten) {
        toldEaten = true;
        notice('Something ate the crumbs.');
      }
      syncSketch();
    }

    function projectCrumbs(R, P, ex, ey, ez) {
      if (!on) { hideCrumbs(); return; }
      for (const c of crumbs) {
        const dx = c.x - ex, dz = c.z - ez, dy = c.y - ey;
        const dist = Math.hypot(dx, dy, dz);
        // Seen from above only, within reach, in front of the camera and in plain sight.
        if (dist > SEEN || dy > -0.25 || !L.visible3(ex, ey, ez, c.x, c.y + 0.03, c.z)) { hide(c); continue; }
        const ca = Math.cos(c.a) * c.m, sa = Math.sin(c.a) * c.m;
        const U0 = ca, U2 = sa, V0 = -sa, V2 = ca;
        const qx = c.x - (U0 + V0) * PX / 2 - ex, qy = c.y + 0.004 - ey, qz = c.z - (U2 + V2) * PX / 2 - ez;
        const a0 = R[0] * qx + R[1] * qy + R[2] * qz, a1 = R[3] * qx + R[4] * qy + R[5] * qz, a2 = R[6] * qx + R[7] * qy + R[8] * qz;
        const b0 = R[0] * U0 + R[2] * U2, b1 = R[3] * U0 + R[5] * U2, b2 = R[6] * U0 + R[8] * U2;
        const c0 = R[0] * V0 + R[2] * V2, c1 = R[3] * V0 + R[5] * V2, c2 = R[6] * V0 + R[8] * V2;
        if (a2 < 0.15 || a2 + PX * (b2 + c2) < 0.15) { hide(c); continue; }
        const sx = P.ox + (P.a * a0 + P.b * a1) / a2, sy = P.oy + (P.b * a0 - P.a * a1) / a2;
        if (sx < -60 || sy < -60 || sx > state.view.w + 60 || sy > state.view.h + 60) { hide(c); continue; }
        const m = quadMatrix(P, a0, a1, a2, b0, b1, b2, c0, c1, c2);
        if (shown.get(c.el) === m) continue;
        if (c.el.hasAttribute('data-off')) c.el.removeAttribute('data-off');
        shown.set(c.el, m);
        c.el.style.transform = m;
        c.el.style.opacity = clamp((SEEN - dist) / 3, 0, 1).toFixed(2);
      }
    }

    function hideCrumbs() { for (const c of crumbs) hide(c); }

    function setCrumbs(want) {
      on = !!want;
      walked = 0;
      try { localStorage.setItem('level0-crumbs', on ? 'on' : 'off'); } catch (e) { /* private mode */ }
      notice(on ? 'Dropping breadcrumbs as you walk.' : 'Keeping the crumbs in your pocket.');
      syncSettings();
    }
    const toggleCrumbs = () => setCrumbs(!on);

    function setTrail(want) {
      trail = !!want;
      walked = 0;
      try { localStorage.setItem('level0-trail', trail ? 'on' : 'off'); } catch (e) { /* private mode */ }
      syncSketch(true);
      syncSettings();
    }

    function sweepCrumbs() {
      for (const c of crumbs) c.el.remove();
      crumbs.length = 0;
      eaten.length = 0;
      walked = 0;
      syncSketch(true);
    }

    // A different building (seed): the trail and the sketch start over.
    function resetTrail() {
      sweepCrumbs();
      lastX = lastZ = NaN;
      toldEaten = false;
      S.resetSketch();
    }

    Object.assign(S, {
      crumbs, eaten, crumbsOn: () => on, setCrumbs, toggleCrumbs, sweepCrumbs,
      trailOn: () => trail, setTrail,
      syncTrail, resetTrail, projectCrumbs, hideCrumbs,
    });
    return function link() { ({ notice, syncSketch, syncSettings } = S); };
  }
  (win.WorldParts || (win.WorldParts = {}))['13-crumbs'] = install;
})(window);
