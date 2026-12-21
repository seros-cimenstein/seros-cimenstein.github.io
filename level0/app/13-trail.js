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

    const trail = [];         // { x, z, y } plus { s, band } on span floors
    const eaten = [];         // where a point vanished, for the sketch map
    const sample = {};
    let mapOn = true, lastX = NaN, lastZ = NaN, walked = 0, step = nextStep(), checkAt = 0;
    try { mapOn = localStorage.getItem('level0-trail') !== 'off'; } catch (e) { /* private mode */ }

    // A point is eaten when its floor is no longer where it was dropped.
    // The classic window is released beyond the bend; a missing span tile is
    // equally inconclusive. Never ask one renderer about the other's floor.
    function stillThere(p) {
      if (p.s !== undefined) {
        if (!state.inWorld2) return true;
        const world = win.WorldTiles.world(), { TILE, metres } = win.WorldBase;
        const w = metres(TILE);
        if (world.tile(Math.floor(p.x / w), Math.floor(p.z / w), p.band).revision === undefined) return true;
        const sup = world.support(p.x, p.y, p.z, 0.1, sample);
        sample.tile = null;
        return !!sup && Math.abs(sup.floor - p.y) <= 0.1;
      }
      if (state.inWorld2) return true;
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
        let p;
        if (state.inWorld2) {
          const sup = win.WorldTiles.world().support(r.x, r.ey - r.eyeH, r.z, .35, sample);
          sample.tile = null;
          if (sup && Number.isFinite(sup.floor)) {
            // Keep the first point on a new landing, however short it is.
            const s = Math.round(sup.floor / 3.5) || 0;
            if (walked >= step || trail.at(-1)?.s !== s) {
              const { BAND, metres } = win.WorldBase;
              // The band probed by stillThere, not necessarily the eye's.
              p = { x: r.x, z: r.z, y: sup.floor, s, band: Math.floor((sup.floor + .1) / metres(BAND)) };
            }
          }
        } else if (walked >= step) p = { x: r.x, z: r.z, y: r.ey - r.eyeH };
        if (p) {
          walked = 0; step = nextStep();
          trail.push(p);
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
