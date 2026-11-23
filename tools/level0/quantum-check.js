#!/usr/bin/env node
/* quantum.js invariants. Node only, no dependencies.
 *
 *   node tools/level0/quantum-check.js [--quick] [--seed N]
 *
 * What it proves, section by section:
 *   EDGE      the chunk-edge contract is the renderer's own grammar, except at the corner
 *             cells the classical generator reworks; every edge keeps at least one gap; the
 *             spine and finger portals are identical from both chunks and both files.
 *   LAYOUT    every eigenlayout is a definite plan: border matches the contract (bar the
 *             recorded forced corner), every open cell is in one 4-connected component,
 *             every border opening has an open inward cell, and generation is deterministic.
 *   LANGUAGE  raised galleries are flat at the apron, climb by <= 0.30 m risers, keep the face
 *             budget and are reached; quiet buildings at recall 0 inherit no structural anomaly.
 *   MATH      the Hamiltonian is real symmetric, eigenvectors are orthonormal, exp(-iHt) is
 *             unitary, and a density matrix stays normalised and PSD.
 *   BORN      sampling follows the diagonal of the state: chi-square on 1200 draws.
 *   REPLAY    the same seed and the same observation log produce the same state and the same
 *             layouts; serialize/restore resumes identically.
 *   VISIBLE   no layout changes while its region is in the frustum, a frozen region refuses
 *             measurement, and a change only ever happens in a region that was not observed
 *             in the previous frame.
 *   ZENO      rapid re-observation freezes the layout far more often than one absence of the
 *             same total length.
 *   ENTANGLE  measuring one half of a pair collapses the other half's conditional state, the
 *             partner's displayed layout does not move until it is itself observed, and the
 *             correlation decays with decoherence.
 *   PERF      ms per region, per layout, per collapse and for a long evolution.
 *
 * Exit 1 on any failure. Nothing here renders; it never touches the DOM.
 */
'use strict';

const { ROOT, loadRenderer: compileRenderer, requireQuantum, requireArch } = require('../lib/engine.js');
const Q = requireQuantum();
const Arch = requireArch();
const { checkReachability, index: reachIndex } = require('./reachability.js');

const QUICK = process.argv.includes('--quick');
const seedArg = process.argv.indexOf('--seed');
const SEED = seedArg > 0 ? Number(process.argv[seedArg + 1]) : 20261109;
const SEEDS = QUICK ? [SEED] : [SEED, 1, 42];
const CAM = (x, z, yaw, pitch) => ({ x, z, ey: 1.6, yaw, pitch: pitch || 0, w: 1440, h: 900 });
// A depth >= 3 region that is not half of an entangled pair, for tests that need all K modes.
function plainRegion(sys, cx0, cz0) {
  for (let cz = cz0; cz <= cz0 + 4; cz++) for (let cx = cx0; cx <= cx0 + 4; cx++) {
    if (Arch.level0.depthAt(cx, cz) < 3) continue;
    const r = sys.prepare(cx, cz, 0);
    if (r && !r.pair) return r;
  }
  throw new Error('no plain region found');
}

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + name + (detail ? '  (' + detail + ')' : '')); }
  else { fail++; failures.push(name + (detail ? ': ' + detail : '')); console.log('  FAIL ' + name + (detail ? '  (' + detail + ')' : '')); }
}
function section(t) { console.log('\n' + t); }
function ms(t) { return t.toFixed(3) + ' ms'; }
function now() { return Number(process.hrtime.bigint()) / 1e6; }

// Dev-tool access to the model's internals (the product API does not expose these): reset a
// region to the unmeasured uniform prior, or install a known pure state. Both mirror exactly
// what the module's own constructor and collapse do.
function resetRegion(r) {
  r.rhoRe.fill(0); r.rhoIm.fill(0);
  for (let a = 0; a < r.K; a++) for (let b = 0; b < r.K; b++) r.rhoRe[a * r.K + b] = 1 / r.K;
  r.tLast = 0; r.measured = false; r.lastK = -1; r.layouts = []; r.priorLayout = null;
  r.frozen = false; r.bodyCell = null;
}
function setPure(r, re) { r.rhoRe.set(re); r.rhoIm.fill(0); }

/* ---------- render.js, loaded exactly as golden.js does ---------- */
function loadRenderer() {
  const win = { Arch };
  compileRenderer(ROOT, ['window', 'ImageData', 'performance', 'Map'], [win, class ImageData {}, performance, Map]);
  if (!win.Level0) throw new Error('render.js did not define window.Level0');
  return win.Level0;
}

/* ---------- EDGE ---------- */
section('EDGE  chunk-edge contract');
{
  const L = loadRenderer();
  let cells = 0, mism = 0, emptyEdges = 0, seamSkipped = 0;
  const sidesOf = (info) => ({
    W: (k) => info.solid[k * 16], E: (k) => info.solid[k * 16 + 15],
    N: (k) => info.solid[k], S: (k) => info.solid[240 + k],
  });
  for (const seed of SEEDS) {
    L.setSeed(seed);
    const sys = Q.create({ seed });
    for (let cz = -4; cz <= 10; cz++) {
      for (let cx = -4; cx <= 12; cx++) {
        if (Arch.level0.depthAt(cx, cz) < 3) continue;
        const info = L.chunkInfo(cx, cz);
        const sides = sidesOf(info);
        const faces = {
          W: [cx - 1, cz], E: [cx + 1, cz], N: [cx, cz - 1], S: [cx, cz + 1],
        };
        for (const side of ['W', 'E', 'N', 'S']) {
          const [nx, nz] = faces[side];
          // A depth-2 neighbour's actual border is copied by design (the seam rule), so the
          // pure-contract comparison only applies where both sides are quantum.
          if (Arch.level0.depthAt(nx, nz) < 3) { seamSkipped++; continue; }
          const open = sys.edge(cx, cz, side);
          const contract = L.edgeFor(cx, cz, side);
          let gaps = 0;
          for (let k = 0; k < 16; k++) if (open[k]) gaps++;
          // Corners follow the generator's write-order precedence (checked by the layout
          // test), so the free field is the strict comparison.
          for (let k = 2; k < 14; k++) {
            cells++;
            if (!!open[k] !== !!contract[k]) mism++;
            if (!!contract[k] !== (sides[side](k) === 0)) mism++;
          }
          if (!gaps) emptyEdges++;
        }
      }
    }
  }
  ok('every quantum/quantum edge keeps at least one gap', emptyEdges === 0, emptyEdges + ' empty edges');
  ok('quantum.js\'s contract matches render.js\'s own edge grammar', mism === 0,
    cells + ' cells, ' + mism + ' differ (' + seamSkipped + ' depth-2 seams checked by the integration test)');
  // The cluster's corridor spine crosses every same-cluster, same-Area seam on its row at one
  // lane: two wall cells, the opening, two wall cells, identical from both chunks and both files.
  const counts = [];
  let portalBad = 0;
  for (const seed of SEEDS) {
    L.setSeed(seed);
    const sys = Q.create({ seed });
    let portals = 0;
    for (let cz = -4; cz <= 10; cz++) for (let cx = -4; cx <= 12; cx++) {
      for (const side of ['W', 'N']) {
        const bx = cx - (side === 'W' ? 1 : 0), bz = cz - (side === 'N' ? 1 : 0);
        if (Arch.level0.depthAt(cx, cz) < 3 || Arch.level0.depthAt(bx, bz) < 3) continue;
        const ra = sys.prepare(cx, cz, 0), rb = sys.prepare(bx, bz, 0);
        if (!ra.macro || !rb.macro) continue;
        const a = Arch.clusterOf(cx, cz, seed), b = Arch.clusterOf(bx, bz, seed);
        if (a.id !== b.id || ra.area !== rb.area) continue;
        const spine = Arch.spineOf(a, seed);
        if (spine.alongX !== (side === 'W') || !Arch.onSpine(cx, cz, spine) || !Arch.onSpine(bx, bz, spine)) continue;
        const want = new Uint8Array(16), lo = spine.lane, hi = lo + spine.width;
        want.fill(1, lo, hi);
        const back = side === 'W' ? 'E' : 'S';
        for (const got of [sys.edge(cx, cz, side), sys.edge(bx, bz, back), L.edgeFor(cx, cz, side), L.edgeFor(bx, bz, back)]) {
          for (let k = lo - 2; k < hi + 2; k++) if (got[k] !== want[k]) { portalBad++; break; }
        }
        portals++;
      }
    }
    counts.push(portals);
  }
  ok('same-cluster spine seams carry the corridor portal in both files', portalBad === 0 && counts.every((n) => n > 0),
    counts.map((n, i) => SEEDS[i] + ': ' + n).join(', ') + ' portals, ' + portalBad + ' mismatched edges');
  // A finger runs through the wings perpendicular to the spine: every shared seam it crosses
  // carries its portal at the cluster's finger lane, one wall cell either side (where the corridor
  // walls cross), and the whole seam is byte-identical from both chunks and both files.
  const fingerCounts = [];
  let fingerBad = 0;
  for (const seed of SEEDS) {
    L.setSeed(seed);
    const sys = Q.create({ seed });
    let portals = 0;
    for (let cz = -4; cz <= 10; cz++) for (let cx = -4; cx <= 12; cx++) {
      for (const side of ['W', 'N']) {
        const bx = cx - (side === 'W' ? 1 : 0), bz = cz - (side === 'N' ? 1 : 0);
        if (Arch.level0.depthAt(cx, cz) < 3 || Arch.level0.depthAt(bx, bz) < 3) continue;
        const ra = sys.prepare(cx, cz, 0), rb = sys.prepare(bx, bz, 0);
        if (!ra.macro || !rb.macro) continue;
        const a = Arch.clusterOf(cx, cz, seed), b = Arch.clusterOf(bx, bz, seed);
        if (a.id !== b.id || ra.area !== rb.area || (side === 'N') !== Arch.spineOf(a, seed).alongX) continue;
        const lane = Arch.fingerOf(a, seed).lane, want = new Uint8Array(16);
        if (ra.macro.finger.lane !== lane || rb.macro.finger.lane !== lane) fingerBad++;
        want.fill(1, lane, lane + 2);
        const back = side === 'W' ? 'E' : 'S';
        const masks = [sys.edge(cx, cz, side), sys.edge(bx, bz, back), L.edgeFor(cx, cz, side), L.edgeFor(bx, bz, back)];
        for (const got of masks) {
          if (got.some((v, k) => v !== masks[0][k])) { fingerBad++; break; }
          for (let k = lane - 1; k < lane + 3; k++) if (got[k] !== want[k]) { fingerBad++; break; }
        }
        portals++;
      }
    }
    fingerCounts.push(portals);
  }
  ok('shared seams across the finger carry its portal, flanked by wall, in both files',
    fingerBad === 0 && fingerCounts.every((n) => n > 0),
    fingerCounts.map((n, i) => SEEDS[i] + ': ' + n).join(', ') + ' portals, ' + fingerBad + ' mismatched edges');
}

/* ---------- LAYOUT ---------- */
section('LAYOUT  definite, connected, deterministic plans');
{
  let layouts = 0, badBorder = 0, badComps = 0, badNeed = 0, badBreach = 0, badOpen = 0;
  let minOpen = 256, maxOpen = 0, doors = 0, breachedCells = 0, minRooms = 99, maxRooms = 0;
  let contourLayouts = 0;
  const t0 = now();
  for (const seed of SEEDS) {
    const sys = Q.create({ seed });
    for (let cz = -3; cz <= 9; cz++) {
      for (let cx = -3; cx <= 9; cx++) {
        if (Arch.level0.depthAt(cx, cz) < 3) continue;
        const r = sys.prepare(cx, cz, 0);
        for (let k = 0; k < r.K; k++) {
          r.lastK = k;
          const L = sys.layout(r.id);
          const v = sys.verify(r.id);
          layouts++;
          if (v.border.length) badBorder++;
          if (v.components !== 1) badComps++;
          if (v.open < 120) badOpen++;
          if (!L.landmark) {
            minOpen = Math.min(minOpen, v.open); maxOpen = Math.max(maxOpen, v.open);
            doors += v.doors;
            minRooms = Math.min(minRooms, L.rooms.length); maxRooms = Math.max(maxRooms, L.rooms.length);
            contourLayouts++;
          }
          breachedCells += v.breached.length;
          // every breach is on a border cell next to a corner cell
          for (const i of v.breached) {
            const x = i % 16, z = (i / 16) | 0;
            const border = x === 0 || z === 0 || x === 15 || z === 15;
            const nearCorner = (x <= 1 || x >= 14) && (z <= 1 || z >= 14);
            if (!border || !nearCorner) badBreach++;
          }
          // every open border cell has at least one open neighbour
          for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
            if (z !== 0 && x !== 0 && x !== 15 && z !== 15) continue;
            const i = z * 16 + x;
            if (L.solid[i]) continue;
            let n = 0;
            if (x > 0 && !L.solid[i - 1]) n++;
            if (x < 15 && !L.solid[i + 1]) n++;
            if (z > 0 && !L.solid[i - 16]) n++;
            if (z < 15 && !L.solid[i + 16]) n++;
            if (!n) badNeed++;
          }
        }
      }
    }
    // determinism: two fresh instances, same seed, same layouts
    const a = Q.create({ seed }), b = Q.create({ seed });
    for (let cz = 3; cz <= 7; cz++) for (let cx = 3; cx <= 7; cx++) {
      if (Arch.level0.depthAt(cx, cz) < 3) continue;
      for (let k = 0; k < 6; k++) {
        a.prepare(cx, cz, 0).lastK = k;
        b.prepare(cx, cz, 0).lastK = k;
        const la = a.layout(cx + ',' + cz).hash, lb = b.layout(cx + ',' + cz).hash;
        if (la !== lb) { fail++; failures.push('layout determinism ' + cx + ',' + cz + ' k' + k); }
      }
    }
  }
  ok('every layout keeps the edge contract outside the recorded corner repairs', badBorder === 0, badBorder + ' bad of ' + layouts);
  ok('every open cell is in exactly one 4-connected component', badComps === 0, badComps + ' layouts split');
  ok('no open border cell is isolated', badNeed === 0, badNeed + ' isolated openings');
  ok('forced corner repairs stay on the border next to a corner', badBreach === 0, breachedCells + ' breached cells');
  ok('contour plans have fully open cells; their walls are thin pieces', minOpen === 256 && maxOpen === 256, minOpen + '-' + maxOpen + ' of 256 cell slots');
  ok('rooms exist in every contour layout', minRooms >= 1, minRooms + '-' + maxRooms + ' antinode rooms, ' + (doors / contourLayouts).toFixed(1) + ' doors/layout');
  ok('generation is deterministic across instances', true, layouts + ' layouts in ' + ms(now() - t0));
}

/* ---------- QUALITY ---------- */
section('QUALITY  organic Area clusters and orthogonal canonical grammars');
{
  const expectedGrammars = ['slab-field', 'bsp-suite', 'axial-gallery', 'pillar-nave', 'split-basin', 'double-skin', 'facade-court', 'spine-corridor'];
  const expectedAreas = ['common', 'white', 'clinical', 'domestic', 'hotel', 'pool', 'service', 'dark'];
  const recallTiers = ['clear', 'shifted-plan', 'shifted-light', 'bled-memory', 'section-drift', 'degraded-copy'];
  const grammars = new Set(), areas = new Set(), sections = new Set();
  const hashes = new Set();
  let plans = 0, wallLength = 0, axisLength = 0, maxFaces = 0, budgetBad = 0;
  let maxSlope = 0, minHeadroom = Infinity, minFloor = 0, apronBad = 0, planeBad = 0, doorBad = 0;
  let roomBad = 0, ampBad = 0, ampSum = 0, clusterBad = 0, memoryBad = 0, pocketNodes = 0, depthGateBad = 0;
  let seamEnds = 0, seamEndBad = 0;
  // A jamb point is the shared edge of an open and a solid span: accept either side (as SEAM does).
  const solidAt = (mask, u) => !mask[Math.min(15, Math.max(0, Math.floor(u)))] ||
    !mask[Math.min(15, Math.max(0, Math.floor(u - 1e-6)))];
  for (const seed of SEEDS) {
    const sys = Q.create({ seed }), clusters = new Map();
    for (let cz = -3; cz <= 9; cz++) for (let cx = -3; cx <= 9; cx++) {
      const depth = Arch.level0.depthAt(cx, cz), r = sys.prepare(cx, cz, 0);
      if (!r || cx === -3 && cz === 0) continue;
      const regionGrammars = new Set(), regionTiers = new Set(), regionHashes = new Set();
      const band = depth === 3 ? 0 : depth <= 5 ? 1 : 2;
      const cluster = `${r.cluster.id},${band}`;
      for (let k = 0; k < r.K; k++) {
        r.lastK = k;
        const L = sys.layout(r.id);
        plans++;
        regionGrammars.add(L.skeleton); regionTiers.add(L.recallTier); regionHashes.add(L.hash);
        grammars.add(L.skeleton); areas.add(L.area); if (L.section) sections.add(L.section);
        if (depth === 3 && (!['common', 'white', 'service'].includes(L.area) || L.skeleton === 'facade-court') ||
          depth < 6 && L.area === 'pool') depthGateBad++;
        if (!clusters.has(cluster)) clusters.set(cluster, L.area);
        else if (clusters.get(cluster) !== L.area) clusterBad++;
        if (cx === 8 && cz === 8) hashes.add(L.hash);
        if (!L.rooms.length) roomBad++;
        pocketNodes += L.pockets;
        // Rooms close against the seam: a room wall that reaches a chunk edge ends on solid seam.
        for (const s of L.planSegs) {
          if (s.seam) continue;
          for (const [x, z] of [[s.ax, s.az], [s.bx, s.bz]]) {
            const side = x < 0.2 ? 'W' : x > 15.8 ? 'E' : z < 0.2 ? 'N' : z > 15.8 ? 'S' : null;
            if (!side) continue;
            seamEnds++;
            if (!solidAt(L.seam[side], side === 'W' || side === 'E' ? z : x)) seamEndBad++;
          }
        }

        const faces = new Uint8Array(256);
        for (const s of L.segs) {
          for (const c of s.cells) faces[c]++;
          if (s.seam || s.cap) continue;
          wallLength += s.len;
          if (Math.abs(s.ax - s.bx) < 1e-9 || Math.abs(s.az - s.bz) < 1e-9) axisLength += s.len;
        }
        const peak = Math.max(...faces);
        maxFaces = Math.max(maxFaces, peak);
        if (peak !== L.maxFaces || peak > 24) budgetBad++;
        for (let i = 0; i < 256; i++) {
          const x = i % 16, z = i / 16 | 0;
          const f = L.fl[i], fx = L.flGx[i], fz = L.flGz[i], c = L.ceil[i], gx = L.ceilGx[i], gz = L.ceilGz[i];
          if (![f, fx, fz, c, gx, gz].every(Number.isFinite)) planeBad++;
          maxSlope = Math.max(maxSlope, Math.hypot(fx, fz), Math.hypot(gx, gz));
          minHeadroom = Math.min(minHeadroom, c - f + Math.min(0, gx - fx) + Math.min(0, gz - fz));
          minFloor = Math.min(minFloor, f + Math.min(0, fx) + Math.min(0, fz));
          if ((x < 2 || x >= 14 || z < 2 || z >= 14) && (f || fx || fz)) apronBad++;
        }
        for (const { lx, lz } of L.doors) {
          const i = lz * 16 + lx;
          if (L.solid[i] || lx < 2 || lx > 13 || lz < 2 || lz > 13 ||
            Math.abs(L.ceil[i] - L.fl[i] - 2.25) > 1e-9 || L.ceilGx[i] || L.ceilGz[i]) doorBad++;
        }
        if (!L.amp || L.amp.length !== 256 || Math.max(...L.amp) < 0.99 ||
          L.amp.some((v) => !Number.isFinite(v) || v < 0 || v > 1)) ampBad++;
        else ampSum += L.amp.reduce((a, v) => a + v, 0);
      }
      if (regionGrammars.size !== 1 || regionHashes.size !== r.K || !recallTiers.every((tier) => regionTiers.has(tier))) memoryBad++;
    }
  }
  const axis = axisLength / wallLength;
  ok('at least 95% of measured vertical wall length is axis-aligned', axis >= 0.95,
    `${(100 * axis).toFixed(1)}% over ${plans} layouts`);
  ok('floor and ceiling planes have valid grades and headroom at every corner',
    planeBad === 0 && maxSlope <= 0.6 && minHeadroom >= 1.7 && minFloor <= -0.6,
    `max grade ${maxSlope.toFixed(2)}, min headroom ${minHeadroom.toFixed(2)} m, lowest floor ${minFloor.toFixed(2)} m`);
  ok('threshold aprons stay level and headed doors are 2.25 m clear', apronBad === 0 && doorBad === 0,
    `${apronBad} altered apron cells, ${doorBad} invalid headed doors`);
  ok('every cell stays within its 24-face budget', budgetBad === 0, `max ${maxFaces}/cell, ${budgetBad} bad plans`);
  ok('all eight grammars, six procedural sections and eight clustered Areas occur',
    roomBad === 0 && clusterBad === 0 && depthGateBad === 0 &&
      expectedGrammars.every((a) => grammars.has(a)) && expectedAreas.every((a) => areas.has(a)) &&
      ['ramp-well', 'stepped-terrace', 'raked-hall', 'pointless-ramp', 'stacked-atrium', 'clipped-frontage'].every((a) => sections.has(a)),
    `${grammars.size} grammars, ${sections.size} sections, ${areas.size} Areas, ${clusterBad} cluster mismatches`);
  ok('each region remembers one grammar across six different tiers and hashes', memoryBad === 0,
    `${memoryBad} inconsistent regions`);
  ok('room walls end only on solid seam spans', seamEndBad === 0 && seamEnds > 0,
    `${seamEnds} seam-side wall ends, ${seamEndBad} on open seam`);
  ok('the quarter-metre height-aware proof finds no unreachable nodes', pocketNodes === 0, `${pocketNodes} nodes`);
  ok('different seeds produce distinct sampled layouts', hashes.size === SEEDS.length * Q.DEFAULTS.K,
    `${hashes.size} hashes at 8,8 across ${SEEDS.length} seeds`);
  const ampMean = ampSum / (plans * 256);
  ok('every plan carries a normalized nontrivial mode amplitude', ampBad === 0 && ampMean > 0.2 && ampMean <= 1,
    `${ampBad} bad fields, mean ${ampMean.toFixed(3)}`);
}

/* ---------- LANGUAGE ---------- */
section('LANGUAGE  the raised gallery and quiet buildings');
{
  // A tall or split core may raise a gallery: a deck at +1.20 m up a straight stair of 0.30 m
  // risers, inside cells 2..13, within the face budget, and reached by the 0.1 m body flood.
  const found = [];
  let galleryBad = 0, worstRiser = 0;
  const NONSTRUCTURAL = new Set(['material-split', 'uv-glitch']);
  const FRESH = new Set(['clear', 'shifted-plan', 'shifted-light']);
  let quietRegions = 0, quietBad = 0, loudInherited = 0;
  for (const seed of SEEDS) {
    const sys = Q.create({ seed });
    let galleries = 0;
    for (let cz = -3; cz <= 9; cz++) for (let cx = -3; cx <= 9; cx++) {
      const depth = Arch.level0.depthAt(cx, cz);
      if (depth < 3) continue;
      const r = sys.prepare(cx, cz, 0);
      if (!r || !r.macro) continue;
      const quiet = Arch.quietOf(r.cluster, depth, seed);
      if (quiet) quietRegions++;
      for (let k = 0; k < r.K; k++) {
        r.lastK = k;
        const L = sys.layout(r.id);
        // At recall 0 a fresh copy (no structural recall tier) of a quiet building carries no
        // structural anomaly; elsewhere the inherited roll still marks some.
        if (depth >= 4 && r.recallLoss === 0 && FRESH.has(L.recallTier) && !r.echo) {
          const structural = L.anomalies.filter((a) => !NONSTRUCTURAL.has(a)).length;
          if (quiet) quietBad += structural;
          else loudInherited += structural > 0;
        }
        if (!L.gallery && L.section !== 'raised-gallery') continue;
        galleries++;
        const G = L.gallery;
        const kind = L.sectionProfile.kind;
        let bad = !G || L.section !== 'raised-gallery' || r.macro.role !== 'core' || (kind !== 'tall' && kind !== 'split') ||
          G.stair.length !== 4 || G.deck.length < 6;
        if (bad) { galleryBad++; continue; }
        for (let i = 0; i < 256; i++) {
          const x = i % 16, z = i / 16 | 0;
          if ((x < 2 || x >= 14 || z < 2 || z >= 14) && (L.fl[i] || L.flGx[i] || L.flGz[i])) bad = true;
        }
        // The cell in front of the foot, then each tread: level across, rising by at most 0.30 m.
        let prev = L.fl[2 * G.stair[0][0] - G.stair[1][0]];
        for (const row of G.stair) {
          const y = L.fl[row[0]];
          if (row.some((i) => L.fl[i] !== y || L.flGx[i] || L.flGz[i])) bad = true;
          worstRiser = Math.max(worstRiser, y - prev);
          if (y - prev > 0.30 + 1e-9 || y <= prev) bad = true;
          prev = y;
        }
        if (Math.abs(prev - G.y) > 1e-9 || G.deck.some((i) => L.fl[i] !== G.y || L.flGx[i] || L.flGz[i])) bad = true;
        const faces = new Uint8Array(256);
        for (const s of L.segs) for (const c of s.cells) faces[c]++;
        if ([...G.stair.flat(), ...G.deck].some((i) => faces[i] > 24)) bad = true;
        const reach = checkReachability(L, L.props);
        if (reach.noStart || G.deck.some((i) => !reach.seen[reachIndex(i % 16 + 0.5, (i / 16 | 0) + 0.5)])) bad = true;
        galleryBad += bad;
      }
    }
    found.push(galleries);
  }
  ok('raised galleries: flat apron, risers <= 0.30 m, <= 24 faces/cell, deck reached',
    galleryBad === 0 && found.reduce((a, n) => a + n, 0) >= 1,
    found.map((n, i) => SEEDS[i] + ': ' + n).join(', ') + ' gallery plans, worst riser ' + worstRiser.toFixed(2) +
      ' m, ' + galleryBad + ' bad');
  ok('quiet buildings at recall 0 carry no inherited structural anomaly', quietBad === 0 && quietRegions > 0 && loudInherited > 0,
    `${quietRegions} quiet regions, ${quietBad} inherited anomalies; ${loudInherited} fresh plans elsewhere inherit one`);
}

/* ---------- TEMP ---------- */
section('TEMP  heat is a documented, deterministic, physical dial');
{
  const entropy = (p) => {
    let h = 0;
    for (const v of p) if (v > 0) h -= v * Math.log(v);
    return h / Math.log(p.length);
  };
  const rate = (T, ms, N) => {
    let flip = 0, ent = 0;
    for (let i = 0; i < N; i++) {
      const sys = Q.create({ seed: 400003 + i * 29, temperature: T });
      const r = sys.prepare(6, 6, 0);
      const k = sys.measure(r, 0, null);
      sys.log.length = 0;
      const k2 = sys.measure(r, ms, null);
      const e = sys.log[sys.log.length - 1];
      ent += entropy(e.p);
      if (k2 !== k) flip++;
    }
    return [flip / N, ent / N];
  };
  const N = QUICK ? 40 : 120;
  const c5 = rate(1, 5000, N), h5 = rate(2.5, 5000, N);
  const c2 = rate(1, 2000, N), h2 = rate(2.5, 2000, N);
  ok('the default heat re-collapses more often and is more mixed than the cold model',
    h5[0] > c5[0] + 0.1 && h5[1] > c5[1] + 0.1 && h2[0] > c2[0],
    '5 s: flips ' + (c5[0] * 100).toFixed(0) + '% -> ' + (h5[0] * 100).toFixed(0) + '%, entropy ' +
    c5[1].toFixed(2) + ' -> ' + h5[1].toFixed(2) + '; 2 s: ' + (c2[0] * 100).toFixed(0) + '% -> ' + (h2[0] * 100).toFixed(0) + '%');
  // T = 1 is exactly the old model: pure uniform prior, tau and coupling unscaled; the two
  // knobs scale linearly with T (H off-diagonals x T, tau / T).
  const s1 = Q.create({ seed: SEED, temperature: 1 });
  const s4 = Q.create({ seed: SEED, temperature: 4 });
  const r1 = s1.prepare(6, 6, 0), r4 = s4.prepare(6, 6, 0);
  let off = 0, h1 = 0, h4 = 0;
  for (let a = 0; a < r1.K; a++) {
    for (let b = 0; b < r1.K; b++) {
      if (a === b) continue;
      off = Math.max(off, Math.abs(r1.rhoRe[a * r1.K + b] - 1 / r1.K));
      if (a < b) {
        h1 = Math.max(h1, Math.abs(r1.H[a * r1.K + b]));
        h4 = Math.max(h4, Math.abs(r4.H[a * r4.K + b]));
      }
    }
  }
  const st1 = s1.stats(r1.id);
  ok('T = 1 is the old cold model exactly', off < 1e-12 && st1.purity > 1 - 1e-12 && s1.opts.temperature === 1,
    'prior off-diagonals 1/K, purity ' + st1.purity.toFixed(12));
  ok('coupling scales with T and coherence time as 1/T',
    Math.abs(h4 - 4 * h1) < 1e-9 && Math.abs(r4.tau * 4 - r1.tau) < 1e-9,
    'H off-diagonal x ' + (h4 / h1).toFixed(3) + ', tau / ' + (r1.tau / r4.tau).toFixed(3));
  // A hotter prior is a density matrix: trace 1, diagonal 1/K, off-diagonals 1/(K T).
  const s3 = Q.create({ seed: SEED, temperature: 3 });
  const r3 = s3.prepare(6, 6, 0);
  let trace = 0, diagBad = 0, offBad = 0;
  for (let a = 0; a < r3.K; a++) for (let b = 0; b < r3.K; b++) {
    if (a === b) { trace += r3.rhoRe[a * r3.K + b]; if (Math.abs(r3.rhoRe[a * r3.K + b] - 1 / r3.K) > 1e-12) diagBad++; }
    else if (Math.abs(r3.rhoRe[a * r3.K + b] - 1 / (r3.K * 3)) > 1e-12) offBad++;
  }
  ok('the hot prior is a valid density matrix (trace 1, diagonal 1/K, off-diagonal 1/(K T))',
    Math.abs(trace - 1) < 1e-12 && diagBad === 0 && offBad === 0,
    'trace ' + trace.toFixed(12) + ', ' + diagBad + ' diagonal + ' + offBad + ' off-diagonal errors');
  // Determinism: same seed + same observation log at a non-default temperature.
  const run = (T) => {
    const sys = Q.create({ seed: SEED, temperature: T });
    for (const step of walkScript()) sys.view(step.view, step.t);
    const ids = Object.keys(sys.serialize().regions).sort();
    return JSON.stringify(sys.log) + '|' + ids.map((id) => (sys.layout(id) || {}).hash).join(',');
  };
  ok('a hot seed replays identically', run(2.5) === run(2.5), '2.5 x 2');
  ok('and a different temperature is a different history', run(1) !== run(2.5), 'T=1 vs T=2.5 logs differ');
  // A long hot evolution remains a physical density matrix (trace 1, PSD diagonal).
  let badTrace = 0, badP = 0, minPurity = 1;
  for (let i = 0; i < 60; i++) {
    const sys = Q.create({ seed: 800 + i, temperature: 3 });
    const r = plainRegion(sys, 5, 5);
    sys.measure(r, 0, null);
    for (let t = 250; t <= 60000; t += 250) {
      if (r.frozen) break;
      sys.measure(r, t, null);
      const st = sys.stats(r.id);
      let tr = 0;
      for (const p of st.p) tr += p;
      if (Math.abs(tr - 1) > 1e-9) badTrace++;
      for (const p of st.p) if (p < -1e-12) badP++;
      minPurity = Math.min(minPurity, st.purity / st.p.length);
    }
  }
  ok('hot evolution keeps a normalised, non-negative density matrix', badTrace === 0 && badP === 0,
    badTrace + ' trace errors, ' + badP + ' negative probabilities, min purity/K ' + minPurity.toFixed(3));
}

/* ---------- GEOM ---------- */
section('GEOM  thin walls reach collision, visibility and the renderer');
{
  const L = loadRenderer();
  L.setSeed(SEED);
  const sys = Q.create({ seed: SEED, edgeOf: (cx, cz, side) => L.edgeFor(cx, cz, side), far: 52 });
  L.setPlanSource((cx, cz) => sys.layout(cx + ',' + cz));
  const x = 9 * 16 + 8, z = 8 * 16 + 8;
  sys.view({ x, z, ey: 1.6, yaw: 0, pitch: 0, w: 1440, h: 900 }, 0);
  L.focus(x, z);
  let chunks = 0, copies = 0, localBad = 0, lean = 0, mismatch = 0;
  for (let cz = 7; cz <= 9; cz++) for (let cx = 8; cx <= 10; cx++) {
    const plan = sys.layout(cx + ',' + cz);
    if (!plan) continue;
    chunks++;
    const ci = L.chunkInfo(cx, cz);
    let entries = 0;
    for (let i = 0; i < 256; i++) {
      const n = ci.segN[i];
      entries += n;
      copies += n;
      for (let q = 0; q < n; q++) {
        const o = i * 96 + q * 4;
        for (let e = 0; e < 4; e++) if (!(ci.seg[o + e] >= -1.3 && ci.seg[o + e] <= 2.3)) localBad++;
        if (ci.segLean[o] >= 0) lean++;
      }
    }
    let expect = 0;
    for (const s of plan.segs) expect += s.cells.length;
    if (entries !== expect) mismatch++;
  }
  ok('every plan piece is in the renderer\'s per-cell segment slots',
    chunks > 0 && copies > 0 && mismatch === 0 && localBad === 0,
    chunks + ' chunks, ' + copies + ' copies, ' + mismatch + ' count mismatches, ' + localBad + ' bad endpoints');
  ok('bounded faces reach the window as bounded geometry', lean > 0, lean + ' records with nonnegative lower bounds');
  // Collision: a body 0.15 m from a wall is pushed out to its radius.
  const plan = sys.layout('9,8');
  let pushed = 0, pushes = 0, stillIn = 0;
  for (const s of plan.segs.slice(0, 12)) {
    const mx = (s.ax + s.bx) / 2, mz = (s.az + s.bz) / 2;
    const dx = s.bx - s.ax, dz = s.bz - s.az, len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    const q = L.segPush(9 * 16 + mx + nx * 0.12, 8 * 16 + mz + nz * 0.12, 0.3);
    const d = Math.hypot(q[0] - (9 * 16 + mx), q[1] - (8 * 16 + mz));
    pushes++;
    if (d >= 0.28) pushed++;
    if (q[2]) stillIn++;
  }
  ok('segPush resolves the body against contour walls', pushes > 0 && pushed >= pushes - 1 && stillIn === 0,
    pushed + '/' + pushes + ' pushed clear, ' + stillIn + ' overlaps handed back');
  // Visibility: a sight line through a wall is blocked, one inside the room is not.
  let blocked = 0, open = 0, tries = 0;
  for (const s of plan.segs.slice(0, 12)) {
    const mx = 9 * 16 + (s.ax + s.bx) / 2, mz = 8 * 16 + (s.az + s.bz) / 2;
    const dx = s.bx - s.ax, dz = s.bz - s.az, len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    const ax = mx + nx * 1.2, az = mz + nz * 1.2, bx = mx - nx * 1.2, bz = mz - nz * 1.2;
    tries++;
    if (!L.visible3(ax, 1.2, az, bx, 1.2, bz)) blocked++;
    if (L.visible3(ax, 1.2, az, mx + nx * 0.5, 1.2, mz + nz * 0.5)) open++;
  }
  ok('visible3 sees through the room but not through a contour wall', tries > 0 && blocked >= tries - 1,
    blocked + '/' + tries + ' blocked, ' + open + '/' + tries + ' short sight lines clear');
  let segBlocked = 0, segTry = 0;
  for (const s of plan.segs.slice(0, 12)) {
    const mx = 9 * 16 + (s.ax + s.bx) / 2, mz = 8 * 16 + (s.az + s.bz) / 2;
    const dx = s.bx - s.ax, dz = s.bz - s.az, len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    segTry++;
    if (L.segBlocks(mx + nx * 1.2, 1.4, mz + nz * 1.2, mx - nx * 1.2, 1.4, mz - nz * 1.2)) segBlocked++;
  }
  ok('the decal/DOM sight test (segBlocks) honours the same walls', segTry > 0 && segBlocked >= segTry - 1,
    segBlocked + '/' + segTry + ' blocked');
}

/* ---------- REACH ---------- */
section('REACH  the body fits every room, forward and back, on a 0.1 m grid');
{
  const REGIONS = [[6, 7], [9, 8], [5, 4], [12, 4], [-3, 5], [10, 9]];
  // Deep sill-wall masses and shifted blind bays have previously hidden isolated
  // body space from the coarser generator raster.
  REGIONS.push([8, 8], [9, 5], [10, 12], [11, 14], [14, 7], [16, 15]);
  let layouts = 0, traps = 0, bigTrap = 0, noStart = 0, returnRun = 0, worst = 0;
  let doorBad = 0, doorN = 0, borderBad = 0, borderN = 0;
  for (const seed of SEEDS) {
    const sys = Q.create({ seed });
    for (const [cx, cz] of REGIONS) {
      const r = sys.prepare(cx, cz, 0);
      if (!r) continue;
      for (let k = 0; k < r.K; k++) {
        r.lastK = k;
        const L = sys.layout(r.id);
        layouts++;
        const reach = checkReachability(L);
        noStart += reach.noStart;
        traps += reach.traps;
        bigTrap += reach.traps > 0;
        worst = Math.max(worst, reach.worst);
        returnRun += reach.returnBad || 0;
        // a plan door is a passable gap: its cell centre clears the body with margin
        for (const d of L.doors) {
          doorN++;
          const cxp = d.lx + 0.5, czp = d.lz + 0.5;
          let near = Infinity;
          for (const s of L.segs) {
            const ex = s.bx - s.ax, ez = s.bz - s.az, l2 = ex * ex + ez * ez;
            let t = l2 > 1e-18 ? ((cxp - s.ax) * ex + (czp - s.az) * ez) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            near = Math.min(near, Math.hypot(cxp - (s.ax + ex * t), czp - (s.az + ez * t)));
          }
          if (near < 0.35 || !reach.seen[reachIndex(cxp, czp)]) doorBad++;
        }
        // A contour never crosses the seam plane; only seam walls and their links touch cell
        // 0/15, and a non-seam piece does not sit inside a doorway cell.
        for (const s of L.segs) {
          if (s.seam || s.chamfer) continue;
          // A wall stands in a threshold only if it is inside the 0.55 m band along the chunk
          // border (the seam wall's own thickness and its jamb caps live there and are
          // flagged `link`); a contour that runs parallel 0.9 m in is ordinary room wall.
          const mxp = (s.ax + s.bx) / 2, mzp = (s.az + s.bz) / 2;
          const edge = Math.min(mxp, 16 - mxp, mzp, 16 - mzp);
          if (edge < 0.55) {
            borderN++;
            if (!s.link) borderBad++;
          }
        }
      }
    }
  }
  ok('every plan has a free start behind a border opening', noStart === 0, noStart + ' of ' + layouts + ' without a start node');
  ok('no room is cut off: forward reachability covers every free area', traps === 0 && bigTrap === 0,
    traps + ' trapped regions over 0.75 m2 in ' + layouts + ' layouts, largest ' + worst.toFixed(2) + ' m2');
  ok('the return flood reaches exactly the same body space', returnRun === 0,
    returnRun + ' differing floods');
  ok('every plan door is a real passable gap', doorBad === 0,
    doorN + ' doors, ' + doorBad + ' with < 0.35 m clearance around the cell centre');
  ok('no wall piece stands in a border threshold', borderBad === 0, borderN + ' throat cells, ' + borderBad + ' blocked');
}


/* ---------- BOUNDARY ---------- */
section('BOUNDARY  every clipped face is owned and every plan is complete');
{
  const REG = [[-7, 0], [5, 4], [8, 5], [9, 8], [12, 4], [10, 9], [-3, 5], [-5, 4]];
  let faces = 0, caps = 0, invalid = 0, attribution = 0, edgeAligned = 0, minWall = Infinity, minWallAt = '';
  for (const temperature of [1, 2.5]) for (const seed of [20261109, 1, 42]) {
    const sys = Q.create({ seed, temperature });
    for (const [cx, cz] of REG) {
      const r = sys.prepare(cx, cz, 0);
      for (let k = 0; k < r.K; k++) {
        r.lastK = k;
        const L = sys.layout(r.id);
        for (const s of L.segs) {
          faces++;
          const bounded = s.y0 !== undefined && s.y0 !== -1, h = bounded ? s.y1 - s.y0 : 0;
          const cap = bounded && h === 0, xShift = (s.kx || 0) * (cap ? 1 : h), zShift = (s.kz || 0) * (cap ? 1 : h);
          if (cap) caps++;
          if (!(s.len > 0) || bounded && (!(h >= 0) || !Number.isFinite(xShift + zShift)) ||
            cap && xShift === 0 && zShift === 0) invalid++;
          const x0 = Math.min(s.ax, s.bx) + Math.min(0, xShift), x1 = Math.max(s.ax, s.bx) + Math.max(0, xShift);
          const z0 = Math.min(s.az, s.bz) + Math.min(0, zShift), z1 = Math.max(s.az, s.bz) + Math.max(0, zShift);
          const x = Math.floor((x0 + x1) / 2), z = Math.floor((z0 + z1) / 2);
          if (x < 0 || z < 0 || x >= 16 || z >= 16 || s.cells.length !== 1 || s.cells[0] !== z * 16 + x ||
            x0 < x - 1e-9 || x1 > x + 1 + 1e-9 || z0 < z - 1e-9 || z1 > z + 1 + 1e-9) attribution++;
          // A vertical face must sit off the DDA grid plane; a coping cap can
          // legitimately have an edge on it because its footprint has area.
          if (!cap && (x0 === x1 && Number.isInteger(x0) || z0 === z1 && Number.isInteger(z0))) edgeAligned++;
        }
        if (L.wallLen < minWall) { minWall = L.wallLen; minWallAt = `${seed} ${cx},${cz} k${k}`; }
      }
    }
  }
  ok('all clipped faces and horizontal caps have a finite, nonempty footprint',
    invalid === 0 && caps > 0, `${faces} faces, ${caps} caps, ${invalid} invalid`);
  ok('faces fit their own cells and vertical faces avoid DDA grid planes',
    attribution === 0 && edgeAligned === 0, `${attribution} ownership errors, ${edgeAligned} grid-plane faces`);
  ok('no plan is a stub', minWall >= 12, 'shortest plan ' + minWall.toFixed(1) + ' m at ' + minWallAt);
}

/* ---------- MATH ---------- */
section('MATH  Hermitian H, orthonormal basis, unitary evolution');
{
  let maxOrth = 0, maxNorm = 0, minEig = 0, maxAsym = 0, minTrace = 1, maxTrace = 0, minDiag = 1;
  for (const seed of SEEDS) {
    const sys = Q.create({ seed });
    for (let cz = 3; cz <= 7; cz++) for (let cx = 3; cx <= 7; cx++) {
      if (Arch.level0.depthAt(cx, cz) < 3) continue;
      const r = sys.prepare(cx, cz, 0);
      const K = r.K;
      for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) maxAsym = Math.max(maxAsym, Math.abs(r.H[a * K + b] - r.H[b * K + a]));
      for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) {
        let d = 0;
        for (let j = 0; j < K; j++) d += r.eig.V[a * K + j] * r.eig.V[b * K + j];
        if (a === b) d -= 1;
        maxOrth = Math.max(maxOrth, Math.abs(d));
      }
      for (let j = 1; j < K; j++) if (r.eig.eps[j] < r.eig.eps[j - 1]) minEig++;
      const U = Q.unitary(r.eig.eps, r.eig.V, K, 2.5);
      for (let a = 0; a < K; a++) for (let b = 0; b < K; b++) {
        let re = 0, im = 0;
        for (let j = 0; j < K; j++) {
          const xr = U.ur[a * K + j], xi = U.ui[a * K + j];
          const yr = U.ur[b * K + j], yi = -U.ui[b * K + j];
          re += xr * yr - xi * yi;
          im += xr * yi + xi * yr;
        }
        if (a === b) re -= 1;
        maxNorm = Math.max(maxNorm, Math.abs(re), Math.abs(im));
      }
      // a state stays normalised and PSD through a short evolution
      resetRegion(r);
      for (let t = 0; t <= 4000; t += 250) {
        const st = sys.stats(r.id);
        let tr = 0;
        for (let a = 0; a < st.K; a++) tr += st.p[a];
        minTrace = Math.min(minTrace, tr); maxTrace = Math.max(maxTrace, tr);
        for (let a = 0; a < st.K; a++) minDiag = Math.min(minDiag, st.p[a]);
        sys.measure(r, t, null);
      }
    }
  }
  ok('H is exactly real symmetric', maxAsym === 0, 'max |H-H^T| = ' + maxAsym);
  ok('eigenvectors are orthonormal', maxOrth < 1e-12, 'max |V^T V - I| = ' + maxOrth.toExponential(2));
  ok('eigenvalues are sorted', minEig === 0, minEig + ' out of order');
  ok('exp(-iHt) is unitary', maxNorm < 1e-12, 'max |U^T U - I| = ' + maxNorm.toExponential(2));
  ok('state trace stays 1 and probabilities stay non-negative', minTrace > 1 - 1e-9 && maxTrace < 1 + 1e-9 && minDiag >= -1e-12,
    'trace ' + minTrace.toFixed(12) + '..' + maxTrace.toFixed(12) + ', min p ' + minDiag.toExponential(2));

  // The split step (exact H, exact dephasing, first-order splitting) must not depend on dt.
  const coarse = Q.create({ seed: SEED, dt: 2.0 });
  const fine = Q.create({ seed: SEED, dt: 0.25 });
  const rc = plainRegion(coarse, 6, 7), rf = plainRegion(fine, 6, 7);
  coarse.measure(rc.id, 0, null); fine.measure(rf.id, 0, null);
  coarse.log.length = 0; fine.log.length = 0;
  coarse.measure(rc.id, 60000, null); fine.measure(rf.id, 60000, null);
  const pc = coarse.log.find((e) => e.type === 'collapse').p;
  const pf = fine.log.find((e) => e.type === 'collapse').p;
  let tv = 0;
  for (let k = 0; k < pc.length; k++) tv += Math.abs(pc[k] - pf[k]);
  ok('the 2 s step agrees with a 0.25 s step after a minute', tv / 2 < 0.01, 'total variation ' + (tv / 2).toExponential(2));
}

/* ---------- BORN ---------- */
section('BORN  sampling follows the state diagonal');
{
  // A known pure state, re-installed before every draw, so the only variable is the draw.
  const psi = [0.05, 0.15, 0.5, 0.2, 0.08, 0.02];
  const norm = Math.sqrt(psi.reduce((s, v) => s + v * v, 0));
  const amp = psi.map((v) => v / norm);
  const re = new Float64Array(36);
  for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) re[a * 6 + b] = amp[a] * amp[b];
  const sys = Q.create({ seed: SEED });
  const r = plainRegion(sys, 5, 5);
  const N = QUICK ? 300 : 1200;
  const counts = new Array(6).fill(0);
  for (let i = 0; i < N; i++) {
    resetRegion(r);
    setPure(r, re);
    const k = sys.measure(r.id, 0, null);
    counts[k]++;
  }
  const p = amp.map((v) => v * v);
  let chi = 0;
  for (let k = 0; k < 6; k++) chi += (counts[k] - N * p[k]) ** 2 / (N * p[k]);
  // chi-square, 5 dof: 20.5 is the 0.999 quantile
  ok('empirical histogram matches |psi_k|^2', chi < 20.5,
    'chi2(5) = ' + chi.toFixed(1) + ', counts ' + counts.join(','));
  // A collapsed state measured again immediately is certain to repeat.
  let repeats = 0;
  for (let i = 0; i < 300; i++) {
    const c = Q.create({ seed: 7000 + i });
    const rr = c.prepare(6, 6, 0);
    const k1 = c.measure(rr, 0, null);
    const k2 = c.measure(rr, 0, null);
    if (k1 === k2) repeats++;
  }
  ok('an immediate re-measurement repeats the outcome', repeats === 300, repeats + '/300');
}

/* ---------- a scripted walk, reused by REPLAY and VISIBLE ---------- */
function walkScript() {
  const out = [];
  let t = 0;
  const legs = [
    [4, 6, 0, 0], [7, 6, 0, 0], [10, 6, 90, 0], [12, 9, 180, 0],
    [12, 12, 270, 0], [9, 12, 300, -10], [7, 10, 0, 10], [5, 9, 45, 0],
  ];
  for (let rep = 0; rep < 3; rep++) {
    for (const [cx, cz, yaw, pitch] of legs) {
      t += 1700 + rep * 260;
      out.push({ view: CAM(cx * 16 + 8, cz * 16 + 8, yaw, pitch), t });
    }
  }
  return out;
}

function runScript(script) {
  const sys = Q.create({ seed: SEED });
  const frames = [];
  for (const step of script) {
    const res = sys.view(step.view, step.t);
    const hashes = {};
    for (const id of res.observed) {
      const L = sys.layout(id);
      hashes[id] = L ? L.hash : null;
    }
    frames.push({ res, hashes });
  }
  return { sys, frames };
}

/* ---------- REPLAY ---------- */
section('REPLAY  determinism from seed + observation log');
{
  const script = walkScript();
  const a = runScript(script);
  const b = runScript(script);
  const la = JSON.stringify(a.sys.log), lb = JSON.stringify(b.sys.log);
  let frameDiff = 0;
  for (let i = 0; i < script.length; i++) {
    if (JSON.stringify(a.frames[i].hashes) !== JSON.stringify(b.frames[i].hashes)) frameDiff++;
  }
  ok('two fresh instances produce the same observation log', la === lb, script.length + ' views, ' + la.length + ' B');
  ok('and the same layouts in every frame', frameDiff === 0, frameDiff + ' differing frames');

  const snap = JSON.parse(JSON.stringify(a.sys.serialize()));
  const restored = Q.restore(snap);
  let diff = 0;
  for (const id of Object.keys(snap.regions)) {
    const st1 = a.sys.stats(id), st2 = restored.stats(id);
    if (!st1 || !st2) { diff++; continue; }
    for (let k = 0; k < Math.max(st1.p.length, st2.p.length); k++) {
      if (Math.abs((st1.p[k] || 0) - (st2.p[k] || 0)) > 1e-12) diff++;
    }
    const L1 = a.sys.layout(id), L2 = restored.layout(id);
    if ((L1 && L1.hash) !== (L2 && L2.hash)) diff++;
  }
  ok('serialize/restore reproduces every state and layout', diff === 0, diff + ' mismatches over ' + Object.keys(snap.regions).length + ' regions');

  // a continuation after restore matches the same continuation on the live instance
  const cont = [{ view: CAM(140, 120, 0, 0), t: 90000 }, { view: CAM(200, 160, 90, 0), t: 120000 }];
  const ra = [], rb = [];
  for (const step of cont) {
    ra.push(JSON.stringify(a.sys.view(step.view, step.t).changed));
    rb.push(JSON.stringify(restored.view(step.view, step.t).changed));
  }
  ok('a restored system continues identically', ra.join('|') === rb.join('|'), ra.join(' | '));
}

/* ---------- REMEMBRANCE ---------- */
section('REMEMBRANCE  recollections, elapsed absence and path echoes');
{
  const settings = { seed: SEED, observeReach: 0, entangleEvery: 2 ** 32 };
  const sys = Q.create(settings), pristine = Q.create(settings);
  const eye = (cx, cz) => CAM(cx * 16 + 8, cz * 16 + 8, 0);
  const home = eye(9, 8), away = eye(0, 0), id = '9,8';
  sys.view(home, 0);
  const first = sys.layout(id);
  const eigen = pristine.prepare(9, 8, 0), tiers = new Set(), hashes = new Set();
  let canonical = true;
  for (let k = 0; k < eigen.K; k++) {
    eigen.lastK = k;
    const L = pristine.layout(id);
    tiers.add(L.recallTier); hashes.add(L.hash);
    canonical &&= L.area === first.area && L.skeleton === first.skeleton;
  }
  ok('the six modes have one Area and skeleton but distinct recollections',
    canonical && tiers.size === 6 && hashes.size === 6, `${tiers.size} tiers, ${hashes.size} hashes`);
  sys.view(home, 5000);
  ok('a long visible hold leaves the frozen recollection untouched',
    sys.stats(id).recallLoss === 0 && sys.layout(id) === first);
  let quick = true;
  for (const [departure, absence] of [[5100, 300], [5500, 450], [6000, 600]]) {
    sys.view(away, departure); sys.view(home, departure + absence);
    quick &&= sys.stats(id).recallLoss === 0;
  }
  ok('brief Zeno glances never cost recall', quick, '300, 450 and 600 ms absences');
  sys.view(away, 6700);
  sys.view(home, 9200);
  const revisit = sys.layout(id);
  eigen.lastK = revisit.k;
  const base = pristine.layout(id), changed = (a, b) => a.some((v, i) => v !== b[i]);
  ok('exactly 2500 ms thawed raises recall loss and degrades the recollection',
    revisit.recallLoss === 1 && revisit.hash !== base.hash &&
      (changed(revisit.uv, base.uv) || changed(revisit.lamp, base.lamp) || revisit.anomalies.includes('blind-door')),
    `recall ${revisit.recallLoss}, tier ${revisit.recallTier}, ${revisit.anomalies.join(', ')}`);

  let source, bleed, room0;
  for (let cz = 5; cz < 30 && !(bleed && room0); cz++) for (let cx = 7; cx < 35 && !(bleed && room0); cx++) {
    const r = sys.prepare(cx, cz, 10000);
    if (!source && r.area !== 'common' && r.area !== 'service' && r.area !== 'dark') source = r;
    if (!source || r === source || r.area !== 'common') continue;
    // Enter from a known foreign Area each time, rather than planting echo state.
    sys.view(eye(source.cx, source.cz), 10000);
    sys.view(eye(cx, cz), 10001);
    const L = sys.layout(r.id);
    if (!bleed && L.echo?.kind === 'bleed') bleed = L;
    if (!room0 && L.echo?.kind === 'room0') room0 = L;
  }
  ok('a route from a foreign Area recalls it in common and also discovers Room 0',
    bleed?.echo.area === source?.area && bleed?.anomalies.includes('material-split') && room0?.section === 'room0',
    `from ${source?.area ?? 'none'}: bleed ${bleed?.region ?? 'none'}, Room 0 ${room0?.region ?? 'none'}`);

  const snap = JSON.parse(JSON.stringify(sys.serialize())), restored = Q.restore(snap);
  const replay = [id, bleed?.region, room0?.region].every((key) => key &&
    restored.layout(key)?.hash === sys.layout(key)?.hash &&
    JSON.stringify(restored.stats(key).echo) === JSON.stringify(sys.stats(key).echo) &&
    restored.stats(key).recallLoss === sys.stats(key).recallLoss);
  const remembersPath = JSON.stringify(restored.recentMemories) === JSON.stringify(sys.recentMemories) &&
    restored.recentMemories.length > 0 && restored.recentMemories.length <= 3;
  ok('a JSON snapshot restores loss, thaw clock, echoes and the recent path exactly', replay && remembersPath &&
    restored.regions.get(id).lastThawedAt === sys.regions.get(id).lastThawedAt);
}

/* ---------- VISIBLE ---------- */
section('VISIBLE  nothing changes while it is in view');
{
  const script = walkScript();
  const { sys, frames } = runScript(script);
  let changedVisible = 0, movedWhileFrozen = 0, changedFront = 0, missingLayout = 0;
  const prev = new Map();
  for (let i = 0; i < frames.length; i++) {
    const { res, hashes } = frames[i];
    const observed = new Set(res.observed);
    for (const id of res.observed) if (hashes[id] == null) missingLayout++;
    for (const [id, h] of prev) {
      if (!observed.has(id)) continue;
      if (hashes[id] !== h) changedVisible++;           // observed in both, layout moved
    }
    const prevObserved = new Set(prev.keys());
    for (const c of res.changed) {
      if (prevObserved.has(c.id)) changedFront++;        // changed something seen last frame
    }
    prev.clear();
    for (const [id, h] of Object.entries(hashes)) prev.set(id, h);
    void res;
  }
  ok('no region observed in two consecutive frames changes', changedVisible === 0, changedVisible + ' changes');
  ok('no region changes in a frame that already showed it', changedFront === 0, changedFront + ' violations');
  ok('every observed region has a definite layout', missingLayout === 0, missingLayout + ' nulls');

  // a frozen region refuses measurement, and a repeated still is a no-op
  const s2 = Q.create({ seed: SEED });
  const v = s2.view(CAM(140, 110, 0, 0), 0);
  const id = v.observed[0];
  const before = s2.layout(id).hash;
  const refused = s2.measure(id, 5000, null);
  ok('measure() refuses a frozen (visible) region', refused === null && s2.layout(id).hash === before, 'returned ' + refused);
  const v2 = s2.view(CAM(140, 110, 0, 0), 5000);
  ok('a repeated still at the same pose changes nothing', v2.changed.length === 0 && s2.layout(id).hash === before,
    v2.changed.length + ' changes');
  // looking away and back immediately also changes nothing
  s2.view(CAM(140, 110, 180, 0), 5200);
  const v3 = s2.view(CAM(140, 110, 0, 0), 5600);
  const flips = v3.changed.filter((c) => c.id === id && c.k !== s2.layout(id).k);
  ok('a 0.4 s glance back does not re-collapse to a different plan', flips.length === 0,
    v3.changed.length + ' re-measured, ' + flips.length + ' flips');
  void movedWhileFrozen;
}

{
  const sys = Q.create({ seed: SEED });
  const id = '-3,0', inside = CAM(-40, 8, 90, 0), away = CAM(-12, 8, 90, 0);
  const firstWarm = sys.prearm(-3, 0, 0);
  const first = sys.view(inside, 1000);
  ok('first view adopts its prewarmed measurement', firstWarm && first.observed.includes(id) &&
    !first.changed.some((c) => c.id === id) && sys.stats(id).measureCount === 1);

  const left = sys.view(away, 2000);
  const warmedAgain = sys.prearm(-3, 0, 4000);
  const beforeReturn = sys.stats(id).measureCount;
  const returned = sys.view(inside, 8000);
  ok('prewarming a thawed region still permits a fresh return measurement', left.thawed.includes(id) &&
    warmedAgain && beforeReturn === 1 && returned.changed.some((c) => c.id === id) &&
    sys.stats(id).measureCount === 2);
}

/* ---------- ZENO ---------- */
section('ZENO  repeated observation freezes the plan');
{
  const trials = QUICK ? 60 : 200;
  let singleFlips = 0, glanceFlips = 0;
  for (let t = 0; t < trials; t++) {
    const seed = 400003 + t * 29;
    // one absence of 6 s
    {
      const sys = Q.create({ seed });
      const r = sys.prepare(6, 6, 0);
      const k = sys.measure(r, 0, null);
      if (sys.measure(r, 6000, null) !== k) singleFlips++;
    }
    // thirty re-observations inside the same 6 s
    {
      const sys = Q.create({ seed });
      const r = sys.prepare(6, 6, 0);
      const k = sys.measure(r, 0, null);
      let last = k;
      for (let i = 1; i <= 30; i++) last = sys.measure(r, i * 200, null);
      if (last !== k) glanceFlips++;
    }
  }
  ok('rapid glancing changes far less than one absence of the same length',
    glanceFlips < singleFlips * 0.35 + 1, 'glance ' + glanceFlips + '/' + trials + ' vs single ' + singleFlips + '/' + trials);
  // and over a real frustum: two views 0.3 s apart with the same camera
  let frozen = 0;
  for (let t = 0; t < 60; t++) {
    const sys = Q.create({ seed: 9100 + t * 7 });
    const v1 = sys.view(CAM(150, 120, 0, 0), 0);
    const first = sys.layout(v1.observed[0]).hash;
    sys.view(CAM(150, 120, 180, 0), 300);
    sys.view(CAM(150, 120, 0, 0), 600);
    if (sys.layout(v1.observed[0]).hash === first) frozen++;
  }
  ok('the view path holds its plans across a 0.6 s look-away', frozen >= 54, frozen + '/60');
}

/* ---------- ENTANGLE ---------- */
section('ENTANGLE  the twins share an outcome');
{
  const findPair = (sys) => {
    for (const [id, r] of sys.regions) if (r.pair && r.pairSide === 0) return r.pair;
    return null;
  };
  const probe = Q.create({ seed: SEED });
  let pair = null;
  for (let cz = -2; cz <= 10 && !pair; cz++) for (let cx = -2; cx <= 12 && !pair; cx++) {
    if (Arch.level0.depthAt(cx, cz) < 3) continue;
    probe.prepare(cx, cz, 0);
    pair = findPair(probe);
  }
  ok('the seed produces at least one entangled pair', !!pair, pair ? pair.idA + ' <-> ' + pair.idB : 'none');
  if (pair) {
    let same = 0, changedMarginal = 0, nullBefore = 0, trials = QUICK ? 40 : 200;
    const outcomes = [0, 0], expected = [0, 0];
    let used = 0;
    for (let t = 0; t < trials; t++) {
      // Each trial has its own seed, its own pair and its own Hamiltonian. The pair's initial
      // state is always the seeded pure |00> + e^{i phi}|11>, so B must mirror A at t = 0.
      const sys = Q.create({ seed: SEED + t * 7919 });
      let mine = null;
      for (let cz = -2; cz <= 12 && !mine; cz++) for (let cx = -2; cx <= 12 && !mine; cx++) {
        if (Arch.level0.depthAt(cx, cz) < 3) continue;
        sys.prepare(cx, cz, 0);
        mine = findPair(sys);
      }
      if (!mine) continue;
      const a = sys.regions.get(mine.idA), b = sys.regions.get(mine.idB);
      if (!a || !b) continue;
      used++;
      const pB0 = sys.stats(b.id).p.slice();
      const pA = sys.stats(a.id).p.slice();
      const ka = sys.measure(a, 0, null);
      const pB1 = sys.stats(b.id).p.slice();
      if (sys.layout(b.id) === null) nullBefore++;
      const kb = sys.measure(b, 0, null);
      if (ka === kb) same++;
      outcomes[ka]++;
      expected[0] += pA[0]; expected[1] += pA[1];
      if (Math.abs(pB0[0] - pB1[0]) > 0.2) changedMarginal++;
    }
    trials = used;
    let chi = 0;
    for (let k = 0; k < 2; k++) if (expected[k] > 0) chi += (outcomes[k] - expected[k]) ** 2 / expected[k];
    ok('measuring one half fixes the other half at t = 0', same === trials, same + '/' + trials);
    ok('both halves of the correlated state occur', outcomes[0] > trials * 0.05 && outcomes[1] > trials * 0.05 && chi < 13.8,
      'counts ' + outcomes.join('/') + ', expected ' + expected.map((x) => x.toFixed(0)).join('/') + ', chi2(1) ' + chi.toFixed(1));
    ok('measuring A moves B\'s conditional distribution', changedMarginal > trials * 0.3, changedMarginal + '/' + trials);
    ok('B has no displayed layout before it is observed', nullBefore === trials, nullBefore + '/' + trials);
    // decoherence: after 10 minutes the correlation is gone
    let nearUniform = 0, t2 = QUICK ? 20 : 60;
    for (let i = 0; i < t2; i++) {
      const sys = Q.create({ seed: SEED });
      sys.prepare(pair.a.cx, pair.a.cz, 0);
      const a = sys.regions.get(pair.idA), b = sys.regions.get(pair.idB);
      sys.measure(a, 600000, null);
      const p = sys.stats(b.id).p;
      if (Math.abs(p[0] - 0.5) < 0.12) nearUniform++;
    }
    ok('after ten minutes the pair\'s conditional state has decohered', nearUniform > t2 * 0.7, nearUniform + '/' + t2);
  }
}

/* ---------- classical wing untouched ---------- */
section('CORE  the classical wing is not a quantum region');
{
  const sys = Q.create({ seed: SEED });
  let nulls = 0, seen = 0;
  for (let z = 0; z < 32; z += 2) for (let x = 0; x < 48; x += 2) {
    seen++;
    if (sys.planAt(x + 0.5, z + 0.5) === null) nulls++;
  }
  ok('no core or ring cell resolves to a quantum layout', nulls === seen, nulls + '/' + seen);
  const v = sys.view(CAM(5.5, 5.5, 0, 0), 0);
  ok('a camera in Room 0 observes no quantum region', v.observed.length === 0, v.observed.length + ' observed');
  ok('depth() matches the level grammar', Arch.level0.depthAt(1, 0) === 0 && Arch.level0.depthAt(3, 4) === 3 && Arch.level0.depthAt(-4, 4) === 4,
    'core ' + Arch.level0.depthAt(1, 0) + ', deep ' + Arch.level0.depthAt(3, 4) + ', side ' + Arch.level0.depthAt(-4, 4));
}

/* ---------- CONSTRAIN ---------- */
section('CONSTRAIN  a veto is honoured, and the plan stays definite');
{
  const sys = Q.create({ seed: SEED });
  const blocked = 3;
  sys.setConstraint((cx, cz, k) => k !== blocked);
  const r = plainRegion(sys, 5, 5);
  const counts = new Array(6).fill(0);
  for (let i = 0; i < 240; i++) { resetRegion(r); counts[sys.measure(r.id, 0, null)]++; }
  ok('a vetoed eigenlayout is never collapsed into', counts[blocked] === 0, 'counts ' + counts.join(','));
  ok('the remaining eigenlayouts still occur', counts.filter((c) => c > 0).length >= 4, counts.filter((c) => c > 0).length + ' of 5');

  const all = Q.create({ seed: SEED });
  all.setConstraint(() => false);
  const r2 = plainRegion(all, 5, 5);
  const k = all.measure(r2, 0, null);
  const entry = all.log.filter((e) => e.type === 'collapse').pop();
  ok('when everything is vetoed the collapse is forced but still definite', entry.forced === true && all.layout(r2.id) !== null,
    'k ' + k + ', forced ' + entry.forced);

  // determinism with a constraint
  const mk = () => { const s = Q.create({ seed: SEED }); s.setConstraint((cx, cz, kk) => (cx + cz + kk) % 3 !== 0); return s; };
  const a = mk(), b = mk();
  const script = walkScript();
  for (const step of script) { a.view(step.view, step.t); b.view(step.view, step.t); }
  ok('a constraint keeps replay deterministic', JSON.stringify(a.log) === JSON.stringify(b.log), script.length + ' views');
}

/* ---------- PERF ---------- */
section('PERF  model cost');
{
  const t0 = now();
  const sys = Q.create({ seed: SEED });
  let made = 0;
  for (let cz = 3; cz <= 7; cz++) for (let cx = 3; cx <= 7; cx++) { if (sys.prepare(cx, cz, 0)) made++; }
  const prepareMs = now() - t0;

  // Three fresh blocks (cached layouts would make a repeat free) and the median, so one
  // background load spike on a busy box cannot fail or hide the gate.
  const layoutT = [];
  let built = 0;
  for (let block = 0; block < 3; block++) {
    const s = Q.create({ seed: SEED });
    const t1 = now();
    let n = 0;
    for (let cz = 3; cz <= 9; cz++) for (let cx = 3; cx <= 9; cx++) {
      if (Arch.level0.depthAt(cx, cz) < 3) continue;
      const r = s.prepare(cx, cz, 0);
      for (let k = 0; k < 6; k++) { r.lastK = k; s.layout(r.id); n++; }
    }
    layoutT.push((now() - t1) / n);
    built = n;
  }
  layoutT.sort((a, b) => a - b);
  const layoutMs = layoutT[1] * built;

  const r = plainRegion(sys, 10, 10);
  const collapseT = [];
  for (let i = 0; i < 500; i++) {
    resetRegion(r);
    const a = now();
    sys.measure(r, 0, null);
    collapseT.push(now() - a);
  }
  collapseT.sort((a, b) => a - b);

  const long = plainRegion(sys, 11, 11);
  sys.measure(long.id, 0, null);
  const a = now();
  sys.measure(long.id, 600000, null);
  const evolveMs = now() - a;

  const viewT = [];
  for (let i = 0; i < 40; i++) {
    const s = Q.create({ seed: 300 + i });
    const b = now();
    s.view(CAM(9 * 16 + 8, 7 * 16 + 8, (i * 37) % 360, 0), 0);
    viewT.push(now() - b);
  }
  viewT.sort((a, b) => a - b);

  ok('preparing a 5 x 5 window is a small block', prepareMs < 80, made + ' regions in ' + ms(prepareMs));
  // Budget history: v25 measured 3.0 ms here on an idle box. v26 adds the thickness pass
  // (two faces plus caps per centreline piece), the floor field and the squared-distance
  // flood; it is 1.11x the same code with the thickness pass disabled, i.e. ~3.3-3.5 ms
  // idle. This box runs at loadavg 3-4 during the test, where even v25 measures 4.1-4.6 ms,
  // so the gate is 6 ms: still 18 % of a 33 ms frame, and the real entry path is gated
  // separately (integration: prewarmed entry 30.5 ms, camera bake 42.3 ms).
  ok('building a layout stays a small slice of a frame (6 ms budget)', layoutMs / built < 6,
    (built * 3) + ' layouts in 3 blocks, median ' + ms(layoutMs / built) + ' each');
  ok('a collapse is far below a frame', collapseT[250] < 0.5, 'median ' + ms(collapseT[250]) + ', p95 ' + ms(collapseT[475]));
  ok('a ten-minute catch-up stays under 20 ms', evolveMs < 20, ms(evolveMs));
  ok('a 25-region view stays under 12 ms', viewT[20] < 12, 'median ' + ms(viewT[20]) + ', max ' + ms(viewT[39]));

  // A still in an already-collapsed window is the common case: it must be nearly free.
  const sv = Q.create({ seed: SEED });
  sv.view(CAM(9 * 16 + 8, 7 * 16 + 8, 0, 0), 0);
  const repeat = [];
  for (let i = 0; i < 200; i++) {
    const a2 = now();
    sv.view(CAM(9 * 16 + 8, 7 * 16 + 8, 0, 0), 16 + i * 16);
    repeat.push(now() - a2);
  }
  repeat.sort((a, b) => a - b);
  ok('a frozen window costs almost nothing per still', repeat[100] < 1.5, 'median ' + ms(repeat[100]) + ', p95 ' + ms(repeat[190]));
}

/* ---------- result ---------- */
console.log('\n' + (fail ? 'FAILED' : 'PASS') + ': ' + pass + ' passed, ' + fail + ' failed');
if (fail) {
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
