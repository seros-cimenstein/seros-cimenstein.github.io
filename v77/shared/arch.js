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
  // Normalise Level 0's storey-packed cx back to physical module x so stacked storeys share one
  // building footprint, bay grid and structural column lattice; lab cells (|cx| < 2048) stay exact.
  const STOREY_SPAN = 4096, STOREY_H = 3.5;
  const storeyOf = (cx) => Math.round(cx / STOREY_SPAN);
  const physCx = (cx) => cx - storeyOf(cx) * STOREY_SPAN;

  function clusterOf(cx, cz, seed) {
    cx = physCx(cx);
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
  function onSpine(cx, cz, spine) { return (spine.alongX ? cz : physCx(cx)) === spine.row; }

  // A cluster builds as one building: its spine row is corridor, its core a hall, and its wings
  // share one room grammar (one wing in five takes the cluster hall). Fingers branch off the
  // spine through the wings.
  function macroOf(cx, cz, seed, cluster) {
    const pcx = physCx(cx);
    const spine = spineOf(cluster, seed), on = onSpine(pcx, cz, spine);
    const core = on && Math.floor(cluster.sx) === pcx && Math.floor(cluster.sz) === cz;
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
  // Storeys: the deep level has real stacked floors above and below the tour's, without end
  // either way. Storey s sits at physical elevation s * STOREY_H (3.5 m: 2.6 m room height plus
  // a 0.90 m structural slab and ceiling plenum). In the chunk store and quantum model, storey s
  // at physical module (pcx, cz) is addressed by engine chunk x = pcx + s * STOREY_SPAN; world
  // rendering, lighting and movement operate in continuous 3D (x, y, z) across stacked storeys.
  // Storey 0 holds the protected tour at depth <= 2; every other storey is deep everywhere.
  const OPEN_UP = 1, OPEN_DN = 2, OPEN_PLENUM = 4;
  // Stair cells (STAIR) cut their floor plane into treads (20 risers per storey); chute cells
  // (CHUTE) are steep one-way angled descents that slide the body down into a lower room.
  const STAIR = 7, CHUTE = 8, STAIR_RISE = STOREY_H / 20;
  const storeyFromY = (y) => Math.floor((y + 0.35) / STOREY_H);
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
  // walk raster and inside one mask cell (so a partition crosses a seam on one post). Normalising
  // i by physCx keeps stacked storeys aligned to the same building structural grid.
  function bayLines(bay, i) {
    const lo = physCx(i) * CS, lines = [];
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
  // 16 m module grid never reads as a lattice of rooms. Between buildings, bearing boundary walls
  // align vertically across stacked storeys by hashing physical (pcx, cz).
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
    const rand = rng(hash(physCx(cx), cz, salt, seed));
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

  // Aligned structural columns carried vertically across stacked storeys of a building: returns
  // 0-3 square 0.65 m columns in module-local metres that align across storeys (keeping off the
  // spine lane and outer seam margins). Only placed on plain/atrium-adjacent bays, never inside
  // another vertical feature's footprint.
  function structuralColumns(pcx, pcz, seed) {
    const cluster = clusterOf(pcx, pcz, seed);
    const h = hash(pcx, pcz, 0x5c01, seed);
    if (h % 5 !== 0) return [];
    const macro = macroOf(pcx, pcz, seed, cluster);
    const bay = bayOf(cluster, seed);
    const lx = bayLines(bay, pcx).filter((v) => v >= 3 && v <= CS - 3);
    const lz = bayLines(bay, pcz).filter((v) => v >= 3 && v <= CS - 3);
    if (!lx.length || !lz.length) return [];
    const { lane, width, alongX } = macro.spine;
    const cols = [], w = 0.64;
    for (let j = 0; j < lz.length && cols.length < 2; j++) {
      for (let i = 0; i < lx.length && cols.length < 2; i++) {
        if (((i + j + (h >>> 4)) & 1) !== 0) continue;
        const x = lx[i], z = lz[j];
        if (macro.role !== 'wing') {
          const v = alongX ? z : x;
          if (v >= lane - 0.8 && v <= lane + width + 0.8) continue;
        }
        cols.push({ x0: x - w / 2, z0: z - w / 2, x1: x + w / 2, z1: z + w / 2 });
      }
    }
    return cols;
  }

  /* ---------- Level 0 multi-storey architecture: real stacked floors & vertical routes ---------- */
  // Every finite vertical structure spans 2 to 5 real stacked storeys (l .. l + stories - 1) in
  // one physical module, with explicit per-storey geometry (cells, open floor/ceiling cutouts,
  // full-height walls & aligned structural piers, bounded parapets & overlook slots, lamps and
  // fittings), generated per instance: footprints, hole shapes, depths, stair widths, rails and
  // decks all vary. Rare endless shafts run through every storey of a column, up and down without
  // end. Every storey stays genuinely open to its surrounding open-floor maze: nothing is sealed
  // or teleported; rays, fluorescent light, sound and walking pass directly through the cut
  // 0.90 m floor slabs between stacked storeys.
  const CEIL0 = 2.6, WALL0 = 0.45, TALL_CEIL = STOREY_H + CEIL0;
  const MAX_STOREYS = 5;                 // a finite structure spans at most one mod-5 slot cycle
  const PAIR_ODDS = 460;                 // per mille of eligible mod-5 storey slots (~30% of deep modules)
  const ONE_WAY = new Set(['drop', 'chute']);

  function makeLevel() {
    return { cells: new Map(), walls: [], bounded: [], props: [], clear: [], ladder: null, view: null };
  }
  function makeStructure(W, D, stories) {
    const levels = [];
    for (let i = 0; i < stories; i++) levels.push(makeLevel());
    return { W, D, stories, levels, routes: [], variant: '' };
  }
  // A fitting that rises past the top of its storey (a handrail near the top of a flight, its
  // brackets, its end) goes on in the storey above: a ray is tested only against the fittings of
  // the storey it is in, so the part over STOREY_H moves up a level, split where its bottom
  // crosses that height.
  function carryProps(t) {
    for (let i = 0; i + 1 < t.stories; i++) {
      const up = t.levels[i + 1], keep = [];
      const lift = (b) => up.props.push({ ...b, y0: b.y0 - STOREY_H });
      for (const b of t.levels[i].props) {
        const alongU = b.gu !== 0, g = alongU ? b.gu : b.gv;
        const s0 = alongU ? b.u0 : b.v0, s1 = alongU ? b.u1 : b.v1;
        const yA = b.y0, yB = b.y0 + g * (s1 - s0);
        if (Math.min(yA, yB) >= STOREY_H - 1e-9) { lift(b); continue; }
        if (Math.max(yA, yB) <= STOREY_H + 1e-9) { keep.push(b); continue; }
        const sc = s0 + (STOREY_H - b.y0) / g;
        const lo = alongU ? { ...b, u1: sc } : { ...b, v1: sc };
        const hi = alongU ? { ...b, u0: sc, y0: STOREY_H } : { ...b, v0: sc, y0: STOREY_H };
        if (g > 0) { keep.push(lo); lift(hi); } else { keep.push(hi); lift(lo); }
      }
      t.levels[i].props = keep;
    }
    return t;
  }
  function fillCells(L, u0, v0, u1, v1, o = {}) {
    const fl = o.fl || [0, 0, 0];
    const ce = o.ce || (o.open & OPEN_UP ? [TALL_CEIL, 0, 0] : [fl[0] + CEIL0, fl[1], fl[2]]);
    for (let v = v0; v < v1; v++) for (let u = u0; u < u1; u++) {
      L.cells.set(u * 64 + v, {
        u, v, fl, ce, open: o.open || 0, role: o.role || 1, vari: o.vari || 0,
        lamp: o.lamp === undefined ? -1 : o.lamp, void: !!o.void,
      });
    }
  }
  const setLamp = (L, u, v, code) => { const c = L.cells.get(u * 64 + v); if (c && !(c.open & OPEN_UP)) c.lamp = code; };
  const addWall = (L, u0, v0, u1, v1) => L.walls.push({ u0, v0, u1, v1 });
  const addBounded = (L, u0, v0, u1, v1, y0, y1, cap = true) => L.bounded.push({ u0, v0, u1, v1, y0, y1, cap });
  const addBox = (L, u0, u1, v0, v1, y0, y1, m, gu = 0, gv = 0) => L.props.push({ u0, u1, v0, v1, y0, h: y1 - y0, gu, gv, m });

  // A square structural column, 0.60 m by default, from (u0, v0).
  function addColumn(L, u0, v0, w = 0.60) { addWall(L, u0, v0, u0 + w, v0 + w); }

  // Solid 1.00 m yellow half-wall parapet along u = at (axis 'u') or v = at (axis 'v').
  function addParapet(L, axis, at, s0, s1, y1 = 1.00, t = 0.34) {
    const h = t / 2;
    if (axis === 'u') addBounded(L, at - h, s0, at + h, s1, 0, y1, true);
    else addBounded(L, s0, at - h, s1, at + h, 0, y1, true);
  }

  // FF3-style floor-level horizontal overlook slot: 0.45 m yellow wall with a 0.14 m sill below
  // and full wall above 1.08 m, leaving an open 0.94 m floor-level viewing slot between storeys.
  function addOverlookSlot(L, axis, at, s0, s1) {
    const h = WALL0 / 2;
    if (axis === 'u') {
      addBounded(L, at - h, s0, at + h, s1, 0, 0.14, true);
      addBounded(L, at - h, s0, at + h, s1, 1.08, CEIL0, true);
    } else {
      addBounded(L, s0, at - h, s1, at + h, 0, 0.14, true);
      addBounded(L, s0, at - h, s1, at + h, 1.08, CEIL0, true);
    }
  }

  // Simple architectural steel guardrail (top rail 1.02 m, mid rail 0.54 m, kick bar 0.14 m, posts).
  function addGuardrail(L, axis, at, s0, s1, y0 = 0, slope = 0) {
    const r = 0.024, len = s1 - s0;
    const bar = (yb, yt) => {
      if (axis === 'u') addBox(L, at - r, at + r, s0, s1, y0 + yb, y0 + yt, 1, 0, slope);
      else addBox(L, s0, s1, at - r, at + r, y0 + yb, y0 + yt, 1, slope, 0);
    };
    bar(0.98, 1.03);
    bar(0.51, 0.55);
    bar(0.12, 0.15);
    const n = Math.max(2, Math.round(len / 1.25) + 1);
    for (let i = 0; i < n; i++) {
      const s = s0 + 0.08 + (len - 0.16) * (i / (n - 1));
      const py = y0 + slope * (s - s0);
      if (axis === 'u') addBox(L, at - r, at + r, s - r, s + r, py, py + 1.03, 1);
      else addBox(L, s - r, s + r, at - r, at + r, py, py + 1.03, 1);
    }
  }

  // A wooden handrail on wall brackets along a stair flight (axis 'u' runs along u on wall v = face;
  // axis 'v' runs along v on wall u = face). Floor is y0 at s0, rising g per metre along s.
  function addHandrail(L, axis, face, side, s0, s1, y0, g) {
    const c0 = side > 0 ? face + 0.06 : face - 0.11, c1 = c0 + 0.05;
    const y1 = y0 + g * (s1 - s0);
    const b0 = side > 0 ? face : c1, b1 = side > 0 ? c0 : face;
    if (axis === 'u') {
      addBox(L, s0, s1, c0, c1, y0 + 0.86, y0 + 0.91, 2, g, 0);
      addBox(L, s0 - 0.25, s0, c0, c1, y0 + 0.86, y0 + 0.91, 2);
      addBox(L, s1, s1 + 0.25, c0, c1, y1 + 0.86, y1 + 0.91, 2);
      for (let u = s0 + 0.45; u < s1 - 0.2; u += 1.4) {
        const y = y0 + g * (u - s0);
        addBox(L, u - 0.02, u + 0.02, b0, b1, y + 0.80, y + 0.86, 2);
      }
    } else {
      addBox(L, c0, c1, s0, s1, y0 + 0.86, y0 + 0.91, 2, 0, g);
      addBox(L, c0, c1, s0 - 0.25, s0, y0 + 0.86, y0 + 0.91, 2);
      addBox(L, c0, c1, s1, s1 + 0.25, y1 + 0.86, y1 + 0.91, 2);
      for (let v = s0 + 0.45; v < s1 - 0.2; v += 1.4) {
        const y = y0 + g * (v - s0);
        addBox(L, b0, b1, v - 0.02, v + 0.02, y + 0.80, y + 0.86, 2);
      }
    }
  }

  // Fixed steel ladder on wall u = U centred on v = V: lower rails + rungs on L0 (0..STOREY_H),
  // upper grab loops (0..1.07 m) bending onto the upper floor on L1.
  function addFixedLadder(L0, L1, U, V) {
    const RU0 = U - 0.21, RU1 = U - 0.15;
    for (const s of [-1, 1]) {
      const v0 = s < 0 ? V - 0.2525 : V + 0.2175, v1 = v0 + 0.035;
      addBox(L0, RU0, RU1, v0, v1, 0, STOREY_H, 1);
      for (const y of [0.9, 2.2, 3.15]) addBox(L0, RU1, U, v0, v1, y, y + 0.04, 1);
      addBox(L1, RU0, RU1, v0, v1, 0, 1.07, 1);
      addBox(L1, RU0, U + 0.12, v0, v1, 1.03, 1.07, 1);
      addBox(L1, U + 0.08, U + 0.12, v0, v1, 0, 1.03, 1);
    }
    const n = Math.round(STOREY_H / 0.29);
    for (let k = 1; k <= n; k++) {
      const y = k * STOREY_H / n;
      addBox(L0, U - 0.195, U - 0.165, V - 0.2175, V + 0.2175, y - 0.03, y, 1);
    }
  }

  /* ---------- procedural building blocks ---------- */
  const pick = (rand, list) => list[Math.floor(rand() * list.length)];
  const randIn = (rand, a, b, q = 0.05) => Math.round((a + (b - a) * rand()) / q) * q;
  const randInt = (rand, a, b) => a + Math.floor(rand() * (b - a + 1));
  // [u0, v0, u1, v1] of the span s0..s1 along `axis` ('u' or 'v') by c0..c1 across it.
  const span = (axis, s0, s1, c0, c1) => axis === 'u'
    ? [Math.min(s0, s1), Math.min(c0, c1), Math.max(s0, s1), Math.max(c0, c1)]
    : [Math.min(c0, c1), Math.min(s0, s1), Math.max(c0, c1), Math.max(s0, s1)];
  const fillSpan = (L, axis, s0, s1, c0, c1, o) => { const r = span(axis, s0, s1, c0, c1); fillCells(L, r[0], r[1], r[2], r[3], o); };
  const wallSpan = (L, axis, s0, s1, c0, c1) => { const r = span(axis, s0, s1, c0, c1); addWall(L, r[0], r[1], r[2], r[3]); };
  const cellAt = (L, u, v) => L.cells.get(u * 64 + v);
  // A level floor cell that is neither cut nor sloped: where a rim guard may stand.
  const plainAt = (L, u, v) => { const c = cellAt(L, u, v); return !!c && !(c.open & OPEN_DN) && !c.vari && !c.fl[1] && !c.fl[2]; };

  // Troffer codes: 1 lit, 3 dim, 2 dead. A storey's light: 0 bright, 1 renovation mix, 2 dim,
  // 3 blackout wing, so stacked floors run lit, dark and lit again.
  const pickMood = (rand) => { const r = rand(); return r < 0.42 ? 0 : r < 0.7 ? 1 : r < 0.88 ? 2 : 3; };
  const moodLamp = (rand, mood) => {
    const r = rand();
    return mood === 0 ? (r < 0.9 ? 1 : 3) : mood === 1 ? (r < 0.5 ? 1 : r < 0.75 ? 3 : 2)
      : mood === 2 ? (r < 0.6 ? 3 : 2) : (r < 0.92 ? 2 : 3);
  };
  // A troffer lattice over a level's cells (2 or 3 m pitch, its own phase); open cuts take none.
  function lampGrid(L, rand, mood, u0, v0, u1, v1) {
    const p = rand() < 0.65 ? 2 : 3, pu = Math.floor(rand() * p), pv = Math.floor(rand() * p);
    for (let v = v0 + pv; v < v1; v += p) for (let u = u0 + pu; u < u1; u += p) setLamp(L, u, v, moodLamp(rand, mood));
  }

  // One rim guard run from a to b along the edge line `at` (constant `axis`), standing on the
  // floor side o (-1: below `at`, 1: above): a guardrail, a 1 m parapet, a floor-level overlook
  // slot (runs of 3 m or more) or, for '', nothing (an unrailed carpet edge).
  function guardRun(L, kind, axis, at, o, a, b) {
    if (!kind) return;
    if (kind === 'slot' && b - a >= 3) addOverlookSlot(L, axis, at + o * WALL0 / 2, a, b);
    else if (kind === 'parapet') addParapet(L, axis, at + o * 0.2, a, b);
    else addGuardrail(L, axis, at + o * 0.06, a + 0.04, b - 0.04);
  }
  // Guards round the rim of the open rectangle x0..x1 by z0..z1 on level L: on side i (N, S, W,
  // E) every run where the cut inside is open down and the floor outside is plain takes kindOf(i).
  // A deck reaching the rim breaks its run, so a bridge or ledge is always stepped onto freely.
  function rimGuards(L, x0, z0, x1, z1, kindOf) {
    [['v', z0, -1], ['v', z1, 1], ['u', x0, -1], ['u', x1, 1]].forEach(([axis, at, o], i) => {
      const kind = kindOf(i);
      if (!kind) return;
      const lo = axis === 'v' ? x0 : z0, hi = axis === 'v' ? x1 : z1;
      const inC = o < 0 ? at : at - 1, outC = o < 0 ? at - 1 : at;
      let a = -1;
      for (let s = lo; s <= hi; s++) {
        let ok = false;
        if (s < hi) {
          const ci = axis === 'v' ? cellAt(L, s, inC) : cellAt(L, inC, s);
          ok = !!ci && !!(ci.open & OPEN_DN) && (axis === 'v' ? plainAt(L, s, outC) : plainAt(L, outC, s));
        }
        if (ok && a < 0) a = s;
        if (!ok && a >= 0) { guardRun(L, kind, axis, at, o, a, s); a = -1; }
      }
    });
  }

  // What stands along one long edge of a flight (level k) or its stairwell (level k + 1): a
  // full-height wall ('wall'), a handrail on the room's own wall ('hand'), a guardrail ('rail'),
  // a 1 m parapet ('parapet') or nothing (''). `at` is the edge line, `side` the sign towards the
  // flight (on level k) or the floor (on level k + 1); y0 the floor at s0, rising g per metre.
  function flightEdge(L, kind, axis, at, side, s0, s1, y0, g, ext) {
    const cross = axis === 'u' ? 'v' : 'u';
    if (kind === 'wall') wallSpan(L, axis, s0 - ext, s1 + ext, at - WALL0 / 2, at + WALL0 / 2);
    if ((kind === 'wall' || kind === 'hand') && g) addHandrail(L, axis, at + side * WALL0 / 2, side, s0, s1, y0, g);
    else if (kind === 'rail') addGuardrail(L, cross, at + side * 0.06, s0 + 0.1, s1 - 0.1, y0 + 0.1 * g, g);
    else if (kind === 'parapet') addParapet(L, cross, at + side * 0.2, s0, s1);
  }
  // A straight flight of 20 risers along `axis` from its foot sA (floor 0 of level k) to its head
  // sB (level k + 1's floor), 2-3 m wide over cross cells c0..c1, 6 m (grade 0.58) or 7 m (0.50)
  // long. Level k gets the treads, cut open above; level k + 1 the stairwell through its slab.
  // The wall closing the space under the head landing stands wholly under it, flush with the
  // slab edge the flight arrives at. lo = [c0 edge, c1 edge] on level k; hi = [c0 edge, c1 edge,
  // foot end] round the stairwell on level k + 1. Records an up and a down walking route.
  function flight(t, k, axis, sA, sB, c0, c1, lo, hi) {
    const Llo = t.levels[k], Lhi = t.levels[k + 1], dir = Math.sign(sB - sA), g = STOREY_H / (sB - sA);
    fillSpan(Llo, axis, sA, sB, c0, c1, {
      fl: axis === 'u' ? [-sA * g, g, 0] : [-sA * g, 0, g], open: OPEN_UP | OPEN_PLENUM, role: 4, vari: STAIR,
    });
    fillSpan(Lhi, axis, sA, sB, c0, c1, { open: OPEN_DN | OPEN_PLENUM, role: 4, void: true });
    wallSpan(Llo, axis, sB, sB + dir * WALL0, c0 - WALL0 / 2, c1 + WALL0 / 2);
    const s0 = Math.min(sA, sB), s1 = Math.max(sA, sB), y0 = (s0 - sA) * g;
    flightEdge(Llo, lo[0], axis, c0, 1, s0, s1, y0, g, 0);
    flightEdge(Llo, lo[1], axis, c1, -1, s0, s1, y0, g, 0);
    flightEdge(Lhi, hi[0], axis, c0, -1, s0, s1, 0, 0, WALL0 / 2);
    flightEdge(Lhi, hi[1], axis, c1, 1, s0, s1, 0, 0, WALL0 / 2);
    if (hi[2] === 'wall') wallSpan(Lhi, axis, sA - WALL0 / 2, sA + WALL0 / 2, c0 - WALL0 / 2, c1 + WALL0 / 2);
    else if (hi[2]) guardRun(Lhi, hi[2], axis, sA, -dir, c0, c1);
    const cm = (c0 + c1) / 2, pt = (s, lv) => (axis === 'u' ? [s, cm, lv] : [cm, s, lv]);
    const up = [pt(sA - dir * 0.8, k), pt(sB + dir * 0.9, k + 1)];
    t.routes.push(['up' + k, up], ['down' + k, [up[1], up[0]]]);
  }

  // 1. FF2-family multi-storey chasms (kind 'atrium'): an n-storey void (2-4) between flight
  // bands, framed by heavy square piers carried through every storey, ringed by galleries whose
  // rims vary storey by storey (guardrails, parapets, floor-level slots, bare carpet edges).
  //   stacked    the FF2 yellow atrium: 5-8 x 5-9 m void, recessed galleries, often a low approach
  //   skywalk    a wide 8-9 x 9-10 m chasm crossed on upper storeys by 1 m unrailed carpet bridges
  //   cantilever upper storeys push unrailed carpet ledges out over the stacked void
  // deck[k]: void cells that are solid floor on level k (k >= 1). The slab between levels k and
  // k + 1 is cut wherever level k + 1 has no deck, so level k is open up iff level k + 1 has no
  // deck there and open down iff it has none itself: the cuts match cell for cell by design.
  function chasmTemplate(rand, n, variant) {
    const sky = variant === 'skywalk', cant = variant === 'cantilever';
    const bA = sky ? 2 : 2 + (rand() < 0.25 ? 1 : 0);
    const bB = n >= 3 ? (sky ? 2 : 2 + (rand() < 0.25 ? 1 : 0)) : 0;
    const need = bB ? 0 : 1;               // a 2-storey chasm keeps a gallery on its far side
    const vw = Math.min(sky ? 9 : randInt(rand, cant ? 6 : 5, 8), 12 - bA - bB - need);
    let free = 12 - bA - bB - vw - need;
    const gA = free > 0 && rand() < 0.5 ? 1 : 0;
    free -= gA;
    const gB = need + (free > 0 && rand() < 0.5 ? 1 : 0);
    const vd = sky ? randInt(rand, 9, 10) : cant ? randInt(rand, 7, 10) : randInt(rand, 5, 9);
    const gN = vd >= 10 ? 1 : randInt(rand, 1, 2);
    let gS = Math.max(1, 9 - gN - vd);
    if (gN + vd + gS < 12 && rand() < 0.35) gS++;
    const W = bA + gA + vw + gB + bB, D = gN + vd + gS, t = makeStructure(W, D, n);
    const vx0 = bA + gA, vx1 = vx0 + vw, vz0 = gN, vz1 = gN + vd, key = (u, v) => u * 64 + v;
    t.variant = variant;

    // Decks over the void on upper storeys, never touching the void's west/east edges (piers).
    const deck = [], views = [];
    for (let k = 0; k < n; k++) deck.push(new Set());
    let decks = 0, lastU = -9;
    const bridge = (k, u) => {
      for (let v = vz0; v < vz1; v++) deck[k].add(key(u, v));
      t.routes.push(['bridge' + k, [[u + 0.5, vz0 - 0.6, k], [u + 0.5, vz1 + 0.6, k]]]);
      views[k] = views[k] || [u + 0.5, vz0 - 0.5, 0, 1, -22];
      decks++;
    };
    const ledge = (k, north, u0, lw, ld) => {
      const v0 = north ? vz0 : vz1 - ld;
      for (let v = v0; v < v0 + ld; v++) for (let u = u0; u < u0 + lw; u++) deck[k].add(key(u, v));
      const root = north ? vz0 - 0.6 : vz1 + 0.6, tip = north ? vz0 + ld - 0.5 : vz1 - ld + 0.5;
      t.routes.push(['ledge' + k, [[u0 + lw / 2, root, k], [u0 + lw / 2, tip, k]]]);
      views[k] = views[k] || [u0 + lw / 2, tip - (north ? 0.4 : -0.4), 0, north ? 1 : -1, -30];
      decks++;
    };
    for (let k = 1; k < n; k++) {
      if (sky && (rand() < 0.8 || (k === n - 1 && !decks))) {
        let u = vx0 + 1 + Math.floor(rand() * (vw - 2));
        if (Math.abs(u - lastU) < 2) u = vx0 + 1 + (u - vx0 - 1 + Math.floor((vw - 2) / 2)) % (vw - 2);
        bridge(k, u);
        lastU = u;
        if (vw >= 8 && rand() < 0.25) bridge(k, u - vx0 >= vw / 2 ? u - 3 : u + 3);
      } else if (cant && (rand() < 0.75 || (k === n - 1 && !decks))) {
        const north = rand() < 0.5, lw = randInt(rand, 2, Math.min(4, vw - 2)), ld = randInt(rand, 2, Math.min(3, vd - 4));
        ledge(k, north, vx0 + 1 + Math.floor(rand() * (vw - 1 - lw)), lw, ld);
        if (vd - 2 * ld >= 4 && rand() < 0.35) {
          const lw2 = randInt(rand, 2, Math.min(3, vw - 2));
          ledge(k, !north, vx0 + 1 + Math.floor(rand() * (vw - 1 - lw2)), lw2, randInt(rand, 1, ld));
        }
      }
    }

    for (let k = 0; k < n; k++) {
      const L = t.levels[k];
      fillCells(L, 0, 0, W, D, { role: 5 });
      for (let v = vz0; v < vz1; v++) for (let u = vx0; u < vx1; u++) {
        const up = k + 1 < n && !deck[k + 1].has(key(u, v)), dn = k > 0 && !deck[k].has(key(u, v));
        const open = (up ? OPEN_UP : 0) | (dn ? OPEN_DN : 0);
        fillCells(L, u, v, u + 1, v + 1, { open: open ? open | OPEN_PLENUM : 0, role: 5, void: dn });
      }
    }
    // A low approach: the ground gallery in front of the void under a 2.15-2.30 m ceiling.
    if (rand() < (variant === 'stacked' ? 0.6 : 0.35)) fillCells(t.levels[0], vx0, 0, vx1, vz0, { ce: [randIn(rand, 2.15, 2.3), 0, 0], role: 5 });

    // Flights alternate between the west band (even k) and the east band (odd k).
    for (let k = 0; k + 1 < n; k++) {
      const west = k % 2 === 0, run = D >= 10 && rand() < 0.4 ? 7 : 6, rise = rand() < 0.5 ? 1 : -1;
      const fa = 1 + Math.floor(rand() * (D - 1 - run)), sA = rise > 0 ? fa : D - fa, sB = sA + rise * run;
      const gap = west ? gA : gB, inner = gap ? pick(rand, ['rail', 'rail', 'wall']) : 'rail';
      const c0 = west ? 0 : W - bB, c1 = west ? bA : W;
      flight(t, k, 'v', sA, sB, c0, c1, west ? ['wall', inner] : [inner, 'wall'],
        west ? ['wall', gap ? 'rail' : '', 'rail'] : [gap ? 'rail' : '', 'wall', 'rail']);
    }

    const pw = randIn(rand, 0.65, 0.95);
    const rimKinds = sky || cant ? [['rail', 2], ['parapet', 2], ['', 6]] : [['rail', 7], ['parapet', 5], ['slot', 3], ['', 5]];
    let rimViewSide = -1;
    const rimKind = (i) => {
      let r = rand() * rimKinds.reduce((a, w) => a + w[1], 0);
      for (const [kind, w] of rimKinds) if ((r -= w) < 0) return kind === 'slot' && (i > 1 || i === rimViewSide) ? 'rail' : kind;
      return '';
    };
    for (let k = 0; k < n; k++) {
      const L = t.levels[k];
      for (const [pu, pv] of [[vx0 + 0.04, vz0 + 0.04], [vx1 - 0.04 - pw, vz0 + 0.04], [vx0 + 0.04, vz1 - 0.04 - pw], [vx1 - 0.04 - pw, vz1 - 0.04 - pw]]) {
        addColumn(L, pu, pv, pw);
      }
      if (k > 0) { rimViewSide = views[k] ? -1 : (k === n - 1 ? 1 : 0); rimGuards(L, vx0, vz0, vx1, vz1, rimKind); }
      lampGrid(L, rand, pickMood(rand), 0, 0, W, D);
      L.clear.push([0, 0, W, D]);
      const mid = vx0 + vw / 2;
      L.view = k === 0 ? [mid, Math.max(0.6, vz0 - 0.6), 0, 1, 18]
        : views[k] || (k === n - 1 ? [mid, vz1 + 0.6, 0, -1, -34] : [mid, vz0 - 0.6, 0, 1, -26]);
    }
    return t;
  }

  // 1b. Towering hall (kind 'atrium', variant 'tallhall'): a 2-storey chamber whose north, east
  // and south walls rise sheer for 6.1 m with no balcony. The east wall is pierced a storey up,
  // 3.5 m over the lower carpet, by a fluorescent-lit doorway into a real alcove (its back open
  // onto the upper floor), a floor-level viewing slot, or both; no stair touches that wall. A
  // flight climbs the west wall to a landing that leaves north onto the upper floor; the lower
  // hall is entered through a doorway in the south wall under a thick slab fascia.
  function tallHallTemplate(rand) {
    const T = WALL0, bw = 2 + (rand() < 0.3 ? 1 : 0), ad = 2 + (rand() < 0.4 ? 1 : 0);
    const hw = randInt(rand, 8 - bw, Math.min(10, 12 - ad) - bw), hd = randInt(rand, 8, 10);
    const W = bw + hw + ad, D = hd + 2, E = bw + hw, t = makeStructure(W, D, 2);
    const L0 = t.levels[0], L1 = t.levels[1], run = hd >= 10 && rand() < 0.5 ? 7 : 6, sB = hd - run;
    t.variant = 'tallhall';
    fillCells(L0, 0, 0, W, D, { role: 5 });
    fillCells(L1, 0, 0, W, D, { role: 5 });
    fillCells(L0, 0, 1, E, 1 + hd, { open: OPEN_UP | OPEN_PLENUM, role: 5 });
    fillCells(L0, 0, 1, bw, sB, { role: 5 });
    fillCells(L1, bw, 1, E, 1 + hd, { open: OPEN_DN | OPEN_PLENUM, role: 5, void: true });
    fillCells(L1, 0, hd, bw, 1 + hd, { open: OPEN_DN | OPEN_PLENUM, role: 5, void: true });
    flight(t, 0, 'v', hd, sB, 0, bw, ['hand', 'rail'], ['', '', '']);

    // The east wall's openings a storey up: a doorway, a slot, or both (one each end).
    const mode = rand(), dw = randIn(rand, 1.2, 2.2, 0.25), sl = randIn(rand, 2.5, 3.75, 0.25);
    const both = mode >= 0.8 && hd >= 9, door = mode < 0.5 || both, slot = !door || both;
    let o0 = 0, o1 = 0, q0 = 0, q1 = 0;
    if (door) { o0 = 2 + Math.round(rand() * (hd - 2 - dw - (both ? sl + 1 : 0)) * 4) / 4; o1 = o0 + dw; }
    if (slot) { q0 = both ? o1 + 1 + Math.round(rand() * (hd - sl - o1 - 1) * 4) / 4 : 2 + Math.round(rand() * (hd - 2 - sl) * 4) / 4; q1 = q0 + sl; }
    for (const L of [L0, L1]) {
      addWall(L, -T / 2, 1, T / 2, 1 + hd);
      addWall(L, L === L1 ? bw : -T / 2, 1 - T, E + T, 1);
    }
    addWall(L1, -T / 2, 1 + hd, E + T, 1 + hd + T);
    const e0 = bw + 1 + Math.floor(rand() * (hw - 4)), ew = 2 + (hw >= 7 && rand() < 0.4 ? 1 : 0);
    addWall(L0, -T / 2, 1 + hd, e0, 1 + hd + T);
    addWall(L0, e0 + ew, 1 + hd, E + T, 1 + hd + T);
    addWall(L0, E, 1, E + T, 1 + hd);
    const cuts = [];
    if (door) cuts.push([o0, o1, 'door']);
    if (slot) cuts.push([q0, q1, 'slot']);
    cuts.sort((a, b) => a[0] - b[0]);
    let at = 1;
    for (const [a, b, what] of cuts) {
      addWall(L1, E, at, E + T, a);
      if (what === 'slot') addOverlookSlot(L1, 'u', E + T / 2, a, b);
      at = b;
    }
    addWall(L1, E, at, E + T, 1 + hd);
    if (door) {
      // The alcove behind the doorway: side walls framing a small lit room, its back open.
      addWall(L1, E + T, o0 - 0.5 - T, W - 0.45, o0 - 0.5);
      addWall(L1, E + T, o1 + 0.5, W - 0.45, o1 + 0.5 + T);
      for (let v = Math.floor(o0); v < Math.ceil(o1); v++) setLamp(L1, W - 1, v, 1);
    }
    if (slot) setLamp(L1, E + 1, Math.floor((q0 + q1) / 2), 1);
    const pw = randIn(rand, 0.65, 0.9);
    for (const L of [L0, L1]) {
      addColumn(L, E - 0.04 - pw, 1.04, pw);
      addColumn(L, E - 0.04 - pw, 1 + hd - 0.04 - pw, pw);
    }
    const hall = rand() < 0.55 ? 2 + (rand() < 0.5 ? 1 : 0) : 1;
    lampGrid(L1, rand, hall, bw, 1, E, 1 + hd);
    lampGrid(L0, rand, pickMood(rand), 0, 0, W, D);
    lampGrid(L1, rand, pickMood(rand), 0, 0, bw, sB);
    L0.clear.push([0, 0, W, D]);
    L1.clear.push([0, 0, W, D]);
    const look = door ? (o0 + o1) / 2 : (q0 + q1) / 2;
    L0.view = [bw + 0.9, look, 1, 0, 16];
    L1.view = [bw * 0.5, Math.max(1.4, sB - 0.5), 1, 1, -28];
    return t;
  }

  // 1c. Room 14D pit-grid (kind 'pitgrid'): a 2 x 2 to 3 x 4 grid of square or oblong pits (1-2 m)
  // cut through the floor, 1 m unrailed carpet beams between every pit, into a real lower open
  // floor with square piers under the beam crossings; a walled perimeter flight always leads
  // back up. A 3-storey grid cuts a second slab: either the same grid again (beams on the middle
  // storey too) or one merged opening whose piers rise through it under the top beams; a second
  // flight climbs the middle storey.
  function pitGridTemplate(rand, n) {
    const [gx, gz] = pick(rand, [[2, 2], [2, 3], [3, 2], [3, 3], [3, 4]]);
    let [pw, pd] = pick(rand, [[1, 1], [2, 1], [1, 2], [2, 2]]);
    if (gz * pd + gz - 1 > (n === 3 ? 8 : 9)) pd = 1;
    const PX = gx * pw + gx - 1, PZ = gz * pd + gz - 1, W0 = PX + 2, D1 = Math.max(PZ + 2, 9);
    const sb = Math.min(2 + (rand() < 0.3 ? 1 : 0), 12 - W0, n === 3 ? 12 - D1 : 3);
    const W = Math.max(W0 + sb, n === 3 ? 9 : 0), D = D1 + (n === 3 ? sb : 0);
    const oz = 1 + Math.floor((D1 - 2 - PZ) / 2), merged = n === 3 && rand() < 0.5, t = makeStructure(W, D, n);
    t.variant = `${gx}x${gz}-${pw}x${pd}` + (merged ? '-merged' : '');
    const pit = new Set(), key = (u, v) => u * 64 + v;
    for (let i = 0; i < gx; i++) for (let j = 0; j < gz; j++) {
      for (let u = 1 + i * (pw + 1); u < 1 + i * (pw + 1) + pw; u++) for (let v = oz + j * (pd + 1); v < oz + j * (pd + 1) + pd; v++) pit.add(key(u, v));
    }
    // cut(k): the slab between levels k and k + 1 is open at (u, v).
    const field = (u, v) => u >= 1 && u < 1 + PX && v >= oz && v < oz + PZ;
    const cut = (k, u, v) => (k === n - 2 ? pit.has(key(u, v)) : merged ? field(u, v) : pit.has(key(u, v)));
    for (let k = 0; k < n; k++) {
      const L = t.levels[k];
      fillCells(L, 0, 0, W, D, { role: 5 });
      for (let v = oz; v < oz + PZ; v++) for (let u = 1; u < 1 + PX; u++) {
        const up = k + 1 < n && cut(k, u, v), dn = k > 0 && cut(k - 1, u, v);
        if (up || dn) fillCells(L, u, v, u + 1, v + 1, { open: (up ? OPEN_UP : 0) | (dn ? OPEN_DN : 0) | OPEN_PLENUM, role: 5, void: dn });
      }
    }
    const pq = randIn(rand, 0.5, 0.7);
    for (let i = 1; i < gx; i++) for (let j = 1; j < gz; j++) {
      const bu = 1 + i * (pw + 1) - 1, bv = oz + j * (pd + 1) - 1;
      for (let k = 0; k < (merged ? 2 : 1); k++) addColumn(t.levels[k], bu + 0.5 - pq / 2, bv + 0.5 - pq / 2, pq);
    }
    const rise = rand() < 0.5 ? 1 : -1, fa = 1 + Math.floor(rand() * (D1 - 7)), sA = rise > 0 ? fa : D1 - fa;
    flight(t, 0, 'v', sA, sA + rise * 6, W0, W0 + sb, [rand() < 0.5 ? 'wall' : 'rail', 'wall'], ['rail', 'wall', 'rail']);
    if (n === 3) {
      const r2 = rand() < 0.5 ? 1 : -1, fb = 1 + Math.floor(rand() * (W - 7)), sA2 = r2 > 0 ? fb : W - fb;
      flight(t, 1, 'u', sA2, sA2 + r2 * 6, D1, D1 + sb, ['rail', 'wall'], ['rail', 'wall', 'rail']);
    }
    for (let k = 0; k < n; k++) {
      const L = t.levels[k];
      lampGrid(L, rand, k === 0 && rand() < 0.6 ? 2 + (rand() < 0.4 ? 1 : 0) : pickMood(rand), 0, 0, W, D);
      L.clear.push([0, 0, W, D]);
      const ub = 1 + pw + 0.5;
      L.view = k === 0 ? [1 + PX / 2, oz + PZ + 0.5, 0, -1, 20] : [ub, oz - 0.5, 0, 1, k === n - 1 ? -22 : -26];
    }
    t.routes.push(['beam', [[1 + pw + 0.5, oz - 0.6, n - 1], [1 + pw + 0.5, oz + PZ + 0.6, n - 1]]]);
    return t;
  }

  // 2. Open 2-storey mezzanine / overhanging balcony hall: a tall west hall (3-5 m) beside a real
  // lower room under a walkable upper deck (5-7 m deep), joined by an open flight along the south
  // edge. The deck rim takes a guardrail, a parapet or nothing; its north edge often a slot.
  function mezzanineTemplate(rand) {
    const W = 9 + (rand() < 0.4 ? 1 : 0), dm = randInt(rand, 5, 7), D = dm + 2, hw = randInt(rand, 3, 5);
    const t = makeStructure(W, D, 2), L0 = t.levels[0], L1 = t.levels[1], fa = W - 8, head = fa + 6;
    fillCells(L0, 0, 0, W, D, { role: 5 });
    fillCells(L0, 0, 0, hw, dm, { open: OPEN_UP | OPEN_PLENUM, role: 5 });
    fillCells(L1, hw, 0, W, D, { role: 5 });
    fillCells(L1, 0, 0, hw, dm, { open: OPEN_DN | OPEN_PLENUM, role: 5, void: true });
    flight(t, 0, 'u', fa, head, dm, D, ['rail', 'wall'], ['', 'wall', 'rail']);
    // The stairwell's deck side on the upper storey: a guard only where the deck is.
    guardRun(L1, rand() < 0.5 ? 'parapet' : 'rail', 'v', dm, -1, Math.max(fa, hw), head);
    const pw = randIn(rand, 0.55, 0.7);
    for (const L of [L0, L1]) {
      addColumn(L, hw - 0.04 - pw, 0.36, pw);
      addColumn(L, hw - 0.04 - pw, dm - 0.36 - pw, pw);
    }
    const rim = pick(rand, ['rail', 'rail', 'parapet', '']);
    if (rim === 'rail') addGuardrail(L1, 'u', hw + 0.04, 0.36 + pw + 0.05, dm - 0.36 - pw - 0.05);
    else if (rim === 'parapet') addParapet(L1, 'u', hw + 0.2, 0.36 + pw, dm - 0.36 - pw);
    // Two times in three, a floor-level overlook slot in the north rim's wall, between two
    // full-height jambs, looks out onto the open floor next to the hall.
    const len = Math.min(randIn(rand, 2.0, 3.2), W - hw - 1.6);
    if (rand() < 0.65 && len >= 1.5) {
      addWall(L1, hw - 0.04, 0, hw + 0.55, WALL0);
      addWall(L1, hw + 0.55 + len, 0, hw + 1.0 + len, WALL0);
      addOverlookSlot(L1, 'v', WALL0 / 2, hw + 0.55, hw + 0.55 + len);
    }
    lampGrid(L0, rand, pickMood(rand), 0, 0, W, D);
    lampGrid(L1, rand, pickMood(rand), 0, 0, W, D);
    L0.clear.push([0, 0, W, D]);
    L1.clear.push([0, 0, W, D]);
    L0.view = [1.2, dm / 2, 1, 0.15, 16];
    L1.view = [hw + 1.1, dm / 2, -1, 0, -24];
    return t;
  }

  // 3. FF3-style return to the same room, a storey up, through a floor-level slot:
  // A small 6 x 6 m double-height yellow room is entered by a 1.5 m opening at one corner and
  // crossed between two fixed offset partitions (2.2-2.5 m, capped, so they read from above): A
  // runs in from the entry wall, B from the far wall and ends on a square pier carried up to the
  // high ceiling. A doorway in the far corner leaves into a walled stair passage that climbs
  // back along the room's side; at its top the upper floor turns back, and the room's wall
  // there holds a floor-level slot looking down on the same partitions. The room's walls stand
  // flush outside its cut, the same on both storeys, so each wall reads as one wall 6.1 m high.
  // Template metres (u east, v south), lower storey:
  //   room u 1..7 x v 1..7; entry east wall v 1.0..2.5; A u aS..7.0 at v 2.5..2.95; B u 1.0..bE
  //   at v 4.75..5.2; pier at B's end; south doorway u 1.0..2.6; foot u 1..3 x v 7.45..9.0;
  //   flight u 3..9 (20 risers); landing (upper) u 9..11 x v 7..9; slot u 7.0..7.45 x v sl0..sl1
  //   in the upper storey. Partition ends, pier size, partition height and slot vary.
  function overlookTemplate(rand) {
    const W = 11, D = 10, g = STOREY_H / 6, PART = randIn(rand, 2.2, 2.5), t = makeStructure(W, D, 2);
    const L0 = t.levels[0], L1 = t.levels[1];
    const aS = randIn(rand, 2.5, 3.0), bE = randIn(rand, 4.4, 4.8), pw = randIn(rand, 0.55, 0.7);
    const sl0 = randIn(rand, 1.6, 2.4), sl1 = randIn(rand, 5.6, 6.2);
    const pier = (L) => addWall(L, bE, 4.975 - pw / 2, bE + pw, 4.975 + pw / 2);

    // Lower storey: the room under its high cut, the floor round it, the passage foot and flight
    fillCells(L0, 0, 0, W, 1, { role: 5 });
    fillCells(L0, 0, 1, 1, 10, { role: 5 });
    fillCells(L0, 1, 1, 7, 7, { open: OPEN_UP | OPEN_PLENUM, role: 5 });
    fillCells(L0, 7, 1, W, 7, { role: 5 });
    fillCells(L0, 1, 7, 3, 9, { role: 4 });
    fillCells(L0, 3, 7, 9, 9, { fl: [-3 * g, g, 0], open: OPEN_UP | OPEN_PLENUM, role: 4, vari: STAIR });
    fillCells(L0, 9, 7, W, 9, { role: 5 });
    fillCells(L0, 1, 9, W, D, { role: 5 });
    addWall(L0, 0.55, 0.55, 1.0, 9.45);
    addWall(L0, 0.55, 0.55, 7.45, 1.0);
    addWall(L0, 7.0, 2.5, 7.45, 7.45);
    addWall(L0, 2.6, 7.0, 9.45, 7.45);
    addWall(L0, 0.55, 9.0, 9.45, 9.45);
    // The wall closing the space under the landing stands wholly under it (u 9..9.45), flush
    // with the slab edge the flight arrives at.
    addWall(L0, 9.0, 7.0, 9.45, 9.45);
    L0.bounded.push({ u0: aS, v0: 2.5, u1: 7.0, v1: 2.95, y0: 0, y1: PART, cap: true });
    L0.bounded.push({ u0: 1.0, v0: 4.75, u1: bE, v1: 5.2, y0: 0, y1: PART, cap: true });
    pier(L0);
    addHandrail(L0, 'u', 9.0, -1, 3.25, 8.75, 0.25 * g, g);
    const m0 = pickMood(rand), m1 = pickMood(rand);
    for (const [u, v] of [[9, 2], [9, 5], [1, 8], [10, 8]]) setLamp(L0, u, v, moodLamp(rand, m0));
    L0.clear.push([0, 0, W, D]);
    L0.view = [9.0, 1.75, -1, 0, 4];

    // Upper storey: the room's cut and the flight's, walled the same as below; the east floor
    // the flight turns back onto, and the slot between two full-height jambs.
    fillCells(L1, 0, 0, W, 1, { role: 5 });
    fillCells(L1, 0, 1, 1, 10, { role: 5 });
    fillCells(L1, 1, 1, 7, 7, { open: OPEN_DN | OPEN_PLENUM, role: 5, void: true });
    fillCells(L1, 7, 1, W, 7, { role: 5 });
    fillCells(L1, 1, 7, 3, 9, { role: 5 });
    fillCells(L1, 3, 7, 9, 9, { open: OPEN_DN | OPEN_PLENUM, role: 4, void: true });
    fillCells(L1, 9, 7, W, 9, { role: 4 });
    fillCells(L1, 1, 9, W, D, { role: 5 });
    addWall(L1, 0.55, 0.55, 1.0, 7.45);
    addWall(L1, 0.55, 0.55, 7.45, 1.0);
    addWall(L1, 7.0, 0.55, 7.45, sl0);
    addOverlookSlot(L1, 'u', 7.225, sl0, sl1);
    addWall(L1, 7.0, sl1, 7.45, 7.45);
    addWall(L1, 0.55, 7.0, 9.0, 7.45);
    addWall(L1, 2.55, 7.0, 3.0, 9.45);
    addWall(L1, 2.55, 9.0, 9.0, 9.45);
    pier(L1);
    for (const [u, v] of [[2, 2], [5, 2], [3, 4], [2, 6], [5, 6], [5, 8], [9, 2], [9, 5], [10, 8], [1, 8]]) {
      setLamp(L1, u, v, moodLamp(rand, m1));
    }
    L1.clear.push([0, 0, W, D]);
    L1.view = [8.45, (sl0 + sl1) / 2, -1, 0, -36];
    return t;
  }

  // 4a. Open two-way straight staircase: 20 risers over 6 or 7 m, 2 or 3 m wide, walled both
  // sides or open on one side behind a guardrail, open at both ends.
  function straightStairTemplate(rand) {
    const run = rand() < 0.6 ? 6 : 7, cw = rand() < 0.6 ? 2 : 3, W = run + 4, D = cw + 2, t = makeStructure(W, D, 2);
    const L0 = t.levels[0], L1 = t.levels[1], open = rand() < 0.35, side = rand() < 0.5;
    t.variant = 'straight';
    fillCells(L0, 0, 1, 2, 1 + cw, { role: 4 });
    fillCells(L1, 2 + run, 1, W, 1 + cw, { role: 4 });
    const lo = open ? (side ? ['wall', 'rail'] : ['rail', 'wall']) : ['wall', 'wall'];
    const hi = open ? (side ? ['wall', 'rail', 'wall'] : ['rail', 'wall', 'wall']) : ['wall', 'wall', 'wall'];
    flight(t, 0, 'u', 2, 2 + run, 1, 1 + cw, lo, hi);
    setLamp(L0, 1, 1 + Math.floor(rand() * cw), moodLamp(rand, pickMood(rand)));
    lampGrid(L1, rand, pickMood(rand), 2, 1, W, 1 + cw);
    L0.clear.push([0, 0, W, D]);
    L1.clear.push([0, 0, W, D]);
    L0.view = [0.7, 1 + cw / 2, 1, 0, 10];
    L1.view = [W - 0.8, 1 + cw / 2, -1, 0, -16];
    return t;
  }

  // 4b. Open two-way dogleg staircase: two 3 m flights of 10 risers, 2 or 3 m wide, either side
  // of a 2-3 m turning landing.
  function doglegStairTemplate(rand) {
    const cw = rand() < 0.6 ? 2 : 3, ll = rand() < 0.6 ? 2 : 3, g = STOREY_H / 2 / 3;
    const c0 = 1, cm = 1 + cw, c1 = 1 + 2 * cw, E = 5 + ll, W = E + 1, D = c1 + 1, t = makeStructure(W, D, 2);
    const L0 = t.levels[0], L1 = t.levels[1], T = WALL0;
    t.variant = 'dogleg';
    fillCells(L0, 0, c0, 2, cm, { role: 4 });
    fillCells(L0, 2, c0, 5, cm, { fl: [-2 * g, g, 0], open: OPEN_UP | OPEN_PLENUM, role: 4, vari: STAIR });
    fillCells(L0, 5, c0, E, c1, { fl: [STOREY_H / 2, 0, 0], open: OPEN_UP | OPEN_PLENUM, role: 4 });
    fillCells(L0, 2, cm, 5, c1, { fl: [STOREY_H + 2 * g, -g, 0], open: OPEN_UP | OPEN_PLENUM, role: 4, vari: STAIR });
    // Outer stairwell enclosure and a central spine wall ending in a square post at u = 5. The
    // mid-landing east wall stops at 2.18 m for part of its length: a slot under the ceiling of
    // the open floor next door, 0.43-0.85 m above the 1.75 m landing.
    addWall(L0, 2 - T / 2, c0 - T / 2, E + T / 2, c0 + T / 2);
    addWall(L0, 2 - T, c1 - T / 2, E + T / 2, c1 + T / 2);
    addWall(L0, E - T / 2, c0 - T / 2, E + T / 2, c0 + 0.85);
    addWall(L0, E - T / 2, c1 - 0.85, E + T / 2, c1 + T / 2);
    L0.bounded.push({ u0: E - T / 2, v0: c0 + 0.85, u1: E + T / 2, v1: c1 - 0.85, y0: 0, y1: 2.18, cap: true });
    addWall(L0, 2 - T, cm - T / 2, 2, c1 + T / 2);
    addWall(L0, 2 - T, cm - T / 2, 5 + T, cm + T / 2);
    addHandrail(L0, 'u', cm - T / 2, -1, 2, 5, 0, g);
    addHandrail(L0, 'u', cm + T / 2, 1, 2, 5, STOREY_H, -g);
    setLamp(L0, 1, c0 + Math.floor(rand() * cw), moodLamp(rand, pickMood(rand)));
    L0.clear.push([0, 0, W, D]);
    L0.view = [0.7, (c0 + cm) / 2, 1, 0, 10];

    fillCells(L1, 2, c0, E, c1, { open: OPEN_DN | OPEN_PLENUM, role: 4, void: true });
    fillCells(L1, 0, cm, 2, c1, { role: 4 });
    addWall(L1, 2 - T / 2, c0 - T / 2, E + T / 2, c0 + T / 2);
    addWall(L1, 2 - T / 2, c1 - T / 2, E + T / 2, c1 + T / 2);
    addWall(L1, E - T / 2, c0 - T / 2, E + T / 2, c1 + T / 2);
    addWall(L1, 2 - T / 2, c0 - T / 2, 2 + T / 2, cm + T / 2);
    addParapet(L1, 'v', cm, 2.22, 5.20);
    lampGrid(L1, rand, pickMood(rand), 0, c0, W, c1);
    L1.clear.push([0, 0, W, D]);
    L1.view = [0.7, (cm + c1) / 2, 1, 0, -14];
    const a = (c0 + cm) / 2, b = (cm + c1) / 2, turn = 5 + ll / 2;
    t.routes.push(['up0', [[1, a, 0], [turn, a, 0], [turn, b, 0], [1, b, 1]]], ['down0', [[1, b, 1], [turn, b, 0], [turn, a, 0], [1, a, 0]]]);
    return t;
  }

  // 5. Two-storey open ramp hall: two 7-8 m runs (grade 0.25-0.22), 2-3 m wide, either side of a
  // 2 m turning landing.
  function rampHallTemplate(rand) {
    const rl = rand() < 0.6 ? 7 : 8, rw = rand() < 0.6 ? 2 : 3, g = STOREY_H / 2 / rl;
    const c0 = 1, cm = 1 + rw, c1 = 1 + 2 * rw, W = rl + 4, D = c1 + 1, t = makeStructure(W, D, 2);
    const L0 = t.levels[0], L1 = t.levels[1], T = WALL0;
    fillCells(L0, 0, c0, 2, cm, { role: 4 });
    fillCells(L0, 2, c0, 2 + rl, cm, { fl: [-2 * g, g, 0], open: OPEN_UP | OPEN_PLENUM, role: 4 });
    fillCells(L0, 2 + rl, c0, W, c1, { fl: [STOREY_H / 2, 0, 0], open: OPEN_UP | OPEN_PLENUM, role: 4 });
    fillCells(L0, 2, cm, 2 + rl, c1, { fl: [STOREY_H + 2 * g, -g, 0], open: OPEN_UP | OPEN_PLENUM, role: 4 });
    addWall(L0, 2 - T / 2, c0 - T / 2, W - T / 2, c0 + T / 2);
    addWall(L0, 2 - T, c1 - T / 2, W - T / 2, c1 + T / 2);
    addWall(L0, W - T, c0 - T / 2, W, c1 + T / 2);
    addWall(L0, 2 - T, cm - T / 2, 2 + rl + T / 2, cm + T / 2);
    addWall(L0, 2 - T, cm - T / 2, 2, c1 + T / 2);
    setLamp(L0, 1, c0 + Math.floor(rand() * rw), moodLamp(rand, pickMood(rand)));
    L0.clear.push([0, 0, W, D]);
    L0.view = [0.8, (c0 + cm) / 2, 1, 0, 6];

    fillCells(L1, 2, c0, W, c1, { open: OPEN_DN | OPEN_PLENUM, role: 4, void: true });
    fillCells(L1, 0, cm, 2, c1, { role: 4 });
    addWall(L1, 2 - T / 2, c0 - T / 2, W - T / 2, c0 + T / 2);
    addWall(L1, 2 - T / 2, c1 - T / 2, W - T / 2, c1 + T / 2);
    addWall(L1, W - T, c0 - T / 2, W, c1 + T / 2);
    addWall(L1, 2 - T / 2, c0 - T / 2, 2 + T / 2, cm + T / 2);
    addParapet(L1, 'v', cm, 2.22, 2 + rl + 0.2);
    lampGrid(L1, rand, pickMood(rand), 0, c0, W, c1);
    L1.clear.push([0, 0, W, D]);
    L1.view = [0.8, (cm + c1) / 2, 1, 0, -10];
    const a = (c0 + cm) / 2, b = (cm + c1) / 2, turn = W - 1.1;
    t.routes.push(['up0', [[1, a, 0], [turn, a, 0], [turn, b, 0], [1, b, 1]]], ['down0', [[1, b, 1], [turn, b, 0], [turn, a, 0], [1, a, 0]]]);
    return t;
  }

  // 6. FF1-style ladder room: a tall yellow shaft (2-3 m deep, 3-5 m wide) with a fixed steel
  // ladder climbing to a 1.55 m wall cutout opening directly into the upper storey's floor.
  function ladderTemplate(rand) {
    const sd = 2 + (rand() < 0.4 ? 1 : 0), sw = pick(rand, [3, 4, 4, 5]), U = 2 + sd, W = U + 2, D = sw + 2;
    const V = 2 + Math.round(rand() * (sw - 2) * 2) / 2, t = makeStructure(W, D, 2), L0 = t.levels[0], L1 = t.levels[1];
    fillCells(L0, 0, 1, 2, 1 + sw, { role: 2 });
    fillCells(L0, 2, 1, U, 1 + sw, { open: OPEN_UP | OPEN_PLENUM, role: 2 });
    addWall(L0, 0.04, 1 - WALL0 / 2, U + WALL0 / 2, 1 + WALL0 / 2);
    addWall(L0, 0.04, 1 + sw - WALL0 / 2, U + WALL0 / 2, 1 + sw + WALL0 / 2);
    addWall(L0, U, 1 - WALL0 / 2, U + WALL0, 1 + sw + WALL0 / 2);
    setLamp(L0, 1, 1 + Math.floor(rand() * sw), moodLamp(rand, pickMood(rand)));
    L0.ladder = { u: U, v: V };
    L0.clear.push([0, 0, W, D]);
    L0.view = [0.7, V, 1, 0, 16];

    fillCells(L1, 2, 1, U, 1 + sw, { open: OPEN_DN | OPEN_PLENUM, role: 2, void: true });
    fillCells(L1, U, 1, W, 1 + sw, { role: 2 });
    addWall(L1, 2 - WALL0 / 2, 1 - WALL0 / 2, U + WALL0, 1 + WALL0 / 2);
    addWall(L1, 2 - WALL0 / 2, 1 + sw - WALL0 / 2, U + WALL0, 1 + sw + WALL0 / 2);
    addWall(L1, 2 - WALL0 / 2, 1 - WALL0 / 2, 2 + WALL0 / 2, 1 + sw + WALL0 / 2);
    // Flush jambs framing the 1.55 m cutout at u = U, centred on the ladder.
    addWall(L1, U, 1 + WALL0 / 2, U + WALL0, V - 0.775);
    addWall(L1, U, V + 0.775, U + WALL0, 1 + sw - WALL0 / 2);
    addFixedLadder(L0, L1, U, V);
    setLamp(L1, U - 1, 1 + Math.floor(rand() * sw), moodLamp(rand, 0));
    setLamp(L1, U + 1, Math.floor(V), moodLamp(rand, pickMood(rand)));
    L1.ladder = { u: U, v: V };
    L1.clear.push([0, 0, W, D]);
    L1.view = [U + 0.85, V, -1, 0, -42];
    t.routes.push(['up0', [[1, V, 0], [U - 0.5, V, 0], [U + 1, V, 1]]], ['down0', [[U + 1, V, 1], [U - 0.5, V, 0], [1, V, 0]]]);
    return t;
  }

  // 7. FF1-style isolated floor drop (one way down; a two-way route back up stands within 3
  // modules on every storey pair it falls through): a narrow 1 m slot, a square or oblong hole, an
  // L, or twin holes either side of a 1 m carpet beam, cut through 1-3 slabs (2-4 storeys deep).
  // Intermediate storeys keep walkable rim galleries round the cut; some deep drops stand
  // square piers at its corners, carried through every storey.
  function floorDropTemplate(rand, n) {
    const shape = rand(), holes = [];
    let variant;
    if (shape < 0.25) { holes.push([0, 0, 1, randInt(rand, 2, 4)]); variant = 'slot'; }
    else if (shape < 0.6) { const [a, b] = pick(rand, [[2, 2], [2, 3], [3, 2], [3, 3], [4, 2], [3, 4]]); holes.push([0, 0, a, b]); variant = 'rect'; }
    else if (shape < 0.8) {
      const th = rand() < 0.6 ? 1 : 2, a = randInt(rand, th + 1, 4), b = randInt(rand, th + 1, 4);
      holes.push([0, 0, a, th], [0, th, th, b]);
      variant = 'ell';
    } else {
      const a = randInt(rand, 1, 2), b = randInt(rand, 1, 3);
      if (rand() < 0.5) holes.push([0, 0, a, b], [a + 1, 0, 2 * a + 1, b]);
      else holes.push([0, 0, b, a], [0, a + 1, b, 2 * a + 1]);
      variant = 'twin';
    }
    const hw = Math.max(...holes.map((h) => h[2])), hd = Math.max(...holes.map((h) => h[3]));
    const W = hw + 4, D = hd + 4, t = makeStructure(W, D, n);
    t.variant = variant;
    const piers = n >= 3 ? rand() < 0.6 : rand() < 0.25, pp = randIn(rand, 0.55, 0.8);
    for (let k = 0; k < n; k++) {
      const L = t.levels[k];
      fillCells(L, 0, 0, W, D, { role: 3 });
      const open = (k < n - 1 ? OPEN_UP : 0) | (k > 0 ? OPEN_DN : 0) | OPEN_PLENUM;
      for (const [u0, v0, u1, v1] of holes) fillCells(L, 2 + u0, 2 + v0, 2 + u1, 2 + v1, { open, role: 3, void: k > 0 });
      if (piers) {
        for (const [pu, pv] of [[1.9 - pp, 1.9 - pp], [2.1 + hw, 1.9 - pp], [1.9 - pp, 2.1 + hd], [2.1 + hw, 2.1 + hd]]) addColumn(L, pu, pv, pp);
      }
      lampGrid(L, rand, pickMood(rand), 0, 0, W, D);
      if (k === n - 1) setLamp(L, 2 + Math.floor(hw / 2), 2, rand() < 0.8 ? 1 : 3);
      L.clear.push([0, 0, W, D]);
      L.view = [1.0, 2 + hd / 2, 1, 0, k === 0 ? 38 : k === n - 1 ? -40 : -30];
    }
    const [u0, v0, u1, v1] = holes[0], cu = 2 + (u0 + u1) / 2, cv = 2 + (v0 + v1) / 2;
    t.routes.push(['fall', [[0.8, cv, n - 1], [cu, cv, 0], [cu, D - 0.8, 0]]]);
    return t;
  }

  // 8. Pitfalls-style angled one-way chute (a two-way route back up within 3 modules): a 2-3 m
  // mouth in the upper floor drops into a steep enclosed angled yellow shaft (grade 0.60-0.74,
  // 2-3 m wide) that exits high on the wall of a real lower room (3-5 m deep).
  function chuteTemplate(rand) {
    const m = rand() < 0.55 ? 2 : 3, slope = m === 2 ? randIn(rand, 0.67, 0.74, 0.01) : randIn(rand, 0.6, 0.68, 0.01);
    const cw = rand() < 0.65 ? 2 : 3, a = 2, T = a + m, O = T + 1, W = O + randInt(rand, 3, 5), D = cw + 2;
    const c0 = 1, c1 = 1 + cw, mid = (c0 + c1) / 2, t = makeStructure(W, D, 2), L0 = t.levels[0], L1 = t.levels[1];
    // Mouth (u a..T) open to the floor above, then a 1 m throat under the slab (ceiling 3.45 m
    // falling to 2.60 m) whose floor leaves the outlet slope * (m + 1) below the 3.20 m lip.
    const fl = [3.20 + a * slope, -slope, 0];
    fillCells(L0, a, c0, T, c1, { fl, open: OPEN_UP | OPEN_PLENUM, role: 3, vari: CHUTE, void: true });
    fillCells(L0, T, c0, O, c1, { fl, ce: [3.45 + T * 0.85, -0.85, 0], role: 3, vari: CHUTE, void: true });
    fillCells(L0, O, 0, W, D, { role: 3 });
    // Chute side walls & back wall (back wall flush behind u = a so it never pokes into the mouth)
    addWall(L0, a - WALL0, c0 - WALL0 / 2, a, c1 + WALL0 / 2);
    addWall(L0, a - WALL0, c0 - WALL0 / 2, O + WALL0 / 2, c0 + WALL0 / 2);
    addWall(L0, a - WALL0, c1 - WALL0 / 2, O + WALL0 / 2, c1 + WALL0 / 2);
    // Lower-room wall framing the high chute outlet at u = O
    addWall(L0, O - WALL0 / 2, 0.04, O + WALL0 / 2, c0 + WALL0 / 2);
    addWall(L0, O - WALL0 / 2, c1 - WALL0 / 2, O + WALL0 / 2, D - 0.04);
    setLamp(L0, O + 1, c0, rand() < 0.85 ? 1 : 3);
    lampGrid(L0, rand, pickMood(rand), O + 2, 0, W, D);
    L0.clear.push([1, 0, W, D]);
    L0.view = [W - 1.6, mid, -1, 0, 12];

    // Upper storey: approach apron (u 0..a) + the chute mouth (u a..T)
    fillCells(L1, 0, c0, a, c1, { role: 3 });
    fillCells(L1, a, c0, T, c1, { open: OPEN_DN | OPEN_PLENUM, role: 3, void: true });
    addWall(L1, a - WALL0 / 2, c0 - WALL0 / 2, T + WALL0, c0 + WALL0 / 2);
    addWall(L1, a - WALL0 / 2, c1 - WALL0 / 2, T + WALL0, c1 + WALL0 / 2);
    addWall(L1, T, c0 - WALL0 / 2, T + WALL0, c1 + WALL0 / 2);
    setLamp(L1, 1, c0 + Math.floor(rand() * cw), moodLamp(rand, pickMood(rand)));
    setLamp(L1, a + 1, c0 + Math.floor(rand() * cw), rand() < 0.8 ? 1 : 3);
    L1.clear.push([0, 0, T + 1, D]);
    L1.view = [a - 0.9, mid, 1, 0, -34];
    t.variant = `${m}x${cw}`;
    t.routes.push(['slide', [[1, mid, 1], [O + 1.5, mid, 0], [W - 1, mid, 0]]]);
    return t;
  }

  // Mod-5 parity: a finite structure starts only on storey slots l with (pcx + pcz + l) % 5 = 0
  // and spans at most 5 storeys, so at most ONE structure ever occupies any (pcx, pcz, storey),
  // while storey 0's protected tour (core depth < 3) stays clear. Endless shaft columns take no
  // finite structure at all.
  const mod5 = (n) => ((n % 5) + 5) % 5;
  function connectorBase(pcx, pcz, l, seed) {
    if (mod5(pcx + pcz + l) !== 0 || isShaftColumn(pcx, pcz, seed)) return null;
    const h = hash(pcx, pcz, 0x5701 + l * 7919, seed);
    if (h % 1000 >= PAIR_ODDS) return null;
    const k = (h >>> 10) % 100, h2 = hash(pcx, pcz, 0x5703 + l * 7919, seed), r = h2 % 100, w = (h2 >>> 8) % 100;
    const kind = k < 22 ? 'atrium' : k < 33 ? 'pitgrid' : k < 44 ? 'mezzanine' : k < 54 ? 'overlook'
      : k < 68 ? 'stairs' : k < 76 ? 'ramp' : k < 84 ? 'ladder' : k < 92 ? 'drop' : 'chute';
    let variant = '', stories = 2;
    if (kind === 'atrium') {
      variant = r < 40 ? 'stacked' : r < 62 ? 'skywalk' : r < 82 ? 'cantilever' : 'tallhall';
      if (variant !== 'tallhall') stories = w < 42 ? 2 : w < 74 ? 3 : w < 94 ? 4 : 5;
    } else if (kind === 'pitgrid') stories = w < 62 ? 2 : 3;
    else if (kind === 'drop') stories = w < 45 ? 2 : w < 80 ? 3 : 4;
    if (l <= 0 && l + stories - 1 >= 0 && coreDepth(pcx, pcz) < 3) return null;
    return { kind, variant, stories };
  }

  // Does column (pcx, pcz) hold a two-way structure linking storeys s and s + 1?
  function routeBetween(pcx, pcz, s, seed) {
    const ll = s - mod5(pcx + pcz + s), n = connectorBase(pcx, pcz, ll, seed);
    return !!n && !ONE_WAY.has(n.kind) && ll + n.stories - 1 >= s + 1;
  }
  // Every one-way descent (drop or chute) must have a walkable two-way route within 3 modules
  // on every storey pair it falls through. A drop is cut short above the first pair without
  // one; a descent whose first pair has none becomes stairs.
  function connectorSpec(pcx, pcz, l, seed) {
    const base = connectorBase(pcx, pcz, l, seed);
    if (!base || !ONE_WAY.has(base.kind)) return base;
    for (let s = l; s < l + base.stories - 1; s++) {
      let ok = false;
      for (let dz = -3; dz <= 3 && !ok; dz++) for (let dx = -3; dx <= 3 && !ok; dx++) {
        ok = (dx !== 0 || dz !== 0) && routeBetween(pcx + dx, pcz + dz, s, seed);
      }
      if (!ok) return s > l ? { ...base, stories: s - l + 1 } : { kind: 'stairs', variant: '', stories: 2 };
    }
    return base;
  }

  function laneBox(cx, cz, seed) {
    const cluster = clusterOf(cx, cz, seed), macro = macroOf(cx, cz, seed, cluster);
    if (macro.role === 'wing') return null;
    const { lane, width, alongX } = macro.spine;
    return alongX ? { x0: 0, z0: lane - 1, x1: CS, z1: lane + width + 1 } : { x0: lane - 1, z0: 0, x1: lane + width + 1, z1: CS };
  }
  const laneOverlap = (lane, x0, z0, x1, z1) => (lane
    ? Math.max(0, Math.min(x1, lane.x1) - Math.max(x0, lane.x0)) * Math.max(0, Math.min(z1, lane.z1) - Math.max(z0, lane.z0)) : 0);

  const connectorCache = new Map();
  function connectorOf(pcx, pcz, l, seed) {
    const key = seed + ':' + pcx + ':' + pcz + ':' + l;
    if (connectorCache.has(key)) return connectorCache.get(key);
    if (connectorCache.size > 4096) connectorCache.clear();
    const spec = connectorSpec(pcx, pcz, l, seed);
    let c = null;
    if (spec) {
      const { kind, variant, stories } = spec;
      const rand = rng(hash(pcx, pcz, 0x5702 + l * 31, seed));
      const t = carryProps(kind === 'atrium' ? (variant === 'tallhall' ? tallHallTemplate(rand) : chasmTemplate(rand, stories, variant))
        : kind === 'pitgrid' ? pitGridTemplate(rand, stories)
        : kind === 'mezzanine' ? mezzanineTemplate(rand)
        : kind === 'overlook' ? overlookTemplate(rand)
        : kind === 'stairs' ? (rand() < 0.5 ? straightStairTemplate(rand) : doglegStairTemplate(rand))
        : kind === 'ramp' ? rampHallTemplate(rand)
        : kind === 'ladder' ? ladderTemplate(rand)
        : kind === 'drop' ? floorDropTemplate(rand, stories)
        : chuteTemplate(rand));
      const lane = laneBox(pcx, pcz, seed);
      let cost = Infinity;
      for (let tries = 0; tries < 24 && cost > 0; tries++) {
        const rot = Math.floor(rand() * 4), mir = rand() < 0.5;
        const X = rot & 1 ? t.D : t.W, Z = rot & 1 ? t.W : t.D;
        const ox = 2 + Math.floor(rand() * Math.max(1, 13 - X));
        const oz = 2 + Math.floor(rand() * Math.max(1, 13 - Z));
        const k = laneOverlap(lane, ox, oz, ox + X, oz + Z);
        if (k < cost) {
          cost = k;
          c = { kind, variant: t.variant || variant, endless: false, stories, l, t, rot, mir, ox, oz, X, Z, stamps: new Array(stories).fill(null) };
        }
      }
    }
    connectorCache.set(key, c);
    return c;
  }

  /* ---------- endless vertical shafts ---------- */
  // About 3.8% of deep columns (core depth >= 3: never the tour or its guard band) hold one
  // shaft through every storey, up and down without end. The column fixes the footprint (a
  // rectangle from a 2 x 6 trench to 6 x 6, or an L), its place in the module (>= 2 m of
  // walkable rim gallery on all four sides) and its heavy corner piers; each storey varies only
  // what crosses it and its light. cutAt(s) — the slab between storeys s and s + 1 — is cut over
  // every footprint cell except the decks storey s + 1 lays across it: an unrailed carpet ledge
  // off the rim, or a 1 m carpet bridge from rim to rim. The core is never decked, and decks fall
  // only on storeys of one parity per column, so every deck stays open above. Storey s is open up
  // where cutAt(s) and open down where cutAt(s - 1): both sides of a slab read one function, so
  // the cuts match cell for cell on every storey.
  const SHAFT_ODDS = 26; // per mille of deep columns
  const isShaftColumn = (pcx, pcz, seed) => coreDepth(pcx, pcz) >= 3 && hash(pcx, pcz, 0x57ab, seed) % 1000 < SHAFT_ODDS;
  const NO_DECK = new Set();
  const shaftCache = new Map();
  function shaftPlan(pcx, pcz, seed) {
    const id = seed + ':' + pcx + ':' + pcz;
    if (shaftCache.has(id)) return shaftCache.get(id);
    if (shaftCache.size > 1024) shaftCache.clear();
    const rand = rng(hash(pcx, pcz, 0x57ac, seed));
    const ell = rand() < 0.25;
    let a, b, th = 0, rects;
    if (ell) {
      a = randInt(rand, 4, 6); b = randInt(rand, 4, 6); th = randInt(rand, 2, 3);
      rects = [[0, 0, a, th], [0, th, th, b]];
    } else {
      [a, b] = pick(rand, [[3, 3], [3, 5], [5, 3], [4, 4], [4, 6], [6, 4], [5, 5], [6, 6], [2, 6], [6, 2]]);
      rects = [[0, 0, a, b]];
    }
    const mu = rand() < 0.5, mv = rand() < 0.5, W = a + 4, D = b + 4, key = (u, v) => u * 64 + v;
    // Footprint (u, v) in unmirrored shaft cells -> template cell key.
    const at = (u, v) => key(2 + (mu ? a - 1 - u : u), 2 + (mv ? b - 1 - v : v));
    const F = new Set();
    for (const [u0, v0, u1, v1] of rects) for (let v = v0; v < v1; v++) for (let u = u0; u < u1; u++) F.add(at(u, v));

    // Deck candidates: bridges (a 1 m line across an arm's short way, used whole) and ledge
    // strips (positions along a side, each 1-2 cells deep; a storey decks a run of them).
    const decks = [];
    const bridge = (cells) => decks.push({ type: 'bridge', pos: [cells.map(([u, v]) => at(u, v))] });
    const strip = (n, cellsAt) => decks.push({ type: 'ledge', pos: Array.from({ length: n }, (_, i) => cellsAt(i).map(([u, v]) => at(u, v))) });
    const line = (n, f) => Array.from({ length: n }, (_, i) => f(i));
    if (ell) {
      if (a - th >= 2) { const i = th + Math.floor(rand() * (a - th - 1)); bridge(line(th, (v) => [i, v])); }
      if (b - th >= 2 && rand() < 0.6) { const j = th + Math.floor(rand() * (b - th - 1)); bridge(line(th, (u) => [u, j])); }
      strip(b, (v) => [[0, v]]);
      if (rand() < 0.5) strip(a, (u) => [[u, 0]]);
    } else {
      const across = a <= b, len = across ? b : a, wid = across ? a : b;
      const cell = (s, c) => (across ? [c, s] : [s, c]);
      if (len >= 3) {
        const j = 1 + Math.floor(rand() * (len - 2));
        bridge(line(wid, (c) => cell(j, c)));
        if (len >= 6 && rand() < 0.5) { const j2 = j + 3 <= len - 2 ? j + 3 : j - 3; if (j2 >= 1) bridge(line(wid, (c) => cell(j2, c))); }
      }
      if (wid >= 3) {
        const depth = wid >= 5 && rand() < 0.5 ? 2 : 1;
        strip(len, (s) => line(depth, (d) => cell(s, d)));
        if (rand() < 0.5) strip(len, (s) => line(depth, (d) => cell(s, wid - 1 - d)));
      }
    }

    // Heavy square piers just off the footprint's corners (an L trades its far corner for its
    // elbow), the same on every storey: one stack of piers through the whole column.
    const pw = randIn(rand, 0.65, 0.95), x0 = 2, z0 = 2, x1 = 2 + a, z1 = 2 + b, piers = [];
    const pier = (px, pz, sx, sz) => piers.push([sx > 0 ? px + 0.1 : px - 0.1 - pw, sz > 0 ? pz + 0.1 : pz - 0.1 - pw]);
    const far = (px, pz) => ell && px === (mu ? x0 : x1) && pz === (mv ? z0 : z1);
    for (const [px, pz, sx, sz] of [[x0, z0, -1, -1], [x1, z0, 1, -1], [x0, z1, -1, 1], [x1, z1, 1, 1]]) {
      if (!far(px, pz)) pier(px, pz, sx, sz);
    }
    if (ell) pier(2 + (mu ? a - th : th), 2 + (mv ? b - th : th), mu ? -1 : 1, mv ? -1 : 1);

    const lane = laneBox(pcx, pcz, seed);
    let ox = 1, oz = 1, cost = Infinity;
    for (let tries = 0; tries < 24 && cost > 0; tries++) {
      const qx = 1 + Math.floor(rand() * (15 - W)), qz = 1 + Math.floor(rand() * (15 - D));
      const k = laneOverlap(lane, qx + 2, qz + 2, qx + 2 + a, qz + 2 + b);
      if (k < cost) { cost = k; ox = qx; oz = qz; }
    }
    const P = {
      pcx, pcz, W, D, F, decks, piers, pw, ox, oz, box: [x0, z0, x1, z1], phase: rand() < 0.5 ? 1 : 0,
      variant: ell ? 'ell' : `${a}x${b}`, view: [2 + a / 2, mv ? D - 1 : 1, 0, mv ? -1 : 1, -38], deckCache: new Map(),
    };
    shaftCache.set(id, P);
    return P;
  }
  // The footprint cells storey s decks over the shaft (solid carpet on s, the slab below uncut).
  function shaftDecks(P, s, seed) {
    if ((s & 1) !== P.phase || !P.decks.length) return NO_DECK;
    if (P.deckCache.has(s)) return P.deckCache.get(s);
    const r = rng(hash(P.pcx, P.pcz, 0x57ad + s * 7919, seed)), out = new Set();
    if (r() < 0.62) {
      for (let n = r() < 0.25 ? 2 : 1; n > 0; n--) {
        const d = P.decks[Math.floor(r() * P.decks.length)];
        const len = d.type === 'bridge' ? d.pos.length : Math.min(d.pos.length, 2 + Math.floor(r() * 3));
        const at = Math.floor(r() * (d.pos.length - len + 1));
        for (const cells of d.pos.slice(at, at + len)) for (const k of cells) out.add(k);
      }
    }
    const res = out.size ? out : NO_DECK;
    if (P.deckCache.size > 64) P.deckCache.clear();
    P.deckCache.set(s, res);
    return res;
  }
  // Is the slab between storeys s and s + 1 cut at template cell `k` of shaft P?
  const cutAt = (P, s, k, seed) => P.F.has(k) && !shaftDecks(P, s + 1, seed).has(k);
  // Storey s of the endless shaft in column (pcx, pcz), as a one-storey stamp.
  function shaftStamp(pcx, pcz, s, seed) {
    const id = seed + ':' + pcx + ':' + pcz + ':' + s + ':shaft';
    let c = connectorCache.get(id);
    if (!c) {
      if (connectorCache.size > 4096) connectorCache.clear();
      const P = shaftPlan(pcx, pcz, seed), rand = rng(hash(pcx, pcz, 0x57ae + s * 7919, seed));
      const t = makeStructure(P.W, P.D, 1), L = t.levels[0];
      t.variant = P.variant;
      fillCells(L, 0, 0, P.W, P.D, { role: 5 });
      for (const k of P.F) {
        const u = k >> 6, v = k & 63, up = cutAt(P, s, k, seed), dn = cutAt(P, s - 1, k, seed);
        fillCells(L, u, v, u + 1, v + 1, { open: (up ? OPEN_UP : 0) | (dn ? OPEN_DN : 0) | OPEN_PLENUM, role: 5, void: dn });
      }
      for (const [pu, pv] of P.piers) addColumn(L, pu, pv, P.pw);
      const sides = [rand(), rand(), rand(), rand()].map((r) => (r < 0.45 ? '' : r < 0.75 ? 'rail' : 'parapet'));
      rimGuards(L, P.box[0], P.box[1], P.box[2], P.box[3], (i) => sides[i]);
      lampGrid(L, rand, pickMood(rand), 0, 0, P.W, P.D);
      L.clear.push([0, 0, P.W, P.D]);
      L.view = P.view;
      c = { kind: 'shaft', variant: P.variant, endless: true, stories: 1, l: s, t, rot: 0, mir: false, ox: P.ox, oz: P.oz, X: P.W, Z: P.D, stamps: [null] };
      connectorCache.set(id, c);
    }
    return stampOf(c, 0);
  }

  // Stamp level `lv` (0 = bottom storey l .. stories - 1 = top storey) in module-local metres.
  function stampOf(c, lv) {
    if (c.stamps[lv]) return c.stamps[lv];
    const { t, rot, mir, ox, oz } = c, L = t.levels[lv], NC = CS * CS;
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
      return [f[0] + f[1] * u + f[2] * v, f[1] * eu[0] + f[2] * ev[0], f[1] * eu[1] + f[2] * ev[1]];
    };
    const s = {
      kind: c.kind, variant: c.variant || '', endless: !!c.endless, stories: c.stories, level: lv, map: lv === 0 ? 2 : 1,
      lower: c.l, storey: c.l + lv, ox, oz, X: c.X, Z: c.Z,
      cells: [], walls: [], bounded: [], clear: new Uint8Array(NC), void: new Uint8Array(NC),
      role: new Uint8Array(NC), open: new Uint8Array(NC), conn: new Uint8Array(NC),
      local, ladder: null, view: null, props: [], routes: t.routes || [],
    };
    for (const cell of L.cells.values()) {
      const q = P(cell.u + 0.5, cell.v + 0.5), X = Math.floor(q[0]), Z = Math.floor(q[1]), i = Z * CS + X;
      if (X < 0 || Z < 0 || X >= CS || Z >= CS) continue;
      const f = plane(cell.fl, X, Z), e = plane(cell.ce, X, Z);
      s.cells.push({
        i, fl: f[0], flGx: f[1], flGz: f[2], ce: e[0], ceGx: e[1], ceGz: e[2],
        open: cell.open, lamp: cell.lamp, vari: cell.vari,
      });
      s.role[i] = cell.role;
      s.open[i] = cell.open;
      s.conn[i] = 1;
      if (cell.void) s.void[i] = 1;
    }
    const transformRect = (w) => {
      const A = P(w.u0, w.v0), B = P(w.u1, w.v1);
      return { x0: Math.min(A[0], B[0]), z0: Math.min(A[1], B[1]), x1: Math.max(A[0], B[0]), z1: Math.max(A[1], B[1]) };
    };
    for (const w of L.walls) s.walls.push(transformRect(w));
    for (const w of L.bounded) {
      const r = transformRect(w);
      s.bounded.push({ ...r, y0: w.y0, y1: w.y1, cap: w.cap });
    }
    // Keep troffers clear of structural walls inside the template
    const blocked = (i) => {
      const x = i % CS, z = Math.floor(i / CS);
      const hit = (w) => w.x0 < x + 0.77 && w.x1 > x + 0.23 && w.z0 < z + 0.97 && w.z1 > z + 0.03;
      return s.walls.some(hit) || s.bounded.some(hit);
    };
    for (const c2 of s.cells) if (c2.lamp > 0 && blocked(c2.i)) c2.lamp = 0;

    for (const b of L.props) {
      const A = P(b.u0, b.v0), B = P(b.u1, b.v1);
      const x0 = Math.min(A[0], B[0]), z0 = Math.min(A[1], B[1]), [u, v] = local(x0, z0);
      s.props.push({
        x0, z0, x1: Math.max(A[0], B[0]), z1: Math.max(A[1], B[1]),
        y0: b.y0 + b.gu * (u - b.u0) + b.gv * (v - b.v0), h: b.h,
        gx: b.gu * eu[0] + b.gv * ev[0], gz: b.gu * eu[1] + b.gv * ev[1], m: b.m,
      });
    }
    // Clear apron around the structure so freestanding partitions never block entrances or views
    const clearAt = (x, z) => { if (x >= 0 && z >= 0 && x < CS && z < CS) s.clear[z * CS + x] = 1; };
    for (const box of L.clear) {
      const A = P(box[0], box[1]), B = P(box[2], box[3]);
      const x0 = Math.floor(Math.min(A[0], B[0])) - 1, x1 = Math.ceil(Math.max(A[0], B[0])) + 1;
      const z0 = Math.floor(Math.min(A[1], B[1])) - 1, z1 = Math.ceil(Math.max(A[1], B[1])) + 1;
      for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) clearAt(x, z);
    }
    if (L.ladder) {
      const q = P(L.ladder.u, L.ladder.v);
      s.ladder = { nx: eu[0], nz: eu[1], u: L.ladder.u, x: q[0], z: q[1], bottomStorey: c.l, topStorey: c.l + 1 };
    }
    if (L.view) {
      const vw = L.view, q = P(vw[0], vw[1]);
      const dx = vw[2] * eu[0] + vw[3] * ev[0], dz = vw[2] * eu[1] + vw[3] * ev[1];
      s.view = { x: q[0], z: q[1], y: (c.l + lv) * STOREY_H, yaw: Math.atan2(dx, dz) * 180 / Math.PI, pitch: vw[4] };
    }
    c.stamps[lv] = s;
    return s;
  }

  // The multi-storey structure stamped in engine chunk (cx, cz), or null: an endless shaft
  // column first, then the one finite structure whose mod-5 slot covers this storey.
  function connectorAt(cx, cz, seed) {
    const s = storeyOf(cx), pcx = physCx(cx);
    if (isShaftColumn(pcx, cz, seed)) return shaftStamp(pcx, cz, s, seed);
    for (let lv = 0; lv < MAX_STOREYS; lv++) {
      const l = s - lv;
      if (mod5(pcx + cz + l) !== 0) continue;
      const c = connectorOf(pcx, cz, l, seed);
      return c && lv < c.stories ? stampOf(c, lv) : null;
    }
    return null;
  }

  return {
    hash, rng,
    ZONES, ZONE, CIRCULATION, PACE, pace, structuralChance,
    clusterOf, spineOf, onSpine, macroOf, sectionOf,
    fingerOf, quietOf, setPieceOf, THEMES, themeOf, zoneOf,
    level0: {
      CS, depthAt, deepEdgeOpenings, bayOf, bayLines, structuralColumns,
      STOREY_SPAN, STOREY_H, OPEN_UP, OPEN_DN, OPEN_PLENUM,
      STAIR, CHUTE, STAIR_RISE, storeyOf, physCx, storeyFromY, connectorAt,
    },
  };
});
