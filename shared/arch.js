/* arch.js — one architectural language for the two buildings: Level 0's deep map (quantum.js,
 * render.js) and the lab (lab/gen.js). Zones, circulation tiers, depth pacing and the site plan
 * are written here once; each generator realises them within its renderer's limits.
 * Pure: no DOM, timers or network. Load it before quantum.js, render.js and lab/gen.js.
 *
 * The site plan works in module-index space: (cx, cz) is a Level 0 chunk or a lab cell. Modules
 * group into clusters (one building each, around a jittered site point); a cluster has one
 * corridor spine row, a core module on it, and wings off it.
 */
'use strict';

(function (root, factory) {
  const api = factory();
  root.Arch = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /* ---------- deterministic hashing (quantum.js and render.js use the same) ---------- */
  function hash(a, b, c, d) {
    let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1) ^ Math.imul(d | 0, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return (h ^ (h >>> 15)) >>> 0;
  }
  function rng(s) {
    let x = s | 0;
    return () => {
      x = (x + 0x6d2b79f5) | 0;
      let t = Math.imul(x ^ (x >>> 15), 1 | x);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- zones ---------- */
  // Order matters: hashes index this list.
  const ZONES = ['common', 'white', 'clinical', 'domestic', 'hotel', 'pool', 'service', 'dark'];
  // from: unlock depth. light: { mood, pitch (lamp grid, m), dead (per-lamp dead %) }.
  // deadAdd/dimAdd: added to the pace thresholds for room light conditions. airy: wide openings
  // between same-building modules. finish: lab surface families, lamp = lab TINTS index, hue = lab
  // HUES index. wings: weights over suite | cellular | open | maze. datum: split-level offsets (m)
  // a wing may take. bay: cellular bay width (m), 0 = the default.
  const zone = (from, mood, pitch, dead, deadAdd, dimAdd, airy, finish, wings, datum, bay) =>
    ({ from, light: { mood, pitch, dead }, deadAdd, dimAdd, airy, finish, wings, datum, bay });
  const fin = (wall, wallAlt, floor, corridorFloor, ceiling, lamp, hue, wainscot = null) =>
    ({ wall, wallAlt, floor, corridorFloor, ceiling, lamp, hue, wainscot });
  const BOTH = [0.54, -0.54];
  const ZONE = {
    common: zone(3, 1.0, 3, 4, 0, 0, true, fin('stripe', 'paint', 'carpet', 'carpet', 'acoustic', 0, 0), [5, 2, 2, 0], BOTH, 0),
    white: zone(3, 1.0, 3, 2, 0, 0, true, fin('paint', 'panel', 'terrazzo', 'lino', 'plaster', 1, 8), [3, 3, 3, 0], BOTH, 0),
    clinical: zone(4, 0.96, 3, 6, 0, 0, false, fin('paint', 'tile', 'lino', 'lino', 'acoustic', 2, 3, 'tile'), [2, 6, 1, 0], BOTH, 3.3),
    domestic: zone(4, 0.92, 4, 10, 0, 8, false, fin('floral', 'damask', 'carpetPat', 'parquet', 'plaster', 1, 2), [5, 3, 1, 0], [0.54], 0),
    hotel: zone(4, 0.84, 4, 12, 0, 8, false, fin('damask', 'pinstripe', 'carpetPat', 'carpetPat', 'plaster', 4, 1), [1, 7, 1, 0], [0.54], 3.9),
    pool: zone(6, 0.98, 4, 4, 0, 0, true, fin('tile', 'tile', 'tile', 'tile', 'plaster', 2, 7), [1, 1, 6, 0], [-0.9], 0),
    service: zone(3, 0.78, 4, 22, 10, 0, false, fin('block', 'brick', 'concrete', 'concrete', 'concrete', 3, 9), [3, 2, 1, 3], BOTH, 0),
    dark: zone(4, 0.25, 4, 100, 0, 0, true, fin('paint', 'block', 'carpet', 'concrete', 'acoustic', 0, 1), [3, 1, 2, 3], [-0.9], 0),
  };

  /* ---------- circulation tiers: spine, finger, room, party wall, building boundary ---------- */
  const CIRCULATION = {
    spine: { width: [2.4, 3.0], maxH: 2.5, lamps: 'row' },
    finger: { width: [1.8, 2.2], maxH: 2.5, lamps: 'row' },
    room: { extra: 0.2 },
    party: { doors: 1, airyWide: 0.5 },
    boundary: { doors: 1 },
  };

  /* ---------- pacing: one band table keyed by depth ---------- */
  // rate: share of modules with odd furniture; tier: the furniture pool; dead/dim: room light
  // thresholds (% of rooms); soft: per-room soft anomaly chance; classes: anomaly classes allowed.
  const PACE = [
    { depths: [3, 3], rate: 0.16, tier: 'entry', dead: 6, dim: 18, soft: 0.12, classes: [] },
    { depths: [4, 5], rate: 0.26, tier: 'mid', dead: 14, dim: 32, soft: 0, classes: ['section'] },
    { depths: [6, 6], rate: 0.38, tier: 'deep', dead: 24, dim: 44, soft: 0, classes: ['bay'] },
    { depths: [7, Infinity], rate: 0.38, tier: 'last', dead: 24, dim: 44, soft: 0, classes: ['bay', 'surreal'] },
  ];
  const pace = (depth) => PACE[depth <= 3 ? 0 : depth <= 5 ? 1 : depth === 6 ? 2 : 3];
  // Chance that a module carries one structural anomaly; recall (Level 0) or epoch (lab) adds.
  const structuralChance = (depth, recall) => depth < 4 ? 0 : Math.min(0.5, (depth - 3) * 0.1 + recall * 0.05);

  /* ---------- the site plan, in module-index space ---------- */
  function clusterOf(cx, cz, seed) {
    const gx = Math.floor(cx / 3), gz = Math.floor(cz / 3);
    const jitter = (x, z, salt) => 0.4 + 2.2 *
      (hash(hash(x, z, salt, seed), 0x9e3779b1, 0x85ebca6b, 0x27d4eb2d) / 4294967296);
    let best = Infinity, bestGx = gx, bestGz = gz, sx = 0, sz = 0;
    for (let z = gz - 1; z <= gz + 1; z++) for (let x = gx - 1; x <= gx + 1; x++) {
      const px = x * 3 + jitter(x, z, 0x49b1), pz = z * 3 + jitter(x, z, 0x49b2);
      const dx = cx + 0.5 - px, dz = cz + 0.5 - pz, d = dx * dx + dz * dz;
      if (d < best) { best = d; bestGx = x; bestGz = z; sx = px; sz = pz; }
    }
    return { id: bestGx + ',' + bestGz, gx: bestGx, gz: bestGz, h: hash(bestGx, bestGz, 0x49a1, seed), sx, sz };
  }

  // One corridor spine per cluster: the chunk row (alongX) or column through its site point,
  // crossing every same-cluster seam on it at a fixed lane. Seeded apart from cluster.h.
  function spineOf(cluster, seed) {
    const s = hash(cluster.gx, cluster.gz, 0x5b1e, seed), alongX = (s & 1) === 1;
    return { alongX, row: Math.floor(alongX ? cluster.sz : cluster.sx), lane: 5 + (s >>> 1) % 5, width: 2 + ((s >>> 8) & 1) };
  }
  function onSpine(cx, cz, spine) { return (spine.alongX ? cz : cx) === spine.row; }

  // A cluster builds as one building: its spine row is corridor, its core a hall, and its wings
  // share one room grammar (one wing in five takes the cluster hall). Fingers branch off the
  // spine through the wings.
  function macroOf(cx, cz, seed, cluster) {
    const spine = spineOf(cluster, seed), on = onSpine(cx, cz, spine);
    const core = on && Math.floor(cluster.sx) === cx && Math.floor(cluster.sz) === cz;
    return { role: core ? 'core' : on ? 'spine' : 'wing', spine, finger: fingerOf(cluster, seed) };
  }

  function sectionOf(h, area, depth) {
    const p = (h >>> 4) & 31, t = (h & 15) / 15;
    const profile = (kind, lo, hi) => ({ kind, baseCeil: lo + (hi - lo) * t });
    const tall = () => profile('tall', 4.2, 4.8);
    switch (area) {
      case 'pool': return p < 16 ? tall() : profile('split', 3.4, 3.8);
      case 'white': return p < 13 ? profile('tall', 4.2, 5) :
        p < 24 ? profile('normal', 2.7, 2.9) : profile('split', 3.2, 3.6);
      case 'dark': return p < 11 ? profile('tall', 3.8, 4.6) :
        p < 26 ? profile('normal', 2.6, 3) : profile('low', 2.1, 2.2);
      case 'service': return p < 10 ? profile('low', 2.1, 2.25) :
        p < 23 ? profile('normal', 2.6, 3.1) : profile('tall', 4, 4.6);
      default: return p < 16 || p >= 28 && depth < 4 ? profile('normal', 2.6, 2.8) :
        p < 23 ? tall() : p < 28 ? profile('split', 3.2, 3.7) : profile('low', 2.08, 2.22);
    }
  }

  // A finger: the corridor branch that runs through a cluster's wings, perpendicular to the
  // spine, at a fixed lane (module-local units, like spine.lane).
  function fingerOf(cluster, seed) {
    const s = hash(cluster.gx, cluster.gz, 0xf19e, seed);
    return { lane: 5 + (s % 5), width: 2 };
  }
  // One building in four (from depth 4) is quiet: calmer light, no inherited anomalies.
  const quietOf = (cluster, depth, seed) => depth >= 4 && hash(cluster.gx, cluster.gz, 0x9a1e, seed) / 4294967296 < 0.25;
  // One building in five (from depth 5) is a set piece: its core takes the court, its spine a stretch.
  const setPieceOf = (cluster, depth, seed) => depth >= 5 && hash(cluster.gx, cluster.gz, 0x5e7, seed) % 5 === 0;

  /* ---------- themes: neighbourhoods of clusters that share a programme ---------- */
  // weight: share of neighbourhoods; zones: weights over the zones a theme's buildings take.
  const THEMES = {
    office: { weight: 35, zones: { common: 6, white: 3, clinical: 1, service: 1 } },
    institution: { weight: 20, zones: { clinical: 5, white: 3, common: 2, service: 1 } },
    residence: { weight: 20, zones: { domestic: 5, hotel: 4, common: 1, service: 1 } },
    wet: { weight: 10, zones: { pool: 5, white: 3, service: 2, clinical: 1 } },
    back: { weight: 15, zones: { service: 5, dark: 3, common: 2 } },
  };
  const THEME_NAMES = Object.keys(THEMES);
  const THEME_TOTAL = THEME_NAMES.reduce((t, k) => t + THEMES[k].weight, 0);
  // A neighbourhood is 3 x 3 cluster grid cells.
  function themeOf(cluster, seed) {
    let pick = THEME_TOTAL * (hash(Math.floor(cluster.gx / 3), Math.floor(cluster.gz / 3), 0x7e3, seed) / 4294967296);
    for (const name of THEME_NAMES) if ((pick -= THEMES[name].weight) < 0) return name;
    return THEME_NAMES[THEME_NAMES.length - 1];
  }
  // The zone a building takes: its theme's weights over the zones unlocked at this depth.
  function zoneOf(cluster, depth, seed) {
    const weights = THEMES[themeOf(cluster, seed)].zones;
    const open = Object.keys(weights).filter((z) => ZONE[z].from <= depth);
    if (!open.length) return 'common';
    let pick = open.reduce((t, z) => t + weights[z], 0) * (cluster.h / 4294967296);
    for (const z of open) if ((pick -= weights[z]) < 0) return z;
    return open[open.length - 1];
  }

  /* ---------- Level 0: 16 m chunks around the tour core, and the deep seam contract ---------- */
  const CS = 16;
  function depthAt(cx, cz) {
    return Math.max(0, -cx, cx - 2, -cz, cz - 1);
  }
  const isLandmark = (cx, cz) => cx === -3 && cz === 0;

  // Bays: a building's room grid, world-aligned per building (one pitch for the whole cluster,
  // whatever its zone at each depth) so a partition on one side of a seam continues on the other.
  // Wings take their bays along the finger, the spine row along the spine; the other axis gives
  // the lines a wing's suites split on and a spine room's walls run on into the wing.
  function bayOf(cluster, seed) {
    const s = hash(cluster.gx, cluster.gz, 0xba7, seed);
    const pitch = ZONE[zoneOf(cluster, Infinity, seed)].bay || 4.2 + 0.6 * (s % 4);
    return { pitch, offset: pitch * ((s >>> 8) % 1000) / 1000 };
  }
  // The bay lines of module index i along a bay axis, in module-local metres, on the quarter-metre
  // walk raster and inside one mask cell (so a partition crosses a seam on one post). A line under
  // a metre from the module edge is left out: that bay just runs on across the seam.
  function bayLines(bay, i) {
    const lo = i * CS, lines = [];
    for (let k = Math.ceil((lo + 1 - bay.offset) / bay.pitch); ; k++) {
      const w = bay.offset + k * bay.pitch;
      if (w > lo + CS - 1) break;
      const u = Math.round((w - lo) * 4) / 4, c = Math.floor(w - lo);
      lines.push(Math.min(Math.max(u, c + 0.25), c + 0.75));
    }
    return lines;
  }
  // A spine bay line this close to the finger band gives way to the branch's cross walls.
  const nearFinger = (u, f) => u > f - 1.28 && u < f + 3.28;

  // The deep seam contract: 1 = open, 0 = wall, identical from both modules. Inside one building
  // (one cluster, across a zone change too) a seam continues the building instead of closing every
  // module, so the 16 m module grid stops reading as a lattice of rooms:
  //   - the spine seam carries the corridor portal, and its side rooms run on across it;
  //   - a seam the finger crosses carries the finger portal (one wall cell either side, where the
  //     corridor walls cross); its room bands stay open, so the wing's rooms straddle it, and next
  //     to the spine row (spine rooms or the core hall) it stands posts where the spine rooms'
  //     cross walls run on into the wing;
  //   - a seam between two wings' backs stands posts where the bay partitions cross it, and most
  //     bays run through; one in ten keeps a party wall with one door.
  // Between buildings the seam is a wall with doors (see boundary below), and two spines meeting
  // head on share a gate over their lanes' overlap.
  function deepEdgeOpenings(cx, cz, side, seed, m) {
    const bx = cx - (side === 'W' ? 1 : 0), bz = cz - (side === 'N' ? 1 : 0);
    if (depthAt(cx, cz) < 3 || depthAt(bx, bz) < 3 || isLandmark(cx, cz) || isLandmark(bx, bz)) return false;
    const a = clusterOf(cx, cz, seed), b = clusterOf(bx, bz, seed);
    const spineA = spineOf(a, seed), spineB = spineOf(b, seed), salt = side === 'W' ? 1 : 2;
    const across = (s) => s.alongX === (side === 'W');
    if (a.id === b.id) {
      const bay = bayOf(a, seed), f = fingerOf(a, seed).lane;
      const along = (spineAxis) => spineAxis === spineA.alongX ? cx : cz;
      // The seam's low end cell is the corner where four modules meet: inside the deep level it
      // opens with the seam, so a building's corners stand only where its walls do.
      const deep = (x, z) => depthAt(x, z) >= 3 && !isLandmark(x, z);
      m.fill(1, deep(cx - 1, cz - 1) && deep(cx - 1, cz) && deep(cx, cz - 1) ? 0 : 1, CS);
      if (across(spineA) && onSpine(cx, cz, spineA)) {
        const lo = spineA.lane, hi = lo + spineA.width;
        m.fill(0, lo - 2, lo); m.fill(0, hi, hi + 2);
      } else if (across(spineA)) {
        const posts = new Set(bayLines(bay, along(false)).map(Math.floor));
        let lo = 1;
        for (let i = 1; i <= CS; i++) {
          if (i < CS && !posts.has(i)) continue;
          if (i - lo >= 2 && hash(cx, cz, 0xba0 + lo * 4 + salt, seed) % 10 === 0) {
            m.fill(0, lo, i);
            m[lo + hash(cx, cz, 0xbb0 + lo * 4 + salt, seed) % (i - lo)] = 1;
          }
          lo = i + 1;
        }
        for (const i of posts) m[i] = 0;
      } else {
        // Beside the spine row (spine rooms or the core hall) posts stand where its cross walls
        // run on into the wing.
        if ([[cx, cz], [bx, bz]].some(([x, z]) => macroOf(x, z, seed, a).role !== 'wing')) {
          for (const u of bayLines(bay, along(true))) if (!nearFinger(u, f)) m[Math.floor(u)] = 0;
        }
        m[f - 1] = 0; m[f + 2] = 0;
      }
      return true;
    }
    // A boundary: a wall with one wide break (3-4 m) and one to three doors (1-2 m) at hashed
    // places, and where a building's finger or spine ends on it, its corridor opens there at full
    // width (the building's entrance). The boundary stays a wall, but consecutive boundary seams
    // break at different places instead of stacking into one long line.
    const rand = rng(hash(cx, cz, salt, seed));
    const doors = 2 + (rand() < 0.5) + (rand() < 0.2);
    for (let n = 0; n < doors; n++) {
      const w = n ? 1 + (rand() < 0.4) : 3 + (rand() < 0.5), at = 1 + Math.floor(rand() * (CS - 1 - w));
      m.fill(1, at, at + w);
    }
    for (const [x, z, c, s] of [[cx, cz, a, spineA], [bx, bz, b, spineB]]) {
      if (across(s) ? onSpine(x, z, s) : macroOf(x, z, seed, c).role === 'wing') {
        const lo = across(s) ? s.lane : fingerOf(c, seed).lane;
        m.fill(1, lo, lo + (across(s) ? s.width : 2));
      }
    }
    if (across(spineA) && across(spineB) && onSpine(cx, cz, spineA) && onSpine(bx, bz, spineB)) {
      const lo = Math.max(spineA.lane, spineB.lane);
      const hi = Math.min(spineA.lane + spineA.width, spineB.lane + spineB.width);
      if (hi > lo) {
        m.fill(0, Math.min(spineA.lane, spineB.lane) - 2, Math.max(spineA.lane + spineA.width, spineB.lane + spineB.width) + 2);
        m.fill(1, lo, hi);
      }
    }
    if (!m.some(Boolean)) m.fill(1, 2, 3);
    return true;
  }

  return {
    hash, rng,
    ZONES, ZONE, CIRCULATION, PACE, pace, structuralChance,
    clusterOf, spineOf, onSpine, macroOf, sectionOf,
    fingerOf, quietOf, setPieceOf, THEMES, themeOf, zoneOf,
    level0: { CS, depthAt, isLandmark, deepEdgeOpenings, bayOf, bayLines, nearFinger },
  };
});
