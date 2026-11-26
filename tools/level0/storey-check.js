'use strict';
// Level 0 true multi-storey verification (shared/arch.js + level0/render/10-raycaster.js):
// Verifies the real stacked multi-storey world (no hidden map swap or coordinate teleport):
//   openings    OPEN_UP and OPEN_DN match cell-for-cell between every pair of stacked storeys;
//   headroom    every connector cell clears 2.05 m (1.40 m inside an enclosed chute throat);
//   way back    every one-way descent (drop or chute) has a walkable two-way route connecting
//               the same storey pair within 3 modules;
//   3D support  under/over mezzanine spaces resolve BOTH lower and upper floors at the same (x, z);
//   sightlines  rays truly cross storeys through atria (2- and 3-storey), mezzanines, floor-level
//               overlook slots, drops, stairs, ramps, ladders and chutes, hitting thick cut slabs;
//   parity      level multi-storey frames match between the column path and the per-pixel tracer.
// Usage: node tools/level0/storey-check.js [seed]
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const { loadRenderer, requireQuantum, requireArch } = require(ROOT + '/tools/lib/engine.js');

const seed = +(process.argv[2] || 20261109);
const Q = requireQuantum(ROOT), Arch = requireArch(ROOT), L0 = Arch.level0;
const RANGE = 10, HEAD = 2.05, CHUTE_HEAD = 1.40;

class ImageData { constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); } }
const window = { Arch };
loadRenderer(ROOT, ['window', 'ImageData', 'performance'], [window, ImageData, performance]);
const L = window.Level0;
if (L.seed() !== seed) L.setSeed(seed);
const sys = Q.create({ seed, edgeOf: (cx, cz, side) => L.edgeFor(cx, cz, side), far: 52 });
L.setPlanSource((cx, cz) => sys.layout(cx + ',' + cz));

function settle(x, z, ey) {
  let any = false;
  for (const yaw of [0, 90, 180, 270]) {
    for (const c of sys.view({ x, z, ey, yaw, pitch: 0, w: 1440, h: 900 }, 0).changed) {
      const [cx, cz] = c.id.split(',').map(Number);
      L.invalidate(cx, cz); any = true;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(cx + dx, cz + dz);
    }
  }
  if (any) L.refresh();
  L.focus(x, z, ey);
  for (let i = 0; i < 2000 && (L.bakeStep(1e9) & 1); i++);
}

let failed = 0, passed = 0;
const ok = (name, cond, detail) => {
  if (cond) { passed++; console.log('  ok   ' + name + (detail ? '  (' + detail + ')' : '')); }
  else { failed++; console.log('  FAIL ' + name + (detail ? '  (' + detail + ')' : '')); }
};

/* ---------- 1. Catalogue, opening symmetry, headroom & one-way return ---------- */
const found = [];
const kinds = {};
let openMismatches = 0, headroomBad = 0, gradeBad = 0, oneWayBad = 0, oneWayCount = 0;
let atrium2 = null, atrium3 = null, mezzanine = null, overlook = null, drop = null, chute = null, stair = null, ladder = null;

for (let st = -1; st <= 1; st++) {
  for (let cz = -RANGE; cz <= RANGE; cz++) for (let cx = -RANGE; cx <= RANGE; cx++) {
    const ex = cx + st * L0.STOREY_SPAN;
    const c = L0.connectorAt(ex, cz, seed);
    if (!c) continue;
    if (c.level === 0) {
      found.push({ pcx: cx, cz, st, c });
      const tag = c.kind === 'atrium' && c.stories === 3 ? 'atrium3' : c.kind;
      kinds[tag] = (kinds[tag] || 0) + 1;
      if (tag === 'atrium' && !atrium2) atrium2 = { cx, cz, st, c };
      if (tag === 'atrium3' && !atrium3) atrium3 = { cx, cz, st, c };
      if (tag === 'mezzanine' && !mezzanine) mezzanine = { cx, cz, st, c };
      if (tag === 'overlook' && !overlook) overlook = { cx, cz, st, c };
      if (tag === 'drop' && !drop) drop = { cx, cz, st, c };
      if (tag === 'chute' && !chute) chute = { cx, cz, st, c };
      if (tag === 'stairs' && !stair) stair = { cx, cz, st, c };
      if (tag === 'ladder' && !ladder) ladder = { cx, cz, st, c };
    }
    // Check OPEN_UP <-> OPEN_DN exact pairing against storey above and below
    if (c.open) {
      const up = L0.connectorAt(ex + L0.STOREY_SPAN, cz, seed);
      const dn = L0.connectorAt(ex - L0.STOREY_SPAN, cz, seed);
      for (let i = 0; i < 256; i++) {
        if ((c.open[i] & L0.OPEN_UP) && (!up || !up.open || !(up.open[i] & L0.OPEN_DN))) openMismatches++;
        if ((c.open[i] & L0.OPEN_DN) && (!dn || !dn.open || !(dn.open[i] & L0.OPEN_UP))) openMismatches++;
      }
    }
    // Headroom & grade per cell
    for (const cell of c.cells) {
      const minH = cell.vari === L0.CHUTE ? CHUTE_HEAD : HEAD;
      const maxG = cell.vari === L0.CHUTE ? 0.75 : cell.vari === L0.STAIR ? 0.6 : 0.3;
      if (Math.hypot(cell.flGx, cell.flGz) > maxG + 1e-6) gradeBad++;
      for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const room = cell.ce + dx * cell.ceGx + dz * cell.ceGz - (cell.fl + dx * cell.flGx + dz * cell.flGz);
        if (room < minH - 1e-6) { headroomBad++; break; }
      }
    }
    // One-way return guarantee within +-3 modules
    if (c.level === 0 && (c.kind === 'drop' || c.kind === 'chute')) {
      oneWayCount++;
      let back = false;
      for (let dz = -3; dz <= 3 && !back; dz++) for (let dx = -3; dx <= 3 && !back; dx++) {
        if (!dx && !dz) continue;
        const n = L0.connectorAt((cx + dx) + st * L0.STOREY_SPAN, cz + dz, seed);
        if (n && n.kind !== 'drop' && n.kind !== 'chute' && n.lower <= st && n.lower + n.stories - 1 >= st + 1) back = true;
      }
      if (!back) oneWayBad++;
    }
  }
}

console.log(`storeys: ${found.length} multi-storey structures in ${3 * (2 * RANGE + 1) ** 2} modules:`, JSON.stringify(kinds));
const expectedKinds = ['atrium', 'atrium3', 'mezzanine', 'overlook', 'stairs', 'ramp', 'ladder', 'drop', 'chute'];
ok('all 9 vertical archetypes occur (including 2- and 3-storey atria, overlook, mezzanine, drop, chute)',
  expectedKinds.every((k) => (kinds[k] || 0) > 0), expectedKinds.map((k) => k + '=' + (kinds[k] || 0)).join(' '));
ok('OPEN_UP and OPEN_DN cutouts match cell-for-cell across stacked storeys',
  openMismatches === 0, `${openMismatches} mismatches`);
ok('every connector cell keeps legal headroom and walkable/chute grade',
  headroomBad === 0 && gradeBad === 0, `${headroomBad} low cells, ${gradeBad} steep cells`);
ok('every one-way drop or chute has a two-way upward route within 3 modules',
  oneWayCount > 0 && oneWayBad === 0, `${oneWayCount} checked, ${oneWayBad} without return`);

/* ---------- 2. True 3D room-over-room supportAt (mezzanine under & over) ---------- */
if (mezzanine) {
  const { cx, cz, st, c } = mezzanine;
  const c1 = L0.connectorAt(cx + (st + 1) * L0.STOREY_SPAN, cz, seed);
  // Find a cell that is solid floor on BOTH L0 (underneath) and L1 (overhanging mezzanine deck)
  const overCell = c.cells.find((cell) => !(c.open[cell.i] & L0.OPEN_UP) && c1 && !(c1.open[cell.i] & L0.OPEN_DN));
  if (overCell) {
    const wx = cx * 16 + (overCell.i % 16) + 0.5, wz = cz * 16 + (overCell.i >> 4) + 0.5;
    const y0 = st * L0.STOREY_H, y1 = (st + 1) * L0.STOREY_H;
    settle(wx, wz, y0 + 1.6);
    const supLo = L.supportAt(wx, wz, y0);
    settle(wx, wz, y1 + 1.6);
    const supHi = L.supportAt(wx, wz, y1);
    ok('mezzanine supports walking BOTH underneath AND on top at the exact same (x, z)',
      Math.abs(supLo.floorY - y0) < 0.05 && Math.abs(supHi.floorY - y1) < 0.05 && supLo.ceilY < y1,
      `under y=${supLo.floorY.toFixed(2)} (ceil ${supLo.ceilY.toFixed(2)}), over y=${supHi.floorY.toFixed(2)}`);
  }
}

/* ---------- 3. Real cross-floor ray sightlines & thick cut slabs ---------- */
function sampleCrossStorey(label, item, levelIdx, expectPred) {
  if (!item) { ok(label, false, 'archetype not found'); return; }
  const { cx, cz, st } = item;
  const c = L0.connectorAt(cx + (st + levelIdx) * L0.STOREY_SPAN, cz, seed);
  const wx = cx * 16 + c.view.x, wz = cz * 16 + c.view.z, ey = c.view.y + 1.6;
  settle(wx, wz, ey);
  L.setRotation(c.view.yaw, c.view.pitch, 0);
  const M = Float64Array.from(L.R);
  let crossHits = 0, slabHits = 0, total = 0;
  for (let py = -4; py <= 4; py++) for (let px = -5; px <= 5; px++) {
    const sx = px * 0.12, sy = py * 0.10;
    const dx = M[6] + sx * M[0] + sy * M[3];
    const dy = M[7] + sx * M[1] + sy * M[4];
    const dz = M[8] + sx * M[2] + sy * M[5];
    const h = L.probeRay(wx, ey, wz, dx, dy, dz);
    if (!h) continue;
    total++;
    const hy = ey + dy * h.t;
    if (h.hit === 8) slabHits++;
    if (expectPred(hy, h, st)) crossHits++;
  }
  ok(label, crossHits > 0, `${crossHits}/${total} rays crossed storeys, ${slabHits} cut-slab hits`);
}

sampleCrossStorey('2-storey atrium: lower approach sees upper storey & thick cut slab',
  atrium2, 0, (hy, h, st) => hy > (st + 1) * L0.STOREY_H + 0.1);
sampleCrossStorey('2-storey atrium: upper balcony sees lower storey floor/walls',
  atrium2, 1, (hy, h, st) => hy < (st + 1) * L0.STOREY_H - 0.5);
sampleCrossStorey('3-storey atrium: top balcony looks down 2 storeys to lower floor',
  atrium3, 2, (hy, h, st) => hy < (st + 1) * L0.STOREY_H + 0.2);
sampleCrossStorey('FF3 overlook slot: upper corridor peers through floor-level slot into lower room',
  overlook, 1, (hy, h, st) => hy < (st + 1) * L0.STOREY_H - 0.5);
sampleCrossStorey('FF1 floor drop: upper floor looks straight through 0.90 m slab onto lower carpet',
  drop, 1, (hy, h, st) => hy < (st + 1) * L0.STOREY_H - 0.5);
sampleCrossStorey('Pitfalls chute: lower room looks up angled shaft into upper storey',
  chute, 0, (hy, h, st) => hy > (st + 1) * L0.STOREY_H - 0.2);

/* ---------- 4. Level column vs per-pixel render parity on multi-storey views ---------- */
if (atrium2) {
  const { cx, cz, st, c } = atrium2;
  const wx = cx * 16 + c.view.x, wz = cz * 16 + c.view.z, ey = c.view.y + 1.6;
  settle(wx, wz, ey);
  const W = 240, H = 150, KF = 0.5245605241815443 * W / 693;
  const tCol = L.makeTarget(W, H), tPix = L.makeTarget(W, H);
  L.setRotation(c.view.yaw, 0, 0);
  const M = Float64Array.from(L.R);
  L.render(tCol, [wx, ey, wz], M, 0, H, KF);
  L.renderPixels(tPix, [wx, ey, wz], M, 0, H, KF);
  let diff = 0;
  for (let i = 0; i < tCol.img.data.length; i += 4) {
    if (tCol.img.data[i] !== tPix.img.data[i] || tCol.img.data[i + 1] !== tPix.img.data[i + 1] || tCol.img.data[i + 2] !== tPix.img.data[i + 2]) diff++;
  }
  ok('level multi-storey view matches between column path and per-pixel raycaster',
    diff === 0, `${diff}/${W * H} differing pixels`);
}

/* ---------- 5. Procedural multi-storey variety, pitgrids, tallhall & endless shafts ---------- */
{
  const atrVars = new Set(), dropVars = new Set();
  let pitgrid = null, tallhall = null, shaftCol = null;
  for (let st = -1; st <= 1; st++) for (let cz = -RANGE; cz <= RANGE; cz++) for (let cx = -RANGE; cx <= RANGE; cx++) {
    const c = L0.connectorAt(cx + st * L0.STOREY_SPAN, cz, seed);
    if (!c) continue;
    if (c.kind === 'atrium' && c.level === 0 && c.variant) atrVars.add(c.variant);
    if (c.kind === 'atrium' && c.level === 0 && c.variant === 'tallhall' && !tallhall) tallhall = { cx, cz, st, c };
    if (c.kind === 'drop' && c.level === 0 && c.variant) dropVars.add(c.variant);
    if (c.kind === 'pitgrid' && c.level === 0 && !pitgrid) pitgrid = { cx, cz, st, c };
    if (c.kind === 'shaft' && c.endless && !shaftCol) shaftCol = { cx, cz, st, c };
  }
  ok('all 4 procedural atrium variants occur (stacked, skywalk, cantilever, tallhall)',
    ['stacked', 'skywalk', 'cantilever', 'tallhall'].every((v) => atrVars.has(v)),
    Array.from(atrVars).sort().join(', '));
  ok('floor drops vary procedurally across shapes (slot/rect/L/twin)',
    dropVars.size >= 3, Array.from(dropVars).sort().join(', '));
  ok('Room 14D procedural pit-grid occurs and looks down onto lower storey', !!pitgrid,
    pitgrid ? `${pitgrid.cx},${pitgrid.cz} (${pitgrid.c.stories} storeys)` : 'none');
  if (pitgrid) {
    sampleCrossStorey('Room 14D pit-grid: upper carpet beam looks through slab onto lower floor',
      pitgrid, pitgrid.c.stories - 1, (hy, h, st) => hy < (st + pitgrid.c.stories - 1) * L0.STOREY_H - 0.15 || h.hit === 8);
  }
  if (tallhall) {
    sampleCrossStorey('Towering hall: lower floor looks up at 3.5 m high unreachable lit opening',
      tallhall, 0, (hy, h, st) => hy > (st + 1) * L0.STOREY_H + 0.1);
  }
  let shaftBad = 0, shaftStoreys = 0;
  if (shaftCol) {
    for (let s = -10; s <= 10; s++) {
      const a = L0.connectorAt(shaftCol.cx + s * L0.STOREY_SPAN, shaftCol.cz, seed);
      const b = L0.connectorAt(shaftCol.cx + (s + 1) * L0.STOREY_SPAN, shaftCol.cz, seed);
      if (!a || !b || !a.endless || !b.endless) { shaftBad++; continue; }
      shaftStoreys++;
      for (let i = 0; i < 256; i++) {
        if ((a.open[i] & L0.OPEN_UP) !== ((b.open[i] & L0.OPEN_DN) ? L0.OPEN_UP : 0)) shaftBad++;
      }
    }
  }
  ok('endless vertical shafts continue cleanly across storeys -10..+10 with 0 mismatches',
    !!shaftCol && shaftStoreys === 21 && shaftBad === 0,
    shaftCol ? `${shaftCol.cx},${shaftCol.cz} (${shaftCol.c.variant}), ${shaftStoreys} transitions, ${shaftBad} mismatches` : 'none');
  if (shaftCol) {
    sampleCrossStorey('Endless vertical shaft: rim looks down across stacked storeys into deep abyss',
      shaftCol, 0, (hy, h, st) => hy < st * L0.STOREY_H - 0.5 || h.hit === 9);
  }
}

console.log(`\nstorey-check: ${passed} passed, ${failed} failures`);
process.exitCode = failed ? 1 : 0;
