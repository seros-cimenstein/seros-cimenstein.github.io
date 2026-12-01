/* The trail you walk, and breadcrumbs on the carpet (Hansel and Gretel). While you walk, a
   point of the trail drops every 1.1 to 1.9 metres of floor. Two separate settings use it: the trail
   on the sketch map (on by default) and breadcrumbs (B, off by default), a little heap of torn
   bread on the carpet cell under each point, one heap a cell. The crumbs are part of the floor
   the renderer draws (render/04-window.js keeps them, 10-raycaster.js shades them), so walls
   hide them and the room's light and haze fall on them. The building re-collapses out of
   sight; a point whose floor moved or turned to wall is gone ("eaten"), its crumbs with it,
   and the sketch map marks where it was. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { L } = S;
    let notice, syncSketch, syncSettings, scheduleStill, requestFrame;

    // Metres walked between points: 1.1 to 1.9, rolled again after every drop.
    const nextStep = () => 1.1 + Math.random() * 0.8;
    const MAX_POINTS = 240;   // the oldest is swept when the bag is full

    const trail = [];         // { x, z, y, crumbs } in walking order
    const eaten = [];         // { x, z, y } where a point vanished, for the sketch map
    let crumbsOn = false, mapOn = true, lastX = NaN, lastZ = NaN, walked = 0, step = nextStep(), checkAt = 0, toldEaten = false;
    try {
      crumbsOn = localStorage.getItem('level0-crumbs') === 'on';
      mapOn = localStorage.getItem('level0-trail') !== 'off';
    } catch (e) { /* private mode */ }
    L.showCrumbs(crumbsOn);

    // A redrawn still, so a change shows without walking.
    function redraw() {
      state.stale = true;
      scheduleStill(0);
      requestFrame();
    }

    function drop(x, z, y) {
      const p = { x, z, y, crumbs: crumbsOn && L.crumbMark(x, z, y) };
      trail.push(p);
      if (trail.length > MAX_POINTS) forget(trail.shift());
    }

    function forget(p) { if (p.crumbs) L.crumbErase(p.x, p.z, p.y); }

    // A point is eaten when its floor is no longer where it was dropped.
    function stillThere(p) {
      const sup = L.supportAt(p.x, p.z, p.y + 0.3);
      return !!sup && !sup.solid && Math.abs(sup.floorY - p.y) <= 0.1;
    }

    function eat(p, i) {
      forget(p);
      trail.splice(i, 1);
      eaten.push({ x: p.x, z: p.z, y: p.y });
      if (eaten.length > MAX_POINTS) eaten.shift();
    }

    // Called every roaming frame from computeCamera.
    function syncTrail() {
      const r = state.roam;
      if (!r) return;
      const feet = r.ey - r.eyeH;
      if ((crumbsOn || mapOn) && !state.noclip && !r.air && !r.climb && !r.intro) {
        if (Number.isNaN(lastX)) { lastX = r.x; lastZ = r.z; }
        walked += Math.hypot(r.x - lastX, r.z - lastZ);
        if (walked >= step) { walked = 0; step = nextStep(); drop(r.x, r.z, feet); }
      }
      lastX = r.x; lastZ = r.z;
      // Look at a few points a frame (and only ones the loaded window can answer for).
      let crumbed = 0;
      for (let n = 0; n < 6 && trail.length; n++) {
        checkAt = (checkAt + 1) % trail.length;
        const p = trail[checkAt];
        if (Math.abs(p.x - r.x) > 30 || Math.abs(p.z - r.z) > 30 || stillThere(p)) continue;
        if (p.crumbs) crumbed++;
        eat(p, checkAt);
      }
      if (crumbed && crumbsOn && !toldEaten) {
        toldEaten = true;
        notice('Something ate the crumbs.');
      }
      syncSketch();
    }

    function setCrumbs(want) {
      crumbsOn = !!want;
      walked = 0;
      try { localStorage.setItem('level0-crumbs', crumbsOn ? 'on' : 'off'); } catch (e) { /* private mode */ }
      L.showCrumbs(crumbsOn);
      notice(crumbsOn ? 'Dropping breadcrumbs as you walk.' : 'Keeping the crumbs in your pocket.');
      redraw();
      syncSettings();
    }
    const toggleCrumbs = () => setCrumbs(!crumbsOn);

    function setTrail(want) {
      mapOn = !!want;
      walked = 0;
      try { localStorage.setItem('level0-trail', mapOn ? 'on' : 'off'); } catch (e) { /* private mode */ }
      syncSketch(true);
      syncSettings();
    }

    function clearTrail() {
      trail.length = 0;
      eaten.length = 0;
      walked = 0;
      L.crumbClear();
      redraw();
      syncSketch(true);
    }

    // A different building (seed): the trail, the crumbs and the sketch start over.
    function resetTrail() {
      clearTrail();
      lastX = lastZ = NaN;
      toldEaten = false;
      S.resetSketch();
    }

    Object.assign(S, {
      trail, eaten, crumbsOn: () => crumbsOn, setCrumbs, toggleCrumbs, trailOn: () => mapOn, setTrail,
      clearTrail, syncTrail, resetTrail,
    });
    return function link() { ({ notice, syncSketch, syncSettings, scheduleStill, requestFrame } = S); };
  }
  (win.WorldParts || (win.WorldParts = {}))['13-trail'] = install;
})(window);
