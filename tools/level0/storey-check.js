'use strict';
// Level 0 storeys (shared/arch.js connectorAt): a ramp hall, a stair (straight or dog-leg), a
// ladder room or a pit room (a floor drop) joins two storeys. This proves, for every connector in
// the sampled modules of three storey pairs:
//   footprint   both storeys' renderers hold the same floor, ceiling and solid cells inside it,
//               the lower storey's exactly STOREY_H higher;
//   headroom    every cell clears 2.05 m;
//   way back    a pit room (one way down) has another connector of its pair within 3 modules;
//   seam        for one connector of each kind in four, the move is invisible: from points on
//               it, in eight headings (and up and down in the ladder's shaft and the drop's
//               fall), the two storeys render the same picture: no channel off by more than 4,
//               but for at most 4 pixels a frame of float ties. A doorway, a sealed doorway's
//               panel or light from outside in sight would differ by far more.
// Usage: node tools/level0/storey-check.js [seed]
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const { loadRenderer, requireQuantum, requireArch } = require(ROOT + '/tools/lib/engine.js');

const seed = +(process.argv[2] || 20261109);
const Q = requireQuantum(ROOT), Arch = requireArch(ROOT), L0 = Arch.level0;
const RANGE = 10, SEAM_EVERY = 4, TOL = 4, TIES = 4, HEAD = 2.05;

class ImageData { constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); } }
const window = { Arch };
loadRenderer(ROOT, ['window', 'ImageData', 'performance'], [window, ImageData, performance]);
const L = window.Level0;
if (L.seed() !== seed) L.setSeed(seed);
const sys = Q.create({ seed, edgeOf: (cx, cz, side) => L.edgeFor(cx, cz, side), far: 52 });
L.setPlanSource((cx, cz) => sys.layout(cx + ',' + cz));

// Collapse the plans a camera at (x, z) would see, then bake the window around it.
function settle(x, z) {
  let any = false;
  for (const yaw of [0, 90, 180, 270]) {
    for (const c of sys.view({ x, z, ey: 1.6, yaw, pitch: 0, w: 1440, h: 900 }, 0).changed) {
      const [cx, cz] = c.id.split(',').map(Number);
      L.invalidate(cx, cz); any = true;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(cx + dx, cz + dz);
    }
  }
  if (any) L.refresh();
  L.focus(x, z);
  for (let i = 0; i < 1000 && (L.bakeStep(1e9) & 1); i++);
}
const W = 320, H = 200, KF = 0.5245605241815443 * W / 693;
const target = L.makeTarget(W, H);
function frame(x, ey, z, yaw, pitch) {
  settle(x, z);
  L.setRotation(yaw, pitch, 0);
  const M = Float64Array.from(L.R);
  if (pitch) L.renderPixels(target, [x, ey, z], M, 0, H, KF);
  else L.render(target, [x, ey, z], M, 0, H, KF);
  return Uint8ClampedArray.from(target.img.data);
}
// Module metres of template (u, v), inverted from the stamp's affine local().
function moduleOf(s, u, v) {
  const o = s.local(0, 0), ax = s.local(1, 0), az = s.local(0, 1);
  const a = ax[0] - o[0], b = az[0] - o[0], c = ax[1] - o[1], d = az[1] - o[1], det = a * d - b * c;
  return [(d * (u - o[0]) - b * (v - o[1])) / det, (-c * (u - o[0]) + a * (v - o[1])) / det];
}

let failed = 0, passed = 0;
const fail = (msg) => { failed++; console.log('  FAIL ' + msg); };

// A stamp's floor at module metres (x, z), from its own cell planes.
function stampFloor(s, x, z) {
  const X = Math.floor(x), Z = Math.floor(z), c = s.cells.find((q) => q.i === Z * 16 + X);
  return c.fl + c.flGx * (x - X) + c.flGz * (z - Z);
}
const found = [];
for (let st = -1; st <= 1; st++) {
  for (let cz = -RANGE; cz <= RANGE; cz++) for (let cx = -RANGE; cx <= RANGE; cx++) {
    const ex = cx + st * L0.STOREY_SPAN, c = L0.connectorAt(ex, cz, seed);
    if (c && c.map === 1) found.push({ cx: ex, cz, up: c, lo: L0.connectorAt(ex + c.dcx, cz, seed) });
  }
}
const kinds = {};
for (const f of found) kinds[f.up.kind] = (kinds[f.up.kind] || 0) + 1;
console.log(`storeys: ${found.length} connectors in ${3 * (2 * RANGE + 1) ** 2} modules of storeys 1, 0, -1:`, JSON.stringify(kinds));

const seen = {};
for (const f of found) {
  const { cx, cz, up, lo } = f, tag = `${up.kind} at ${cx},${cz}`;
  let ok = true;
  if (!lo || lo.map !== 2 || lo.kind !== up.kind || lo.ox !== up.ox || lo.oz !== up.oz) { fail(`${tag}: no matching lower stamp`); continue; }

  // Footprint and headroom, through the renderers' own queries.
  const ux = cx * 16, lx = (cx + up.dcx) * 16, z0 = cz * 16;
  settle(ux + 8, z0 + 8); settle(lx + 8, z0 + 8);
  const shared = up.cells.filter((c) => lo.cells.some((d) => d.i === c.i));
  for (const c of shared) {
    for (const [ox, oz] of [[0.25, 0.25], [0.75, 0.75], [0.5, 0.5]]) {
      const x = c.i % 16 + ox, z = Math.floor(c.i / 16) + oz;
      const fu = L.floorAt(ux + x, z0 + z), fl = L.floorAt(lx + x, z0 + z) - L0.STOREY_H;
      const cu = L.ceilAt(ux + x, z0 + z), cl = L.ceilAt(lx + x, z0 + z) - L0.STOREY_H;
      const su = L.isSolid(Math.floor(ux + x), Math.floor(z0 + z)), sl = L.isSolid(Math.floor(lx + x), Math.floor(z0 + z));
      if (Math.abs(fu - fl) > 1e-6 || Math.abs(cu - cl) > 1e-6 || su !== sl) {
        ok = false; fail(`${tag}: cell ${c.i} differs (floor ${fu.toFixed(2)}/${fl.toFixed(2)}, ceiling ${cu.toFixed(2)}/${cl.toFixed(2)}, solid ${su}/${sl})`); break;
      }
    }
    if (!ok) break;
  }
  for (const s of [up, lo]) {
    for (const c of s.cells) {
      if (c.ce - c.fl < HEAD - 1e-9) { ok = false; fail(`${tag}: map ${s.map} cell ${c.i} has ${(c.ce - c.fl).toFixed(2)} m of headroom`); }
    }
  }

  if (up.kind === 'pits') {
    const pcx = cx - L0.storeyOf(cx) * L0.STOREY_SPAN;
    let back = false;
    for (let dz = -3; dz <= 3 && !back; dz++) for (let dx = -3; dx <= 3 && !back; dx++) {
      const n = (dx || dz) && L0.connectorAt(cx + dx, cz + dz, seed);
      back = !!n && n.kind !== 'pits' && n.lower === up.lower;
    }
    if (!back) { ok = false; fail(`${tag} (module ${pcx},${cz}): no other connector of its pair within 3 modules`); }
  }
  if ((seen[up.kind] = (seen[up.kind] || 0) + 1) % SEAM_EVERY === 1) {
    // Points on the move, in the upper storey's frame: eye x, z (module metres) and height. They
    // sit just off the switch line at no round distance from any edge, as a walking body does:
    // an eye a round number of metres from a lamp or tile edge lines pixel centres up exactly on
    // it, and the test would measure float ties, not the seam.
    const pts = [];
    if (up.sw.type === 'line') {
      // Across the switch line (template u = at for axis 0, v = at for axis 1), within its span.
      const [s0, s1] = up.sw.span;
      for (const k of [0.1859, 0.4641, 0.8069]) {
        const a = s0 + (s1 - s0) * k, b = up.sw.at + 0.0313;
        const [x, z] = up.sw.axis === 0 ? moduleOf(up, b, a) : moduleOf(up, a, b);
        pts.push([x, z, stampFloor(up, x, z) + 1.6, [0]]);
      }
    } else if (up.sw.type === 'height') {
      // In the shaft at the foot of the ladder, the eye just under the switch height.
      for (const [u, v] of [[3.3317, 1.6729], [3.5929, 2.3811], [3.4737, 2.0613]]) {
        const [x, z] = moduleOf(up, u, v);
        pts.push([x, z, up.sw.at - 0.1537, [0, 45, -45]]);
      }
    } else {
      // Falling down the drop, the eye just under the switch height, over the hall's first,
      // middle and last cells.
      const hall = up.cells.filter((c) => up.role[c.i] === 3);
      for (const [k, ox, oz] of [[0, 0.3317, 0.6729], [0.5, 0.5929, 0.3811], [1, 0.4737, 0.0613]]) {
        const c = hall[Math.round(k * (hall.length - 1))];
        pts.push([c.i % 16 + ox, Math.floor(c.i / 16) + oz, up.sw.at - 0.1537, [0, 45, -45]]);
      }
    }
    // The walk moves x by 65536 m, so the eye lands a few 1e-12 m off its twin and an edge pixel
    // can round the other way: up to TIES pixels a frame may differ; a crack or a missing face
    // runs to dozens.
    let worst = 0, off = 0, shots = 0, most = 0;
    for (const [x, z, ey, pitches] of pts) {
      for (let k = 0; k < 8; k++) for (const pitch of pitches) {
        const a = frame(ux + x, ey, z0 + z, k * 45, pitch);
        const b = frame(ux + x + up.dcx * 16, ey + L0.STOREY_H, z0 + z, k * 45, pitch);
        let n = 0;
        shots++;
        for (let i = 0; i < a.length; i += 4) {
          const e = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
          if (e > TOL) n++;
          if (e > worst) worst = e;
        }
        off += n; most = Math.max(most, n);
      }
    }
    const what = `${off} pixels differ by more than ${TOL} across ${shots} frame pairs (at most ${most} in one; worst channel ${worst})`;
    if (most > TIES) { ok = false; fail(`${tag}: ${what}`); }
    else console.log(`  ok   ${tag}: seam invisible: ${what}`);
  }
  if (ok) passed++;
}
console.log(`\nstorey-check: ${passed} connectors passed, ${failed} failures`);
process.exitCode = failed ? 1 : 0;
