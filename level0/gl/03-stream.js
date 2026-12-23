'use strict';

// 1.6 m/s walk, 3.2 m/s run. Four queued jobs at 300 ms each plus four
// simultaneous upgrades cost 7.68 m at a run. Ask for full geometry 8 m
// before the box reaches the haze, and coarse geometry another 12 m out.
// On a drop or late arrival 01-scene keeps the visible coarse copy for 1 s.
(function (root) {
  // The switch may look 27 m along a middle leg (including the optional
  // off-centre exits). Hold it until the whole horizontal approach is ready.
  const queue = 4, margin = 8, apron = 12, core = 7, switchRadius = 28;
  function install(S) {
    const store = root.WorldTiles;
    S.streamState = new Map();
    S.warmed = 0;
    let neighbours = new Set();
    function warm(x, z, radius) {
      const region = m => root.WorldRegions.regionIndex(root.WorldBase.column(m));
      const next = new Set();
      for (let rz = region(z-radius); rz <= region(z+radius); rz++) {
        for (let rx = region(x-radius); rx <= region(x+radius); rx++) {
          if (rx === region(x) && rz === region(z)) continue;
          const id = `${rx},${rz}`;
          next.add(id);
          if (!neighbours.has(id)) { store.warm(rx, rz); S.warmed++; }
        }
      }
      neighbours = next;
    }
    S.clearStream = () => {
      for (const pair of S.streamState.values()) for (const key of pair) if (key) store.release(key);
      S.streamState.clear();
      neighbours.clear();
      S.missing = 0;
      S.footing = false;
    };
    S.stream = ([x,y,z], haze, camera) => {
      const full = (S.range(haze) || 64) + margin;
      const visible = camera ? S.visible(camera,S.gl.drawingBufferWidth,S.gl.drawingBufferHeight) : S.inView;
      const far = full + apron, wanted = [], owned = S.streamState;
      // A shallow drop can put a visible floor in the band below the eye.
      // Carry both sides of nearby height cuts through the longest haze
      // range and its runway. Keep the extra haze-off reach for the axial
      // views: two complete 256 m sectors would overflow the tile cache.
      const storey = S.range('thin') + margin + apron;
      // Reserve an extra tile for the mesher's one-column halo. Planning
      // happens at worker idle, before the first cross-region request.
      warm(x, z, far + 32 + margin);
      let jobs = 0;
      for (let b = Math.floor((y-far)/28); b <= Math.floor((y+far)/28); b++) {
        const dy = Math.max(0, Math.abs(b*28+14-y)-14);
        for (let j = Math.floor((z-far)/32); j <= Math.floor((z+far)/32); j++) {
          const dz = Math.max(0, Math.abs(j*32+16-z)-16);
          for (let i = Math.floor((x-far)/32); i <= Math.floor((x+far)/32); i++) {
            const dx = Math.max(0, Math.abs(i*32+16-x)-16);
            const d = Math.sqrt(dx*dx + dy*dy + dz*dz);
            if (d > far) continue;
            // The long sightlines are along a floor or up/down a shaft,
            // not through several storeys of slab. Prefetch a sphere around
            // the body, then extend just the visible floor and shaft bands.
            if (d > 64) {
              if (b !== Math.floor(y/28) && b !== 0 && Math.hypot(dx,dz) > 32 &&
                  (dy > margin || d > storey)) continue;
              if (!visible || visible([i*32,b*28,j*32]) < 0) continue;
            }
            const id = `${i},${j},${b}`;
            const pair = owned.get(id) || [];
            pair.wanted = true;
            owned.set(id, pair);
            let baked = false;
            for (let k = 0; k < 2; k++) {
              const key = pair[k];
              if (!key) continue;
              if (!store.has(key)) { pair[k] = undefined; continue; }
              const item = store.get(key);
              if (!item) jobs++;
              else if (!k) {
                baked = !item.mesh.idx.length || !!store.light(key);
                if (!baked) { store.requestLight(key); jobs++; }
              }
            }
            if (baked && pair[1] && !S.keepCoarse(pair[1])) {
              store.release(pair[1]); pair[1] = undefined;
            }
            // No downgrade on the way out. Keep full until past the apron.
            const lod = d > full && !pair[0] ? 1 : 0;
            wanted.push({ i, j, b, d, lod, pair, baked });
          }
        }
      }
      for (const [id, pair] of owned) {
        if (!pair.wanted) {
          for (const key of pair) if (key) store.release(key);
          owned.delete(id);
        }
        pair.wanted = false;
      }
      let ready = true, missing = 0;
      S.footing = true;
      wanted.sort((a,b) => a.d - b.d);
      for (const { i, j, b, d, lod, pair, baked } of wanted) {
        // The ground underfoot first: the worker is first come, first served,
        // and one tile further out can hold up its light for seconds.
        if (!pair[lod] && jobs < queue && (d <= core || S.footing)) {
          pair[lod] = store.request(i, j, b, lod);
          jobs++;
        }
        const required = d <= core || (b === 0 && y >= 0 && y <= 2.6 && d <= switchRadius);
        if (pair[lod]) store.pin(pair[lod], required);
        if (d <= full && !baked) {
          missing++;
          if (required) ready = false;
          if (d <= core) S.footing = false;
        }
      }
      S.missing = missing;
      return ready;
    };
  }
  (root.Level0GLParts || (root.Level0GLParts = {}))['03-stream'] = install;
})(window);
