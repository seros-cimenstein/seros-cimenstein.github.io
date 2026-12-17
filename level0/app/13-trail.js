/* The trail you walk. While you walk, a point of the trail drops every 1.1 to 1.9 metres of
   floor, and the sketch map draws them (the "Trail on the map" setting, on by default). The
   building re-collapses out of sight; a point whose floor moved or turned to wall is gone
   ("eaten"), and the sketch map marks where it was. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { L } = S;
    let syncSketch, syncSettings;

    // Metres walked between points: 1.1 to 1.9, rolled again after every drop.
    const nextStep = () => 1.1 + Math.random() * 0.8;
    const MAX_POINTS = 240;   // the oldest is dropped when the bag is full

    const trail = [];         // { x, z, y } in walking order
    const eaten = [];         // { x, z, y } where a point vanished, for the sketch map
    let mapOn = true, lastX = NaN, lastZ = NaN, walked = 0, step = nextStep(), checkAt = 0;
    try { mapOn = localStorage.getItem('level0-trail') !== 'off'; } catch (e) { /* private mode */ }

    // A point is eaten when its floor is no longer where it was dropped.
    function stillThere(p) {
      const sup = L.supportAt(p.x, p.z, p.y + 0.3);
      return !!sup && !sup.solid && Math.abs(sup.floorY - p.y) <= 0.1;
    }

    // Called every roaming frame from computeCamera.
    function syncTrail() {
      const r = state.roam;
      if (!r) return;
      if (mapOn && !state.noclip && !r.air && !r.climb && !r.intro) {
        if (Number.isNaN(lastX)) { lastX = r.x; lastZ = r.z; }
        walked += Math.hypot(r.x - lastX, r.z - lastZ);
        if (walked >= step) {
          walked = 0; step = nextStep();
          trail.push({ x: r.x, z: r.z, y: r.ey - r.eyeH });
          if (trail.length > MAX_POINTS) trail.shift();
        }
      }
      lastX = r.x; lastZ = r.z;
      // Look at a few points a frame (and only ones the loaded window can answer for).
      for (let n = 0; n < 6 && trail.length; n++) {
        checkAt = (checkAt + 1) % trail.length;
        const p = trail[checkAt];
        if (Math.abs(p.x - r.x) > 30 || Math.abs(p.z - r.z) > 30 || stillThere(p)) continue;
        trail.splice(checkAt, 1);
        eaten.push(p);
        if (eaten.length > MAX_POINTS) eaten.shift();
      }
      syncSketch();
    }

    function setTrail(want) {
      mapOn = !!want;
      walked = 0;
      try { localStorage.setItem('level0-trail', mapOn ? 'on' : 'off'); } catch (e) { /* private mode */ }
      syncSketch(true);
      syncSettings();
    }

    // A different building (seed): the trail and the sketch start over.
    function resetTrail() {
      trail.length = 0;
      eaten.length = 0;
      walked = 0;
      lastX = lastZ = NaN;
      S.resetSketch();
    }

    Object.assign(S, { trail, eaten, trailOn: () => mapOn, setTrail, syncTrail, resetTrail });
    return function link() { ({ syncSketch, syncSettings } = S); };
  }
  (win.WorldParts || (win.WorldParts = {}))['13-trail'] = install;
})(window);
