/* The trail you walk, and chalk arrows on the carpet. While you walk, a point of the trail
   drops every STEP metres of floor. Two separate settings use it: the trail on the sketch map
   (on by default) and chalk (B, on by default), which draws an arrow the way you were going on
   the carpet cell under the point, one arrow a cell. The arrows are part of the floor the
   renderer draws (render/04-window.js keeps them, 10-raycaster.js shades them), so walls hide
   them and the room's light and haze fall on them. The building re-collapses out of sight; a
   point whose floor moved or turned to wall is gone ("eaten"), its arrow with it, and the
   sketch map marks where it was. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { L } = S;
    let notice, syncSketch, syncSettings, scheduleStill, requestFrame;

    const STEP = 1.5;         // metres walked between points
    const MAX_POINTS = 240;   // the oldest is swept when the bag is full

    const trail = [];         // { x, z, y, chalk } in walking order
    const eaten = [];         // { x, z, y } where a point vanished, for the sketch map
    let chalkOn = true, mapOn = true, lastX = NaN, lastZ = NaN, fromX = NaN, fromZ = NaN, walked = 0, checkAt = 0, toldEaten = false;
    try {
      chalkOn = localStorage.getItem('level0-chalk') !== 'off';
      mapOn = localStorage.getItem('level0-trail') !== 'off';
    } catch (e) { /* private mode */ }
    L.showChalk(chalkOn);

    // A redrawn still, so a change shows without walking.
    function redraw() {
      state.stale = true;
      scheduleStill(0);
      requestFrame();
    }

    function drop(x, z, y) {
      const p = { x, z, y, chalk: false };
      const dx = x - fromX, dz = z - fromZ;
      if (chalkOn && Math.hypot(dx, dz) > 0.3) p.chalk = L.chalkMark(x, z, y, dx, dz);
      fromX = x; fromZ = z;
      trail.push(p);
      if (trail.length > MAX_POINTS) forget(trail.shift());
    }

    function forget(p) { if (p.chalk) L.chalkErase(p.x, p.z, p.y); }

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
      if ((chalkOn || mapOn) && !state.noclip && !r.air && !r.climb && !r.intro) {
        if (Number.isNaN(lastX)) { lastX = fromX = r.x; lastZ = fromZ = r.z; }
        walked += Math.hypot(r.x - lastX, r.z - lastZ);
        if (walked >= STEP) { walked = 0; drop(r.x, r.z, feet); }
      } else {
        fromX = r.x; fromZ = r.z;
      }
      lastX = r.x; lastZ = r.z;
      // Look at a few points a frame (and only ones the loaded window can answer for).
      let chalked = 0;
      for (let n = 0; n < 6 && trail.length; n++) {
        checkAt = (checkAt + 1) % trail.length;
        const p = trail[checkAt];
        if (Math.abs(p.x - r.x) > 30 || Math.abs(p.z - r.z) > 30 || stillThere(p)) continue;
        if (p.chalk) chalked++;
        eat(p, checkAt);
      }
      if (chalked && chalkOn && !toldEaten) {
        toldEaten = true;
        notice('Someone rubbed out the chalk.');
      }
      syncSketch();
    }

    function setChalk(want) {
      chalkOn = !!want;
      walked = 0;
      try { localStorage.setItem('level0-chalk', chalkOn ? 'on' : 'off'); } catch (e) { /* private mode */ }
      L.showChalk(chalkOn);
      notice(chalkOn ? 'Chalking arrows on the carpet as you walk.' : 'Chalk back in your pocket.');
      redraw();
      syncSettings();
    }
    const toggleChalk = () => setChalk(!chalkOn);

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
      L.chalkClear();
      redraw();
      syncSketch(true);
    }

    // A different building (seed): the trail, the chalk and the sketch start over.
    function resetTrail() {
      clearTrail();
      lastX = lastZ = fromX = fromZ = NaN;
      toldEaten = false;
      S.resetSketch();
    }

    Object.assign(S, {
      trail, eaten, chalkOn: () => chalkOn, setChalk, toggleChalk, trailOn: () => mapOn, setTrail,
      clearTrail, syncTrail, resetTrail,
    });
    return function link() { ({ notice, syncSketch, syncSettings, scheduleStill, requestFrame } = S); };
  }
  (win.WorldParts || (win.WorldParts = {}))['13-trail'] = install;
})(window);
