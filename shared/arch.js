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
  // Storeys: the deep level has floors above and below the tour's. Storey s is the same endless
  // plane shifted s * STOREY_SPAN chunks along x in engine coordinates, so the chunk store, the
  // quantum regions, the light bakes and the 5 x 5 window need no extra dimension. A storey stands
  // STOREY_H above the one below it. Storey 0 holds the tour; every other storey is deep
  // everywhere, at its physical position's depth (never under 3), so finishes and fog agree
  // between two storeys at one physical place.
  const STOREY_SPAN = 4096, STOREY_H = 3.5, STOREY_LO = -3, STOREY_HI = 3;
  const storeyOf = (cx) => Math.round(cx / STOREY_SPAN);
  const coreDepth = (cx, cz) => Math.max(0, -cx, cx - 2, -cz, cz - 1);
  function depthAt(cx, cz) {
    const s = storeyOf(cx);
    return s ? Math.max(3, coreDepth(cx - s * STOREY_SPAN, cz)) : coreDepth(cx, cz);
  }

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
  // The deep seam contract: 1 = open, 0 = wall, identical from both modules. A building (one
  // cluster, across a zone change too) is one open floor: a seam inside it stands nothing, so the
  // 16 m module grid never reads as a lattice of rooms. Its low end cell is the corner where four
  // modules meet, and it opens with the seam only inside the deep level, so a building's corners
  // stand only where its walls do. Between buildings the seam is a wall with openings (see
  // boundary below), and two spines meeting head on share a gate over their lanes' overlap.
  function deepEdgeOpenings(cx, cz, side, seed, m) {
    const bx = cx - (side === 'W' ? 1 : 0), bz = cz - (side === 'N' ? 1 : 0);
    if (depthAt(cx, cz) < 3 || depthAt(bx, bz) < 3) return false;
    const a = clusterOf(cx, cz, seed), b = clusterOf(bx, bz, seed);
    const spineA = spineOf(a, seed), spineB = spineOf(b, seed), salt = side === 'W' ? 1 : 2;
    const across = (s) => s.alongX === (side === 'W');
    if (a.id === b.id) {
      const deep = (x, z) => depthAt(x, z) >= 3;
      m.fill(1, deep(cx - 1, cz - 1) && deep(cx - 1, cz) && deep(cx, cz - 1) ? 0 : 1, CS);
      return true;
    }
    // A boundary: a wall with one wide break (3-4 m) and one to three openings (2-3 m) at hashed
    // places, never narrow doors, and where a building's finger or spine ends on it, its lane opens
    // there at full width (the building's entrance). The boundary stays a wall, but consecutive
    // boundary seams break at different places instead of stacking into one long line.
    const rand = rng(hash(cx, cz, salt, seed));
    const breaks = 2 + (rand() < 0.5) + (rand() < 0.2);
    for (let n = 0; n < breaks; n++) {
      const w = n ? 2 + (rand() < 0.4) : 3 + (rand() < 0.5), at = 1 + Math.floor(rand() * (CS - 1 - w));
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

  /* ---------- Level 0 connectors: the ways between two storeys ---------- */
  // A connector joins storey l (lower) and l + 1 (upper) at one physical module. Both storeys'
  // plans stamp the same cells, walls and lamps inside its footprint (the lower storey sees them
  // STOREY_H higher, in its own frame); each opens only its own doorway and seals the other's.
  // The jump between the two storeys happens deep inside, where no doorway can be seen: on the
  // ramp hall's turning landing, or in the ladder shaft between the two floors. A pit room is
  // the one way that is not seamless: you fall through the floor, the tape glitches and you land
  // below, under a ceiling with holes in it; a two-way connector is always within three modules.
  // Templates are in local cells (u across [0, W), v across [0, D)), heights in the upper
  // storey's frame. A cell's floor and ceiling are planes a + bu * u + bv * v; maps: 1 upper,
  // 2 lower, 3 both. Cells of one group are open to each other, linked groups too; every other
  // edge of the footprint is a 0.45 m wall, except the doorway of the storey being stamped.
  const CEIL0 = 2.6, WALL0 = 0.45, RAIL_H = 1.1;
  const PAIR_ODDS = 120;                 // per mille of the modules that can host a pair
  const linkKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
  const template = (W, D, voidAll = true) =>
    ({ W, D, cells: new Map(), links: new Set(), doors: [], walls: 3, voidAll, sw: null, ladder: null });
  function area(t, g, u0, v0, u1, v1, o = {}) {
    const fl = o.fl || [0, 0, 0], ce = o.ce || [fl[0] + CEIL0, fl[1], fl[2]];
    for (let v = v0; v < v1; v++) for (let u = u0; u < u1; u++) {
      t.cells.set(u * 64 + v, { u, v, g, fl, ce, maps: o.maps || 3, role: o.role || 1, vari: o.vari || 0,
        lamp: o.lamp !== undefined ? o.lamp : t.voidAll ? 0 : undefined,
        void: o.void !== undefined ? o.void : t.voidAll ? 3 : 0 });
    }
  }
  const link = (t, ...groups) => { for (let i = 1; i < groups.length; i++) t.links.add(linkKey(groups[i - 1], groups[i])); };
  const lampCode = (rand) => { const p = rand(); return p < 0.7 ? 1 : p < 0.9 ? 3 : 2; };
  const setLamp = (t, u, v, code) => { const c = t.cells.get(u * 64 + v); if (c) c.lamp = code; };

  // A ramp hall: two seven-metre flights at 1 in 4 either side of a turning landing. Each end
  // landing is reached from a side passage whose doorway faces back along the flight, so no
  // line of sight from the landing leaves the hall. The jump is the line between the two
  // flights' halves of the landing.
  function rampHall(rand) {
    const H = STOREY_H, lt = 3, run = 7, w = 3, g = H / 2 / run;
    const W = lt + run + 2, D = 4 + 2 * w, t = template(W, D);
    const a = 2, b = 2 + w, c = 2 + 2 * w;
    area(t, 'PT', 0, 0, lt, a);
    area(t, 'T', 0, a, lt, b);
    area(t, 'F1', lt, a, lt + run, b, { fl: [g * lt, -g, 0] });
    area(t, 'M', lt + run, a, W, c, { fl: [-H / 2, 0, 0], role: 4 });
    area(t, 'F2', lt, b, lt + run, c, { fl: [-H - g * lt, g, 0] });
    area(t, 'X', 0, b, lt, c, { fl: [-H, 0, 0] });
    area(t, 'PX', 0, c, lt, D, { fl: [-H, 0, 0] });
    link(t, 'PT', 'T', 'F1', 'M', 'F2', 'X', 'PX');
    t.doors.push({ line: 'u', at: lt, from: 0, to: a, map: 1 }, { line: 'u', at: lt, from: c, to: D, map: 2 });
    for (const [u, v] of [[1, a + 1], [lt + 3, a + 1], [lt + run + (rand() < 0.5 ? 0 : 1), b - (rand() < 0.5 ? 1 : 0)],
      [lt + 3, b + 1], [1, b + 1]]) setLamp(t, u, v, lampCode(rand));
    if (rand() < 0.5) setLamp(t, 1, rand() < 0.5 ? 0 : 1, lampCode(rand));
    if (rand() < 0.5) setLamp(t, 1, c + (rand() < 0.5 ? 0 : 1), lampCode(rand));
    t.sw = { type: 'line', at: b };
    return t;
  }

  // A ladder shaft: a base room in the lower storey, the shaft, and a hole in its wall one storey
  // up that opens into a closet of the upper storey. Both rooms turn before their doorways (which
  // face each other across a small alcove outside), so the shaft never sees out. The ladder
  // stands in the middle of the shaft's three metres, so its rails can run on at its head. The
  // jump is a height in the shaft, between the two floors.
  function ladderShaft(rand) {
    const H = STOREY_H, t = template(6, 5);
    area(t, 'B', 0, 0, 2, 3, { fl: [-H, 0, 0] });
    area(t, 'PB', 0, 3, 2, 5, { fl: [-H, 0, 0] });
    area(t, 'S', 2, 0, 4, 3, { fl: [-H, 0, 0], ce: [CEIL0, 0, 0], role: 2 });
    area(t, 'C', 4, 0, 6, 3);
    area(t, 'PC', 4, 3, 6, 5);
    link(t, 'PB', 'B', 'S', 'C', 'PC');
    t.doors.push({ line: 'u', at: 2, from: 3, to: 5, map: 2 }, { line: 'u', at: 4, from: 3, to: 5, map: 1 });
    t.cells.get(4 * 64 + 1).vari = 3;   // the ladder, under the hole in the wall
    t.ladder = { u: 4 };                 // its face: the shaft's +u edge
    setLamp(t, rand() < 0.5 ? 0 : 1, 3 + (rand() < 0.5 ? 0 : 1), lampCode(rand));
    setLamp(t, rand() < 0.5 ? 4 : 5, 3 + (rand() < 0.5 ? 0 : 1), lampCode(rand));
    setLamp(t, 3, Math.floor(rand() * 3), rand() < 0.75 ? 1 : 3);
    t.sw = { type: 'height', at: 0.6 };
    return t;
  }

  // A pit room: a walled room of the upper storey, its floor a grid of 2 m pits between 1 m
  // beams, two or three wide openings. Below, the pits are holes in the lower storey's ceiling.
  function pitRoom(rand) {
    const H = STOREY_H, n = 2 + (rand() < 0.5 ? 1 : 0), m = 2 + (rand() < 0.4 ? 1 : 0);
    const W = 3 * n + 1, D = 3 * m + 1, t = template(W, D, false);
    t.walls = 1;
    area(t, 'R', 0, 0, W, D, { maps: 1 });
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      area(t, 'P', 1 + 3 * i, 1 + 3 * j, 3 + 3 * i, 3 + 3 * j,
        { fl: [-H, 0, 0], ce: [CEIL0, 0, 0], role: 3, void: 1, vari: { 1: 5, 2: 6 }, lamp: { 2: 0 } });
    }
    link(t, 'R', 'P');
    const sides = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [sides[i], sides[j]] = [sides[j], sides[i]]; }
    for (let k = 0, doors = 2 + (rand() < 0.4 ? 1 : 0); k < doors; k++) {
      const side = sides[k], along = side < 2 ? W : D, at = 1 + Math.floor(rand() * (along - 3));
      t.doors.push({ line: side < 2 ? 'v' : 'u', at: side === 0 || side === 2 ? 0 : side === 1 ? D : W, from: at, to: at + 2, map: 1 });
    }
    t.sw = { type: 'fall', at: -0.6 };
    return t;
  }

  // Which pair a module can host, and what: the pair's parity checkerboard keeps a module of
  // storey s from hosting both the pair below it and the pair above it. Storey 0 keeps its tour
  // core and the ring around it clear.
  function connectorBase(pcx, pcz, l, seed) {
    if (((pcx + pcz + l) & 1) !== 0 || l < STOREY_LO || l + 1 > STOREY_HI) return null;
    if ((l === 0 || l === -1) && coreDepth(pcx, pcz) < 4) return null;
    const h = hash(pcx, pcz, 0x5701 + l * 7919, seed);
    if (h % 1000 >= PAIR_ODDS) return null;
    const k = (h >>> 10) % 100;
    return k < 40 ? 'ramp' : k < 70 ? 'ladder' : 'pits';
  }
  // A pit room is one way down: it needs a ramp or ladder of its pair within three modules.
  function connectorKind(pcx, pcz, l, seed) {
    const k = connectorBase(pcx, pcz, l, seed);
    if (k !== 'pits') return k;
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
      const n = (dx || dz) && connectorBase(pcx + dx, pcz + dz, l, seed);
      if (n && n !== 'pits') return 'pits';
    }
    return 'ramp';
  }
  // The spine lane of a storey's module (plus a cell either side): connectors keep off it.
  function laneBox(cx, cz, seed) {
    const cluster = clusterOf(cx, cz, seed), macro = macroOf(cx, cz, seed, cluster);
    if (macro.role === 'wing') return null;
    const { lane, width, alongX } = macro.spine;
    return alongX ? { x0: 0, z0: lane - 1, x1: CS, z1: lane + width + 1 } : { x0: lane - 1, z0: 0, x1: lane + width + 1, z1: CS };
  }

  const connectorCache = new Map();
  function connectorOf(pcx, pcz, l, seed) {
    const key = seed + ':' + pcx + ':' + pcz + ':' + l;
    if (connectorCache.has(key)) return connectorCache.get(key);
    if (connectorCache.size > 4096) connectorCache.clear();
    const kind = connectorKind(pcx, pcz, l, seed);
    let c = null;
    if (kind) {
      const rand = rng(hash(pcx, pcz, 0x5702 + l * 31, seed));
      const t = kind === 'ramp' ? rampHall(rand) : kind === 'ladder' ? ladderShaft(rand) : pitRoom(rand);
      // Orientation and place vary per connector; both storeys' spine lanes are avoided when
      // any placement can, else the least overlap stands.
      const lanes = [laneBox(pcx + (l + 1) * STOREY_SPAN, pcz, seed), laneBox(pcx + l * STOREY_SPAN, pcz, seed)].filter(Boolean);
      let cost = Infinity;
      for (let tries = 0; tries < 24 && cost > 0; tries++) {
        const rot = Math.floor(rand() * 4), mir = rand() < 0.5;
        const X = rot & 1 ? t.D : t.W, Z = rot & 1 ? t.W : t.D;
        const ox = 2 + Math.floor(rand() * (13 - X)), oz = 2 + Math.floor(rand() * (13 - Z));
        let k = 0;
        for (const b of lanes) k += Math.max(0, Math.min(ox + X, b.x1) - Math.max(ox, b.x0)) * Math.max(0, Math.min(oz + Z, b.z1) - Math.max(oz, b.z0));
        if (k < cost) { cost = k; c = { kind, l, t, rot, mir, ox, oz, X, Z, stamps: [null, null, null] }; }
      }
    }
    connectorCache.set(key, c);
    return c;
  }

  // One storey's stamp of a connector, in module-local cells and metres.
  function stampOf(c, map) {
    if (c.stamps[map]) return c.stamps[map];
    const { t, rot, mir, ox, oz } = c, NC = CS * CS, lift = map === 2 ? STOREY_H : 0;
    // Local (u, v) to module (x, z): mirror v, turn rot quarter turns, offset.
    const P = (u, v) => {
      const w = mir ? t.D - v : v;
      const q = rot === 0 ? [u, w] : rot === 1 ? [t.D - w, u] : rot === 2 ? [t.W - u, t.D - w] : [w, t.W - u];
      return [ox + q[0], oz + q[1]];
    };
    const p0 = P(0, 0), pu = P(1, 0), pv = P(0, 1);
    const eu = [pu[0] - p0[0], pu[1] - p0[1]], ev = [pv[0] - p0[0], pv[1] - p0[1]];
    const local = (x, z) => [(x - p0[0]) * eu[0] + (z - p0[1]) * eu[1], (x - p0[0]) * ev[0] + (z - p0[1]) * ev[1]];
    const plane = (f, X, Z) => {
      const [u, v] = local(X, Z);
      return [f[0] + f[1] * u + f[2] * v + lift, f[1] * eu[0] + f[2] * ev[0], f[1] * eu[1] + f[2] * ev[1]];
    };
    const pick = (o) => (o !== null && typeof o === 'object' ? o[map] : o);
    const s = {
      kind: c.kind, map, lower: c.l, storey: map === 1 ? c.l + 1 : c.l, ox, oz, X: c.X, Z: c.Z,
      cells: [], walls: [], clear: new Uint8Array(NC), void: new Uint8Array(NC), role: new Uint8Array(NC),
      conn: new Uint8Array(NC), local, sw: null, ladder: null,
      // Into the other storey: engine chunks along x, and the eye's height in the new frame.
      dcx: (map === 1 ? -1 : 1) * STOREY_SPAN, dy: map === 1 ? STOREY_H : -STOREY_H,
    };
    const seamless = c.kind !== 'pits';
    for (const cell of t.cells.values()) {
      if (!(cell.maps & map)) continue;
      const q = P(cell.u + 0.5, cell.v + 0.5), X = Math.floor(q[0]), Z = Math.floor(q[1]), i = Z * CS + X;
      const f = plane(cell.fl, X, Z), e = plane(cell.ce, X, Z), lamp = pick(cell.lamp);
      s.cells.push({ i, fl: f[0], flGx: f[1], flGz: f[2], ce: e[0], ceGx: e[1], ceGz: e[2],
        lamp: lamp === undefined ? -1 : lamp, vari: pick(cell.vari) || 0 });
      s.role[i] = cell.role;
      if (cell.void & map) s.void[i] = 1;
      if (seamless) s.conn[i] = 1;
    }
    const has = (u, v) => { const n = t.cells.get(u * 64 + v); return n && (n.maps & map) ? n : null; };
    const half = WALL0 / 2;
    if (t.walls & map) {
      const runs = new Map();
      const doorAt = (line, at, s0) => t.doors.find((d) => d.line === line && d.at === at && s0 >= d.from && s0 < d.to);
      for (const cell of t.cells.values()) {
        if (!(cell.maps & map)) continue;
        for (const [du, dv] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const n = has(cell.u + du, cell.v + dv);
          if (n && (n.g === cell.g || t.links.has(linkKey(n.g, cell.g)) || du < 0 || dv < 0)) continue;
          const line = du ? 'u' : 'v', at = du ? cell.u + (du > 0 ? 1 : 0) : cell.v + (dv > 0 ? 1 : 0), s0 = du ? cell.v : cell.u;
          // A doorway is no part of a run: the other storey's is sealed apart, outside (below).
          if (!n && doorAt(line, at, s0)) continue;
          const k = line + at;
          if (!runs.has(k)) runs.set(k, { line, at, list: [] });
          runs.get(k).list.push(s0);
        }
      }
      // Collinear edges merge into one wall, each end run on by half a thickness so corners close.
      const slab = (line, a0, a1, c0, c1) => {
        const A = line === 'u' ? P(c0, a0) : P(a0, c0), B = line === 'u' ? P(c1, a1) : P(a1, c1);
        s.walls.push({ x0: Math.min(A[0], B[0]), z0: Math.min(A[1], B[1]), x1: Math.max(A[0], B[0]), z1: Math.max(A[1], B[1]) });
      };
      for (const { line, at, list } of runs.values()) {
        list.sort((a, b) => a - b);
        for (let i = 0; i < list.length;) {
          let j = i;
          while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
          slab(line, list[i] - half, list[j] + 1 + half, at - half, at + half);
          i = j + 1;
        }
      }
      // A troffer is a 0.54 × 0.94 m panel, long along z, centred in its cell: a lamp whose panel
      // would run into a wall moves to a free cell of its own room, or is left out. The runs are
      // the same in both storeys, so both decide alike.
      const cellAt = (cell) => { const q = P(cell.u + 0.5, cell.v + 0.5); return Math.floor(q[1]) * CS + Math.floor(q[0]); };
      const entry = new Map(s.cells.map((q) => [q.i, q]));
      const blocked = (i) => {
        const x = i % CS, z = Math.floor(i / CS);
        return s.walls.some((w) => w.x0 < x + 0.77 && w.x1 > x + 0.23 && w.z0 < z + 0.97 && w.z1 > z + 0.03);
      };
      for (const cell of t.cells.values()) {
        if (!(cell.maps & map)) continue;
        const a = entry.get(cellAt(cell));
        if (a.lamp <= 0 || !blocked(a.i)) continue;
        let to = null;
        for (const o of t.cells.values()) {
          if (o.g !== cell.g || !(o.maps & map)) continue;
          const b = entry.get(cellAt(o));
          if (b.lamp === 0 && !blocked(b.i)) { to = b; break; }
        }
        if (to) to.lamp = a.lamp;
        a.lamp = 0;
      }
      // The other storey's doorway is filled by a half-thick panel set wholly outside the
      // footprint, between the jambs: every wall face and light sample inside the connector
      // stays the same in both storeys, and the panel's outer face is flush with the wall's.
      for (const d of t.doors) {
        if (d.map === map) continue;
        const inside = d.line === 'u' ? has(d.at - 1, d.from) : has(d.from, d.at - 1);
        slab(d.line, d.from + half, d.to - half, inside ? d.at : d.at - half, inside ? d.at + half : d.at);
      }
      // A fixed ladder's rails run on 1.1 m above the floor at its head, flared apart to walk
      // through: from the floor above they show where it goes down.
      if (t.ladder) {
        const lv = [...t.cells.values()].find((q) => q.vari === 3).v + 0.5;
        for (const side of [-1, 1]) {
          const A = P(t.ladder.u + 0.01, lv + side * 0.36), B = P(t.ladder.u + 0.07, lv + side * 0.42);
          s.walls.push({ x0: Math.min(A[0], B[0]), z0: Math.min(A[1], B[1]), x1: Math.max(A[0], B[0]), z1: Math.max(A[1], B[1]),
            y0: lift, y1: lift + RAIL_H });
        }
      }
    }
    // Other partitions keep off the footprint, a cell around it and two cells before each doorway.
    const clearAt = (x, z) => { if (x >= 0 && z >= 0 && x < CS && z < CS) s.clear[z * CS + x] = 1; };
    for (let z = oz - 1; z <= oz + c.Z; z++) for (let x = ox - 1; x <= ox + c.X; x++) clearAt(x, z);
    for (const d of t.doors) {
      if (d.map !== map) continue;
      for (let s0 = d.from; s0 < d.to; s0++) {
        const inside = d.line === 'u' ? has(d.at - 1, s0) : has(s0, d.at - 1);
        for (let k = 0; k < 2; k++) {
          const o = inside ? d.at + k : d.at - 1 - k;
          const q = d.line === 'u' ? P(o + 0.5, s0 + 0.5) : P(s0 + 0.5, o + 0.5);
          clearAt(Math.floor(q[0]), Math.floor(q[1]));
        }
      }
    }
    s.sw = t.sw.type === 'line' ? { type: 'line', at: t.sw.at } : { type: t.sw.type, at: t.sw.at + lift };
    if (t.ladder) {
      // The ladder's face (template u) and its cell's centre, in module metres.
      const lc = s.cells.find((q) => q.vari === 3);
      s.ladder = { nx: eu[0], nz: eu[1], u: t.ladder.u, x: lc.i % CS + 0.5, z: Math.floor(lc.i / CS) + 0.5 };
    }
    c.stamps[map] = s;
    return s;
  }

  // The connector stamped in engine chunk (cx, cz), or null.
  function connectorAt(cx, cz, seed) {
    const s = storeyOf(cx), pcx = cx - s * STOREY_SPAN;
    const l = ((pcx + cz + s) & 1) === 0 ? s : s - 1;
    if (l < STOREY_LO || l + 1 > STOREY_HI) return null;
    const c = connectorOf(pcx, cz, l, seed);
    return c ? stampOf(c, s === l + 1 ? 1 : 2) : null;
  }

  return {
    hash, rng,
    ZONES, ZONE, CIRCULATION, PACE, pace, structuralChance,
    clusterOf, spineOf, onSpine, macroOf, sectionOf,
    fingerOf, quietOf, setPieceOf, THEMES, themeOf, zoneOf,
    level0: { CS, depthAt, deepEdgeOpenings, bayOf, bayLines, STOREY_SPAN, STOREY_H, STOREY_LO, STOREY_HI,
      storeyOf, connectorAt },
  };
});
