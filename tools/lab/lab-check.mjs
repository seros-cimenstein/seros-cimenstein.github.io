#!/usr/bin/env node
// Layout checks for the /?lab building (lab/planner/gen.js) against the shared architectural language
// (shared/arch.js). Lays out cells i, j in [-6, 6] for three seeds at epochs 0 and 1 through
// lab/scene/layout.js (the browser's own layout path) and prints one line per check, then
// "LAB ok: 10/10", or exits 1.
//
//   L1  rooms of one building and role share its palette (accents aside)          >= 0.95 of pairs
//   L2  zone changes inside one cluster within one depth band                     = 0
//   L3  rooms reachable from their cell's corridor tier 100 %, every wing has an edge-to-edge
//       finger, no voids on spine/finger portals
//   L4  every same-cluster spine edge has a merge portal equal to the spine band (+-0.05 m);
//       longest spine run >= 44 m per seed
//   L5  the room graph from the spawn covers >= 98 % of room area (epoch 0)
//   L6  anomalies per room <= 0.05 at depth 3 (soft only), <= 0.25 at 4-5, <= 0.5 at >= 6;
//       <= 1 structural per cell; none in quiet cells
//   L7  a 0.25 m flood with lab/body/physics.js reaches every lobby deck and datum wing in 5 x 5
//       cells; >= 20 % of wings at depth >= 4 carry a datum; synthetic deck walker (walking
//       off an open edge falls under gravity alone: no per-frame drop beyond it)
//   L8  dead-room share per depth band within +-10 points of Arch.PACE (+ zone deadAdd)
//   L9  same-building edge length with equal height and wall finish both sides >= 0.6;
//       grammar changes between adjacent wings of one building <= 0.35
//   L10 no lamp dropped by MAX_LAMPS; box p95 and median layout ms <= 1.25 x baseline
//
// Generator contract read here (Phase 2 provides it; missing data fails the check with the
// reason): gen.siteOf(i, j) -> { depth, cluster: { id }, role: 'core' | 'spine' | 'wing', spine:
// { alongX, row }, zone, quiet, datum, lanes: { spine: { a, b }, finger: { a, b } } } with
// lanes.spine across the spine's run (z for an x spine) and lanes.finger along it; gen.depthOf;
// rooms: kind ('corridor' | 'room'), role ('corridor' | 'room' | 'service' | 'lobby'), y0,
// accent, cond, pal; plans: P.grammar (wing grammar), P.decks ([{ x0, z0, x1, z1, y, side }]);
// an internal opening is one object pushed to both rooms' open[side]; edge openings carry
// edge: true, and edge doorways of kind st: 'merge' are spine/finger portals.
// Without gen.siteOf the cluster and role come from Arch.clusterOf / Arch.macroOf and the
// depth from 3 + floor(ring / 2), so the patchwork of the old generator still measures.
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const { requireArch } = createRequire(import.meta.url)('../lib/engine.js');
globalThis.Arch = requireArch();
const Arch = globalThis.Arch;
const { createGen } = await import('../../lab/planner/gen.js');
const { layoutCell } = await import('../../lab/scene/layout.js');
const { createPhysics } = await import('../../lab/body/physics.js');
const { createPlayer } = await import('../../lab/body/player.js');

const SEEDS = [19961123, 42, 1], EPOCHS = [0, 1], N = 6, FLOOD_N = 2, EPS = 1e-6;
// Phase 1 baseline: the pre-redesign generator, measured 2026-11-23 (node v26, this machine,
// warm JIT): per-cell box count p95 over the 1014 layouts, and their median layout time. The
// old generator also drops 27 lamps at MAX_LAMPS (maze cells of 86-89 rooms).
const BASELINE = { boxP95: 1905, layoutMs: 0.88 };

const CLASS = {
  outlets: 'soft', window: 'soft', swallowed: 'soft',
  stairCeiling: 'section', stepNowhere: 'section', well: 'section', soffit: 'section', shaft: 'section',
  doorDrywall: 'bay', doorVoid: 'bay', highDoor: 'bay', tinyDoor: 'bay', doubleDoor: 'bay',
  hangingChairs: 'surreal', ceilingProp: 'surreal', carpetWalls: 'surreal', inverted: 'surreal',
  shortPillars: 'surreal', balconyVoid: 'surreal', balcony: 'surreal',
};
const PROGRAMS = new Set(['audience', 'roomInRoom']);     // furniture programs, not anomalies
const SIDES = ['N', 'S', 'W', 'E'], OPP = { N: 'S', S: 'N', W: 'E', E: 'W' };

const pct = (v) => (100 * v).toFixed(1) + ' %';
const r2 = (v) => Math.round(v * 100) / 100;
const quantile = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const area = (rm) => (rm.x1 - rm.x0) * (rm.z1 - rm.z0);
const band = (depth) => Arch.PACE.findIndex((b) => depth >= b.depths[0] && depth <= b.depths[1]);
const isCirc = (rm) => rm.kind === 'corridor' || rm.role === 'lobby';
const roleOf = (rm) => rm.role || (rm.kind === 'corridor' ? 'corridor' : 'room');
const passable = (op) => !(op.leaf && op.leaf.ang < 30);     // a shut leaf is a wall
const texKey = (m) => (m && m.tex ? m.tex.fam + JSON.stringify(m.tex.c) : 'none');
const finishKey = (m) => (m && m.tex ? texKey(m) + '#' + m.tex.seed + '@' + (m.size || []).join('x') : 'none');
function anomaliesOf(rm) {
  const names = new Set((rm.odd ? rm.odd.split('+') : []).filter((n) => n && !PROGRAMS.has(n)));
  if (rm.pal && rm.pal.odd) names.add(rm.pal.odd);
  return [...names].map((n) => CLASS[n] || 'unknown');
}

// ---- site ---------------------------------------------------------------------------------
function siteFn(gen, seed) {
  const memo = new Map();
  const depthOf = gen.depthOf || ((i, j) => 3 + Math.floor(Math.max(Math.abs(i), Math.abs(j)) / 2));
  return (i, j) => {
    const k = i + ',' + j;
    let s = memo.get(k);
    if (!s) {
      if (gen.siteOf) s = { ...gen.siteOf(i, j) };
      else {
        const cluster = Arch.clusterOf(i, j, seed), m = Arch.macroOf(i, j, seed, cluster);
        s = { fallback: true, cluster, role: m.role, spine: m.spine };
      }
      if (!Number.isFinite(s.depth)) s.depth = depthOf(i, j);
      memo.set(k, s);
    }
    return s;
  };
}

// ---- room graph ---------------------------------------------------------------------------
// Links inside a cell (one opening object shared by two rooms) and across cell edges (edge
// openings facing each other on the shared line).
function internalLinks(C) {
  const by = new Map(), out = [];
  for (const rm of C.rooms) for (const s of SIDES) for (const op of rm.open[s]) {
    if (op.edge || !passable(op)) continue;
    let a = by.get(op); if (!a) by.set(op, a = []); a.push(rm);
  }
  for (const a of by.values()) for (let p = 0; p < a.length; p++) for (let q = p + 1; q < a.length; q++) out.push([a[p], a[q]]);
  return out;
}
function edgeLinks(cells, C) {
  const out = [];
  for (const [s, di, dj] of [['E', 1, 0], ['S', 0, 1]]) {
    const D = cells.get((C.i + di) + ',' + (C.j + dj));
    if (!D) continue;
    for (const rm of C.rooms) for (const op of rm.open[s]) {
      if (!op.edge || !passable(op)) continue;
      for (const rn of D.rooms) for (const oq of rn.open[OPP[s]]) {
        if (oq.edge && passable(oq) && Math.min(op.b, oq.b) - Math.max(op.a, oq.a) >= 0.3) out.push([rm, rn]);
      }
    }
  }
  return out;
}
function reach(roots, links) {
  const adj = new Map(), seen = new Set(roots);
  for (const [a, b] of links) {
    let x = adj.get(a); if (!x) adj.set(a, x = []); x.push(b);
    let y = adj.get(b); if (!y) adj.set(b, y = []); y.push(a);
  }
  const queue = [...roots];
  while (queue.length) for (const n of adj.get(queue.pop()) || []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  return seen;
}

// ---- physics over a box index -------------------------------------------------------------
// One pseudo-cell holding the boxes of the 2 m buckets around a query, so the flood does not
// scan whole cells per step.
function boxIndex(cells) {
  const G = 2, map = new Map(), key = (i, j) => (i + 50000) * 100000 + (j + 50000);
  const put = (b, list) => {
    for (let i = Math.floor(b.x0 / G); i <= Math.floor(b.x1 / G); i++) for (let j = Math.floor(b.z0 / G); j <= Math.floor(b.z1 / G); j++) {
      let e = map.get(key(i, j)); if (!e) map.set(key(i, j), e = { phys: [], steps: [] }); e[list].push(b);
    }
  };
  for (const C of cells) { for (const b of C.phys) put(b, 'phys'); for (const b of C.steps) put(b, 'steps'); }
  const out = { phys: [], steps: [] }, res = [out];
  let stamp = 0;
  return (x, z, pad) => {
    stamp++;
    out.phys.length = out.steps.length = 0;
    for (let i = Math.floor((x - pad) / G); i <= Math.floor((x + pad) / G); i++) for (let j = Math.floor((z - pad) / G); j <= Math.floor((z + pad) / G); j++) {
      const e = map.get(key(i, j));
      if (!e) continue;
      for (const b of e.phys) if (b._sp !== stamp) { b._sp = stamp; out.phys.push(b); }
      for (const b of e.steps) if (b._ss !== stamp) { b._ss = stamp; out.steps.push(b); }
    }
    return res;
  };
}

// 0.25 m flood of a standing body (r 0.28, height 1.85) from start; falls are allowed.
function flood(phys, rect, start, onVisit) {
  const G = 0.25, R = 0.28, H = 1.85, W = Math.ceil((rect.x1 - rect.x0) / G) + 1, D = Math.ceil((rect.z1 - rect.z0) / G) + 1;
  const seen = new Set(), queue = [];
  const key = (gx, gz, y) => (gz * W + gx) * 4096 + Math.round(y * 20) + 2048;
  const gx0 = Math.round((start.x - rect.x0) / G), gz0 = Math.round((start.z - rect.z0) / G);
  const x0 = rect.x0 + gx0 * G, z0 = rect.z0 + gz0 * G;
  const p0 = phys.move(start.x, start.z, x0, z0, R, H, start.y);
  if (Math.abs(p0.x - x0) + Math.abs(p0.z - z0) > 1e-3) return 0;
  const y0 = phys.floorAt(x0, z0, start.y);
  seen.add(key(gx0, gz0, y0)); queue.push(gx0, gz0, y0);
  let n = 0;
  while (queue.length && n < 3e6) {
    const y = queue.pop(), gz = queue.pop(), gx = queue.pop();
    const x = rect.x0 + gx * G, z = rect.z0 + gz * G;
    n++;
    onVisit(x, z, y);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const hx = gx + dx, hz = gz + dz;
      if (hx < 0 || hz < 0 || hx >= W || hz >= D) continue;
      const nx = rect.x0 + hx * G, nz = rect.z0 + hz * G;
      const p = phys.move(x, z, nx, nz, R, H, y);
      if (Math.abs(p.x - nx) + Math.abs(p.z - nz) > 1e-3) continue;
      const ny = phys.floorAt(nx, nz, y), k = key(hx, hz, ny);
      if (seen.has(k)) continue;
      seen.add(k); queue.push(hx, hz, ny);
    }
  }
  return n;
}

// ---- synthetic deck walker ----------------------------------------------------------------
// A 20 x 20 m hall floor, a deck 10 x 3 m at yM (0.3 m slab), a rail on its z = 3 edge for
// x in [0, 7]; the rest of that edge is open.
function syntheticWalker() {
  const yM = 3.2, box = (x0, y0, z0, x1, y1, z1, kind, phys = true) => ({ x0, y0, z0, x1, y1, z1, kind, phys });
  const slab = box(-5, -0.1, -5, 15, 0, 15, 'floor', false);
  const deck = box(0, yM - 0.3, 0, 10, yM, 3, 'step');
  const rail = box(0, yM, 2.95, 7, yM + 1, 3, 'wall');
  const C = { phys: [deck, rail], steps: [slab, deck] };
  const phys = createPhysics(() => [C]);
  const out = {};
  out.under = phys.floorAt(5, 1.5, 0) === 0;
  out.on = phys.floorAt(5, 1.5, yM) === yM;
  const p = phys.move(3, 2.5, 3, 2.8, 0.28, 1.85, yM);
  out.rail = p.z <= 2.95 - 0.28 + 1e-6;
  const u = phys.move(5, 1.5, 5, 1.8, 0.28, 1.85, 0);
  out.walkUnder = Math.abs(u.z - 1.8) < 1e-6;
  // The player walks off the open edge: airborne past it (no snap), then lands on the hall floor.
  // Over the first airborne frames the feet and eye fall no further per frame than gravity
  // alone carries them (+ 1 mm), so nothing overhead clamps the body down.
  const handlers = {};
  const win = { addEventListener: (t, f) => { handlers[t] = f; }, removeEventListener() {}, innerWidth: 1280 };
  const doc = { defaultView: win, getElementById: () => null, addEventListener() {}, removeEventListener() {}, pointerLockElement: null };
  const dom = { ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  class V3 { set() { return this; } }
  const camera = { position: { set() {} }, rotation: { set() {} }, updateMatrixWorld() {}, userData: {}, fov: 58, aspect: 1.6, updateProjectionMatrix() {} };
  const world = { spawn: { x: 8.5, z: 1.5, yaw: Math.PI }, floorAt: phys.floorAt, move: phys.move, headroomAt: phys.headroomAt };
  const player = createPlayer({ THREE: { Vector3: V3 }, camera, dom, world, gait: null });
  player.teleport(8.5, 1.5, Math.PI, yM);
  let s = player.update(1 / 60);
  const startFeet = s.floor + s.air;
  handlers.keydown({ code: 'KeyW', type: 'keydown', repeat: false, preventDefault() {} });
  const DT = 1 / 60, G = 9.81;
  let airborne = false, maxEyeDrop = 0, prevEye = s.y, prevFeet = startFeet, landed = false, k = 0, snap = 0;
  for (let f = 0; f < 240; f++) {
    s = player.update(DT);
    const feet = s.floor + s.air;
    if (s.air > 0) airborne = true;
    if (!airborne) maxEyeDrop = Math.max(maxEyeDrop, prevEye - s.y);
    else if (k < 8) {
      const fall = G * DT * DT * (k + 1) + 1e-3;
      snap = Math.max(snap, prevFeet - feet - fall, prevEye - s.y - fall);
      k++;
    }
    if (airborne && s.air === 0 && s.floor === 0) { landed = true; break; }
    prevEye = s.y; prevFeet = feet;
  }
  out.snap = snap;
  out.drop = Math.abs(startFeet - yM) < 1e-6 && airborne && landed && maxEyeDrop < 0.1 && snap <= 0;
  player.dispose();
  return out;
}

// ---- run ----------------------------------------------------------------------------------
const toggleFn = () => { const m = new Map(); return (k) => { let t = m.get(k); if (!t) m.set(k, t = { key: k, on: false }); return t; }; };
{ // Warm-up: the timings below are of a warm JIT.
  const g = createGen(7), t = toggleFn();
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) layoutCell(g, i, j, 0, t);
}

const A = {
  l1: { pairs: 0, same: 0, accents: 0 },
  l2: { groups: 0, mixed: 0, missing: 0 },
  l3: { rooms: 0, reached: 0, wings: 0, fingers: 0, noLanes: 0, portalVoids: 0 },
  l4: { edges: 0, ok: 0, noLanes: 0, runs: [] },
  l5: [],
  l6: { rooms: [0, 0, 0], anoms: [0, 0, 0], d3Hard: 0, cellsOver: 0, cells: 0, quietAnoms: 0, quietKnown: true },
  l7: { decks: 0, decksReached: 0, datumWings: 0, datumReached: 0, wings4: 0, wings4Datum: 0, siteMissing: false, synth: null, nodes: 0 },
  l8: Arch.PACE.map(() => ({ rooms: 0, dead: 0, expect: 0 })),
  l9: { len: 0, cont: 0, pairs: 0, changes: 0 },
  l10: { boxes: [], ms: [], dropped: 0 },
};

for (const seed of SEEDS) {
  const gen = createGen(seed), site = siteFn(gen, seed);
  const toggle = toggleFn();
  if (!gen.siteOf) A.l7.siteMissing = true;
  for (const epoch of EPOCHS) {
    const cells = new Map();
    for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) {
      const C = layoutCell(gen, i, j, epoch, toggle);
      cells.set(C.key, C);
      A.l10.boxes.push(C.boxes.length); A.l10.ms.push(C.layoutMs); A.l10.dropped += C.lampsDropped;
    }
    const all = [...cells.values()];

    // L1: palette groups per (building, role), accents aside.
    const groups = new Map();
    for (const C of all) {
      const S = site(C.i, C.j);
      for (const rm of C.rooms) {
        if (rm.accent) { A.l1.accents++; continue; }
        if (!rm.pal) continue;
        const g = S.cluster.id + '|' + roleOf(rm);
        const sig = [rm.pal.wall, rm.pal.floor, rm.pal.ceil, rm.pal.wain].map(texKey).join('/');
        let m = groups.get(g); if (!m) groups.set(g, m = new Map());
        m.set(sig, (m.get(sig) || 0) + 1);
      }
    }
    for (const m of groups.values()) {
      let n = 0, same = 0;
      for (const c of m.values()) { n += c; same += c * (c - 1) / 2; }
      A.l1.pairs += n * (n - 1) / 2; A.l1.same += same;
    }

    // L3: circulation reach, fingers, portal voids.
    for (const C of all) {
      const S = site(C.i, C.j);
      const seen = reach(C.rooms.filter(isCirc), internalLinks(C));
      A.l3.rooms += C.rooms.length; A.l3.reached += seen.size;
      if (S.role === 'wing') {
        A.l3.wings++;
        const fb = S.lanes && S.lanes.finger;
        if (!fb) A.l3.noLanes++;
        else {
          const r = C.P.cell, ax = S.spine.alongX, m = (fb.a + fb.b) / 2;
          const spans = C.rooms.filter((rm) => rm.kind === 'corridor' && (ax ? rm.x0 <= m && rm.x1 >= m : rm.z0 <= m && rm.z1 >= m))
            .map((rm) => (ax ? [rm.z0, rm.z1] : [rm.x0, rm.x1])).sort((p, q) => p[0] - q[0]);
          let cur = ax ? r.z0 : r.x0;
          for (const [a, b] of spans) if (a <= cur + 0.05) cur = Math.max(cur, b);
          if (cur >= (ax ? r.z1 : r.x1) - 0.05) A.l3.fingers++;
        }
      }
      for (const v of C.P.voids) {
        if (C.P.doors[v.side].some((d) => d.st === 'merge' && Math.min(d.b, v.b) - Math.max(d.a, v.a) > 0.05)) A.l3.portalVoids++;
      }
    }

    // L5: spawn coverage (epoch 0 only: the spawn exists there).
    if (epoch === 0) {
      const C0 = cells.get('0,0'), links = [];
      for (const C of all) links.push(...internalLinks(C), ...edgeLinks(cells, C));
      const seen = reach([C0.P.spawn.room], links);
      let tot = 0, got = 0;
      for (const C of all) for (const rm of C.rooms) { tot += area(rm); if (seen.has(rm)) got += area(rm); }
      A.l5.push(got / tot);
    }

    // L6: anomaly pacing.
    for (const C of all) {
      const S = site(C.i, C.j), b = S.depth <= 3 ? 0 : S.depth <= 5 ? 1 : 2;
      let hard = 0, any = 0;
      for (const rm of C.rooms) {
        const cls = anomaliesOf(rm);
        A.l6.rooms[b]++; A.l6.anoms[b] += cls.length; any += cls.length;
        const h = cls.filter((c) => c !== 'soft').length;
        hard += h;
        if (S.depth <= 3) A.l6.d3Hard += h;
      }
      A.l6.cells++;
      if (hard > 1) A.l6.cellsOver++;
      if (S.quiet === undefined) A.l6.quietKnown = false;
      else if (S.quiet) A.l6.quietAnoms += any;
    }

    // L8: dead rooms per pace band.
    for (const C of all) {
      const S = site(C.i, C.j);
      if (S.quiet) continue;
      const B = A.l8[band(S.depth)], add = S.zone && Arch.ZONE[S.zone] ? Arch.ZONE[S.zone].deadAdd : 0;
      for (const rm of C.rooms) {
        if (rm.role === 'lobby') continue;
        B.rooms++; B.expect += Arch.PACE[band(S.depth)].dead + add;
        if (rm.cond === 'dead') B.dead++;
      }
    }

    // L9: continuity across same-building cell edges, grammar changes between wings.
    for (const C of all) {
      const S = site(C.i, C.j);
      for (const [s, di, dj] of [['E', 1, 0], ['S', 0, 1]]) {
        const D = cells.get((C.i + di) + ',' + (C.j + dj));
        if (!D) continue;
        const T = site(D.i, D.j);
        if (T.cluster.id !== S.cluster.id) continue;
        if (S.role === 'wing' && T.role === 'wing') {
          A.l9.pairs++;
          if ((C.P.grammar || C.P.type) !== (D.P.grammar || D.P.type)) A.l9.changes++;
        }
        const line = s === 'E' ? C.P.cell.x1 : C.P.cell.z1, along = s === 'S';
        const touchA = C.rooms.filter((rm) => Math.abs((s === 'E' ? rm.x1 : rm.z1) - line) < EPS);
        const touchB = D.rooms.filter((rm) => Math.abs((s === 'E' ? rm.x0 : rm.z0) - line) < EPS);
        for (const ra of touchA) for (const rb of touchB) {
          const len = Math.min(along ? ra.x1 : ra.z1, along ? rb.x1 : rb.z1) - Math.max(along ? ra.x0 : ra.z0, along ? rb.x0 : rb.z0);
          if (len <= 0) continue;
          A.l9.len += len;
          if (Math.abs(ra.H - rb.H) < 0.05 && ra.pal && rb.pal && finishKey(ra.pal.wall) === finishKey(rb.pal.wall)) A.l9.cont += len;
        }
      }
    }

    // L7: the physical flood over 5 x 5 cells (epoch 0).
    if (epoch === 0) {
      const near = all.filter((C) => Math.abs(C.i) <= FLOOD_N && Math.abs(C.j) <= FLOOD_N);
      const targets = [];
      for (const C of near) {
        const S = site(C.i, C.j);
        if (S.role === 'core') for (const d of C.P.decks || []) targets.push({ kind: 'deck', x0: d.x0 + 0.3, z0: d.z0 + 0.3, x1: d.x1 - 0.3, z1: d.z1 - 0.3, y: d.y, hit: false });
        if (S.role === 'wing' && S.datum) { const r = C.P.cell; targets.push({ kind: 'datum', x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1, y: S.datum, hit: false }); }
      }
      for (const t of targets) A.l7[t.kind === 'deck' ? 'decks' : 'datumWings']++;
      if (targets.length) {
        const phys = createPhysics(boxIndex(near));
        const rect = { x0: gen.cellRect(-FLOOD_N, 0).x0, z0: gen.cellRect(0, -FLOOD_N).z0, x1: gen.cellRect(FLOOD_N, 0).x1, z1: gen.cellRect(0, FLOOD_N).z1 };
        const sp = cells.get('0,0').P.spawn;
        A.l7.nodes += flood(phys, rect, { x: sp.x, z: sp.z, y: 0 }, (x, z, y) => {
          for (const t of targets) if (!t.hit && x >= t.x0 && x <= t.x1 && z >= t.z0 && z <= t.z1 && Math.abs(y - t.y) < 0.05) t.hit = true;
        });
        for (const t of targets) if (t.hit) A.l7[t.kind === 'deck' ? 'decksReached' : 'datumReached']++;
      }
    }
  }

  // Epoch-free: zones (L2), spine portals (L4), datum share (L7).
  const zones = new Map();
  for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) {
    const S = site(i, j);
    if (!S.zone) { A.l2.missing++; continue; }
    const k = S.cluster.id + '|' + band(S.depth);
    let z = zones.get(k); if (!z) zones.set(k, z = new Set()); z.add(S.zone);
    if (S.role === 'wing' && S.depth >= 4) { A.l7.wings4++; if (S.datum) A.l7.wings4Datum++; }
  }
  for (const z of zones.values()) { A.l2.groups++; if (z.size > 1) A.l2.mixed++; }

  const onSpine = (S) => S.role === 'spine' || S.role === 'core';
  const linkOk = new Map();
  for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) {
    const S = site(i, j);
    if (!onSpine(S)) continue;
    const ax = S.spine.alongX, bi = ax ? i + 1 : i, bj = ax ? j : j + 1;
    if (bi > N || bj > N) continue;
    const T = site(bi, bj);
    if (T.cluster.id !== S.cluster.id || !onSpine(T)) continue;
    A.l4.edges++;
    const doors = ax ? gen.edgeDoors('V', i + 1, j) : gen.edgeDoors('H', i, j + 1);
    const lane = S.lanes && S.lanes.spine;
    if (!lane) A.l4.noLanes++;
    const ok = !!lane && doors.some((d) => d.st === 'merge' && Math.abs(d.a - lane.a) <= 0.05 && Math.abs(d.b - lane.b) <= 0.05);
    if (ok) { A.l4.ok++; linkOk.set(i + ',' + j, true); }
  }
  let longest = 0;
  for (let j = -N; j <= N; j++) for (let i = -N; i <= N; i++) {
    const S = site(i, j);
    if (!onSpine(S)) continue;
    const ax = S.spine.alongX, pi = ax ? i - 1 : i, pj = ax ? j : j - 1;
    if (linkOk.get(pi + ',' + pj)) continue;               // not the start of a run
    let len = 0, ci = i, cj = j;
    for (;;) {
      const r = gen.cellRect(ci, cj);
      len += ax ? r.x1 - r.x0 : r.z1 - r.z0;
      if (!linkOk.get(ci + ',' + cj)) break;
      if (ax) ci++; else cj++;
    }
    longest = Math.max(longest, len);
  }
  A.l4.runs.push(longest);
}
A.l7.synth = syntheticWalker();

// ---- report -------------------------------------------------------------------------------
let passed = 0;
function report(id, ok, detail) { if (ok) passed++; console.log(`${id.padEnd(4)}${ok ? 'PASS' : 'FAIL'}  ${detail}`); }
const noSite = A.l7.siteMissing ? ' [gen.siteOf missing: fallback site]' : '';

{
  const share = A.l1.pairs ? A.l1.same / A.l1.pairs : 0;
  report('L1', share >= 0.95, `same-building, same-role room pairs sharing the palette ${pct(share)} (>= 95 %), ${A.l1.accents} accents aside${noSite}`);
}
report('L2', !A.l2.missing && A.l2.mixed === 0,
  A.l2.missing ? `no zone in the site plan for ${A.l2.missing} cells (gen.siteOf(i, j).zone)` : `${A.l2.mixed}/${A.l2.groups} (cluster, depth band) groups mix zones (= 0)`);
{
  const L = A.l3, share = L.rooms ? L.reached / L.rooms : 0;
  const ok = share === 1 && L.wings > 0 && L.fingers === L.wings && L.portalVoids === 0;
  report('L3', ok, `rooms reachable from the corridor tier ${pct(share)} (100 %); wings with an edge-to-edge finger ${L.fingers}/${L.wings}` +
    (L.noLanes ? ` (${L.noLanes} without site lanes)` : '') + `; voids on spine/finger portals ${L.portalVoids} (= 0)${noSite}`);
}
{
  const L = A.l4, minRun = Math.min(...L.runs);
  const ok = L.edges > 0 && L.ok === L.edges && minRun >= 44;
  report('L4', ok, `same-cluster spine edges with a merge portal on the band ${L.ok}/${L.edges}` + (L.noLanes ? ` (${L.noLanes} without site lanes)` : '') +
    `; longest spine run per seed ${L.runs.map((v) => Math.round(v)).join(' / ')} m (>= 44)${noSite}`);
}
{
  const min = Math.min(...A.l5);
  report('L5', min >= 0.98, `room area reachable from the spawn ${A.l5.map(pct).join(' / ')} (>= 98 %)`);
}
{
  const L = A.l6, rate = L.rooms.map((n, k) => (n ? L.anoms[k] / n : 0)), lim = [0.05, 0.25, 0.5];
  const ok = rate.every((v, k) => v <= lim[k]) && L.d3Hard === 0 && L.cellsOver === 0 && L.quietKnown && L.quietAnoms === 0;
  report('L6', ok, `anomalies per room d3 ${r2(rate[0])} (<= 0.05), d4-5 ${r2(rate[1])} (<= 0.25), d6+ ${r2(rate[2])} (<= 0.5); structural at d3 ${L.d3Hard} (= 0); ` +
    `cells with > 1 structural ${L.cellsOver}/${L.cells}; ` + (L.quietKnown ? `anomalies in quiet cells ${L.quietAnoms} (= 0)` : 'no quiet flag in the site plan'));
}
{
  const L = A.l7, s = L.synth, share = L.wings4 ? L.wings4Datum / L.wings4 : 0;
  const synthOk = s.under && s.on && s.rail && s.walkUnder && s.drop;
  const ok = !L.siteMissing && L.decks + L.datumWings > 0 && L.decksReached === L.decks && L.datumReached === L.datumWings && share >= 0.2 && synthOk;
  report('L7', ok, (L.siteMissing ? 'no site plan (gen.siteOf), so no datum wings; ' : '') +
    `decks reached ${L.decksReached}/${L.decks}, datum wings reached ${L.datumReached}/${L.datumWings} (${L.nodes} flood nodes); ` +
    `wings at depth >= 4 with a datum ${pct(share)} (>= 20 %); synthetic: under ${s.under}, on ${s.on}, rail ${s.rail}, walk under ${s.walkUnder}, ` +
    `ledge drop ${s.drop} (worst first-frames fall beyond gravity ${(s.snap * 100).toFixed(1)} cm, <= 0)`);
}
{
  const parts = [], bad = [];
  A.l8.forEach((B, k) => {
    if (B.rooms < 30) { parts.push(`band ${k} n/a (${B.rooms} rooms)`); return; }
    const got = 100 * B.dead / B.rooms, want = B.expect / B.rooms;
    parts.push(`band ${k} ${got.toFixed(1)} vs ${want.toFixed(1)}`);
    if (Math.abs(got - want) > 10) bad.push(k);
  });
  report('L8', !bad.length, `dead rooms % per pace band (+-10): ${parts.join(', ')}${noSite}`);
}
{
  const L = A.l9, cont = L.len ? L.cont / L.len : 0, ch = L.pairs ? L.changes / L.pairs : 1;
  report('L9', cont >= 0.6 && ch <= 0.35, `same-building edge length with equal height and wall finish ${pct(cont)} (>= 60 %); ` +
    `grammar changes between adjacent wings ${pct(ch)} of ${L.pairs} (<= 35 %)${noSite}`);
}
{
  const L = A.l10, p95 = quantile(L.boxes, 0.95), med = quantile(L.ms, 0.5);
  const ok = L.dropped === 0 && p95 <= 1.25 * BASELINE.boxP95 && med <= 1.25 * BASELINE.layoutMs;
  console.log(`      measured: box p95 ${p95}, median layout ${med.toFixed(2)} ms over ${L.boxes.length} layouts`);
  report('L10', ok, `lamps dropped ${L.dropped} (= 0); box p95 ${p95} (<= ${Math.round(1.25 * BASELINE.boxP95)}); ` +
    `median layout ${med.toFixed(2)} ms (<= ${(1.25 * BASELINE.layoutMs).toFixed(2)}; baseline ${BASELINE.boxP95} boxes, ${BASELINE.layoutMs} ms, 2026-11-23)`);
}
if (passed === 10) console.log('LAB ok: 10/10');
else { console.log(`LAB FAIL: ${passed}/10`); process.exit(1); }
