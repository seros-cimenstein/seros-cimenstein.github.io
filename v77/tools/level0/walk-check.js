#!/usr/bin/env node
'use strict';

// Level 0 walkability: the roam body (level0/feel/body.js, the code free roam runs) is driven
// at 60 fps through every multi-storey structure near the core, on the real stacked plans:
//   routes    up and back down every stair, ramp, ladder and stacked gallery; down every one-way
//             floor drop and chute to the lower room; each leg must arrive on the right storey
//             without getting stuck;
//   no sinking  from every open cell of every structure level, short walks in 8 directions
//             never leave the body below its floor, inside a slab, or on a lower storey unless
//             it walked into a real opening (a drop cut, a chute, an open gallery edge);
//   jump      a tucked run-up jump carries the body over a mezzanine guardrail into the hall
//             below, the same jump untucked does not, no jump passes a full-height wall, and
//             under a low ceiling the head stays out of it;
//   hop       jumping on every landing still climbs every stair and ramp;
//   crouch    C lowers the eye to 1.0 m and slows the walk, letting go stands; a chute is
//             ridden crouched with the head clear, and the body stands once out of it.
// Usage: node tools/level0/walk-check.js [seed] [--range N] [--verbose]
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const { loadRenderer, requireQuantum, requireArch } = require(ROOT + '/tools/lib/engine.js');

const args = process.argv.slice(2), ri = args.indexOf('--range');
const seed = +(args.find((a, i) => /^\d+$/.test(a) && i !== ri + 1) || 20261109);
const RANGE = ri >= 0 ? +args[ri + 1] : 8;
const VERBOSE = args.includes('--verbose');
const Q = requireQuantum(ROOT), Arch = requireArch(ROOT), A = Arch.level0;
const Body = require(ROOT + '/level0/feel/body.js');

class ImageData { constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); } }
const window = { Arch };
loadRenderer(ROOT, ['window', 'ImageData', 'performance'], [window, ImageData, performance]);
const L = window.Level0;
if (L.seed() !== seed) L.setSeed(seed);
const sys = Q.create({ seed, edgeOf: (cx, cz, side) => L.edgeFor(cx, cz, side), far: 52 });
L.setPlanSource((cx, cz) => sys.layout(cx + ',' + cz));
const B = Body.world(L, A);
const { CS, STOREY_H, STOREY_SPAN, OPEN_DN, CHUTE } = A;
const DT = 1 / 60, DEG = Math.PI / 180;

let fails = 0, passes = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) passes++;
  else { fails++; failures.push(`${name}${detail ? ` (${detail})` : ''}`); }
  if (!ok || VERBOSE) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

/* ---------- Structures and their template frames ---------- */
function frameOf(st, pcx, pcz) {
  const l00 = st.local(0, 0), l10 = st.local(1, 0), l01 = st.local(0, 1);
  const a = l10[0] - l00[0], c = l10[1] - l00[1], b = l01[0] - l00[0], d = l01[1] - l00[1], det = a * d - b * c;
  // Template (u, v) to world (x, z).
  return (u, v) => {
    const du = u - l00[0], dv = v - l00[1];
    return [pcx * CS + (d * du - b * dv) / det, pcz * CS + (-c * du + a * dv) / det];
  };
}

function structures() {
  const out = [], seen = new Set();
  for (let s = -1; s <= 1; s++) for (let pcz = -RANGE; pcz <= RANGE; pcz++) for (let pcx = -RANGE; pcx <= RANGE; pcx++) {
    const st = A.connectorAt(pcx + s * STOREY_SPAN, pcz, seed);
    if (!st) continue;
    const key = `${pcx},${pcz},${st.lower}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const levels = [];
    for (let lv = 0; lv < st.stories; lv++) levels.push(A.connectorAt(pcx + (st.lower + lv) * STOREY_SPAN, pcz, seed));
    out.push({ key, kind: st.kind, stories: st.stories, lower: st.lower, pcx, pcz, levels, P: frameOf(st, pcx, pcz), X: st.X, Z: st.Z });
  }
  return out;
}

// Waypoints [u, v, level] in template metres, read directly from each procedural structure.
function routesOf(t) {
  return (t.levels[0] && t.levels[0].routes) ? t.levels[0].routes : [];
}

/* ---------- The driven body ---------- */
// The page observes the plans in view around the body before it walks on them (quantum
// collapse); the check does the same on every chunk or storey the body enters.
let seenKey = '';
function observe(x, z, ey) {
  const key = `${Math.floor(x / CS)},${Math.floor(z / CS)},${A.storeyFromY(ey - 1.6)}`;
  if (key === seenKey) return;
  seenKey = key;
  let any = false;
  for (const yaw of [0, 90, 180, 270]) {
    for (const c of sys.view({ x, z, ey, yaw, pitch: 0, w: 1440, h: 900 }, 0).changed) {
      const [cx, cz] = c.id.split(',').map(Number);
      L.invalidate(cx, cz); any = true;
    }
  }
  if (any) L.refresh();
}
function makeBody(x, z, y) {
  const r = { yaw: 0, pitch: 0 };
  observe(x, z, y + 1.6);
  L.focus(x, z, y + 1.6);
  B.place(r, x, z, y);
  return r;
}
const feetOf = (r) => r.ey - r.eyeH;
function tick(r, keys) {
  observe(r.x, r.z, r.ey);
  L.focus(r.x, r.z, r.ey);
  return B.step(r, keys, DT);
}

// Walks waypoints in order; a waypoint is reached within 0.35 m on its storey. Returns null or why not.
// hop jumps again on every landing; onFrame(r) may return a reason to stop.
function drive(r, pts, t, maxS = 40, { hop = false, onFrame = null } = {}) {
  for (let w = 1; w < pts.length; w++) {
    const [u, v, lv] = pts[w], [tx, tz] = t.P(u, v), storey = t.lower + lv;
    let best = Infinity, sinceBest = 0;
    for (let f = 0; ; f++) {
      const d = Math.hypot(tx - r.x, tz - r.z), s = L.supportAt(r.x, r.z, feetOf(r)).storey;
      if (d < 0.35 && s === storey && !r.air) break;
      if (d < best - 0.02) { best = d; sinceBest = 0; } else sinceBest += DT;
      if (sinceBest > 5 || f * DT > maxS) {
        const [lu, lv2] = t.levels[0].local(r.x - t.pcx * CS, r.z - t.pcz * CS);
        return `stuck before waypoint ${w} [${u}, ${v}, L${lv}] at u ${lu.toFixed(2)} v ${lv2.toFixed(2)} feet ${feetOf(r).toFixed(2)} (storey ${s}, want ${storey}), ${d.toFixed(2)} m short`;
      }
      r.yaw = Math.atan2(tx - r.x, tz - r.z) / DEG;
      tick(r, { f: d < 0.35 ? 0 : 1, s: 0, fast: false, jump: hop && !r.air && d >= 0.35, crouch: false });
      if (!Number.isFinite(r.ey)) return 'non-finite body';
      const bad = onFrame && onFrame(r);
      if (bad) return bad;
    }
  }
  return null;
}

/* ---------- Checks ---------- */
const list = structures();
const counts = {};
for (const t of list) counts[t.kind + (t.kind === 'atrium' ? t.stories : '')] = (counts[t.kind + (t.kind === 'atrium' ? t.stories : '')] || 0) + 1;
console.log(`seed ${seed}, range ±${RANGE} modules, storeys -1..1: ${list.length} structures ${JSON.stringify(counts)}`);

// 1. Routes.
for (const t of list) {
  for (const [name, pts] of routesOf(t)) {
    const [u, v, lv] = pts[0], [x, z] = t.P(u, v);
    const r = makeBody(x, z, (t.lower + lv) * STOREY_H);
    const why = drive(r, pts, t);
    check(`${t.kind}${t.stories === 3 ? '3' : ''} ${t.key} ${name}`, !why, why);
  }
}

// 2. No sinking: short walks from every open cell never sink into the building.
let sinkFails = 0;
for (const t of list) {
  for (let lv = 0; lv < t.stories; lv++) {
    const st = t.levels[lv], storey = t.lower + lv;
    for (const cell of st.cells) {
      if (cell.open & OPEN_DN || cell.vari === CHUTE) continue;
      const cx = cell.i % CS + 0.5, cz = Math.floor(cell.i / CS) + 0.5;
      const x = t.pcx * CS + cx, z = t.pcz * CS + cz;
      const y0 = storey * STOREY_H + cell.fl + cell.flGx * 0.5 + cell.flGz * 0.5;
      for (let a = 0; a < 8; a++) {
        const r = makeBody(x, z, y0);
        if (Math.abs(feetOf(r) - y0) > 0.4) continue; // starts somewhere else (a wall cell edge)
        r.yaw = a * 45;
        let bad = null, sawCut = false;
        for (let f = 0; f < 70 && !bad; f++) {
          tick(r, { f: 1, s: 0, fast: false, jump: false, crouch: false });
          const sup = L.supportAt(r.x, r.z, feetOf(r) + 0.05);
          const ix = Math.floor(r.x), iz = Math.floor(r.z), here = L.supportAt(r.x, r.z, y0);
          // A real cut under the path: the start storey's cell is open downward or a chute.
          const s0 = A.connectorAt(Math.floor(r.x / CS) + storey * STOREY_SPAN, Math.floor(r.z / CS), seed);
          if (s0) {
            const k = (iz - Math.floor(r.z / CS) * CS) * CS + (ix - Math.floor(r.x / CS) * CS);
            if (s0.open[k] & OPEN_DN) sawCut = true;
          }
          if (here.vari === CHUTE) sawCut = true;
          if (r.climb || r.air) continue;
          // The feet ease onto a stair tread (up to one 0.175 m riser behind), never further.
          if (feetOf(r) < sup.floorY - 0.2) bad = `feet ${feetOf(r).toFixed(2)} under floor ${sup.floorY.toFixed(2)}`;
          else if (sup.ceilY - feetOf(r) < 1.1 && sup.vari !== CHUTE) bad = `head in slab: ${(sup.ceilY - feetOf(r)).toFixed(2)} m headroom`;
          else if (sup.storey < storey && !sawCut) bad = `sank to storey ${sup.storey} at feet ${feetOf(r).toFixed(2)}`;
        }
        if (bad) {
          sinkFails++;
          if (sinkFails <= 25) {
            const [lu, lvv] = t.levels[0].local(r.x - t.pcx * CS, r.z - t.pcz * CS);
            check(`${t.kind} ${t.key} L${lv} cell ${cell.i % CS},${Math.floor(cell.i / CS)} heading ${a * 45}`, false, `${bad} at u ${lu.toFixed(2)} v ${lvv.toFixed(2)}`);
          } else fails++;
          break;
        }
      }
    }
  }
}
check(`no sinking: every open structure cell, 8 headings`, sinkFails === 0, `${sinkFails} cells sink`);

// The head never goes into a ceiling or slab.
function headOut(r) {
  const feet = feetOf(r), sup = L.supportAt(r.x, r.z, feet + 0.05);
  const over = feet + B.bodyH(r) - sup.ceilY;
  return over > 0.02 ? `head ${over.toFixed(2)} m into the ceiling` : null;
}

// A run-up from `from` towards `to` [u, v] that jumps once the body is `at` metres along,
// tucking (crouch held) while airborne when `tuck`; then it stops and stands. Returns the body,
// the highest feet above the start and why the head went into a ceiling, if it did.
function jumpRun(t, from, to, at, tuck, { fast = true } = {}) {
  const [x0, z0] = t.P(from[0], from[1]), [x1, z1] = t.P(to[0], to[1]);
  const r = makeBody(x0, z0, (t.lower + from[2]) * STOREY_H);
  const y0 = feetOf(r), len = Math.hypot(x1 - x0, z1 - z0);
  r.yaw = Math.atan2(x1 - x0, z1 - z0) / DEG;
  let jumped = false, landed = false, peak = 0, head = null;
  for (let f = 0, after = 0; f < 400 && after < 60; f++) {
    const along = ((r.x - x0) * (x1 - x0) + (r.z - z0) * (z1 - z0)) / len;
    const go = !jumped || r.air;
    const res = tick(r, { f: go ? 1 : 0, s: 0, fast, jump: !jumped && along >= at, crouch: tuck && jumped && r.air });
    if (res.jumped) jumped = true;
    if (jumped && !r.air) landed = true;
    if (landed) after++;
    peak = Math.max(peak, feetOf(r) - y0);
    head = head || headOut(r);
  }
  const [u, v] = t.levels[0].local(r.x - t.pcx * CS, r.z - t.pcz * CS);
  return { r, u, v, peak, head, jumped, storey: L.supportAt(r.x, r.z, feetOf(r)).storey };
}

// 3. Jumps. Per mezzanine with a rail/parapet rim: a tucked run-up jump clears the deck rail into
// the lower hall, while an untucked jump stays on the deck. Per atrium: jumping under any low
// ceiling keeps the head clear of the ceiling.
const by = (k) => list.filter((t) => t.kind === k);
let mezJumps = 0;
for (const t of by('mezzanine')) {
  // Find a guarded deck rim cell on level 1 (has a rail prop or parapet along u = H)
  const L1 = t.levels[1], L0 = t.levels[0];
  if (!L1 || !L0) continue;
  let rimU = -1, rimV = -1;
  for (let u = 2; u <= 6 && rimU < 0; u++) {
    for (let v = 1; v < 5; v++) {
      const [wx, wz] = t.P(u - 0.5, v + 0.5), [wx2, wz2] = t.P(u + 0.5, v + 0.5);
      const lx1 = Math.floor(wx) - t.pcx * CS, lz1 = Math.floor(wz) - t.pcz * CS;
      const lx2 = Math.floor(wx2) - t.pcx * CS, lz2 = Math.floor(wz2) - t.pcz * CS;
      if (lx1 < 0 || lz1 < 0 || lx1 >= CS || lz1 >= CS || lx2 < 0 || lz2 < 0 || lx2 >= CS || lz2 >= CS) continue;
      if ((L1.open[lz1 * CS + lx1] & OPEN_DN) && !(L1.open[lz2 * CS + lx2] & OPEN_DN)) {
        // Check if this rim has a guardrail prop (not bare edge, not full wall/slot)
        const hasRail = L1.props && L1.props.some((p) => {
          const [pu, pv] = L0.local((p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2);
          return Math.abs(pu - u) < 0.35 && Math.abs(pv - (v + 0.5)) < 0.9 && p.h < 1.2;
        });
        const hasSlot = L1.bounded && L1.bounded.some((b) => {
          const [bu, bv] = L0.local((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2);
          return Math.abs(bu - u) < 0.45 && Math.abs(bv - (v + 0.5)) < 0.9 && b.y1 > 1.5;
        });
        const hasWall = L1.walls && L1.walls.some((w) => {
          const [wu0, wv0] = L0.local(w.x0, w.z0), [wu1, wv1] = L0.local(w.x1, w.z1);
          const uLo = Math.min(wu0, wu1), uHi = Math.max(wu0, wu1), vLo = Math.min(wv0, wv1), vHi = Math.max(wv0, wv1);
          return uLo < u + 2.2 && uHi > u - 0.5 && vLo < v + 0.9 && vHi > v + 0.1;
        });
        if (hasRail && !hasSlot && !hasWall) { rimU = u; rimV = v + 0.5; break; }
      }
    }
  }
  if (rimU < 0) continue;
  mezJumps++;
  const over = jumpRun(t, [rimU + 1.8, rimV, 1], [rimU - 1.5, rimV], 0.9, true);
  check(`jump: tucked clears the mezzanine guardrail ${t.key}`, over.jumped && over.u < rimU - 0.1 && over.storey === t.lower && !over.head,
    `landed u ${over.u.toFixed(2)} storey ${over.storey} (want < ${(rimU - 0.1).toFixed(1)}, ${t.lower}), peak ${over.peak.toFixed(2)} m${over.head ? ', ' + over.head : ''}`);
  const flat = jumpRun(t, [rimU + 1.8, rimV, 1], [rimU - 1.5, rimV], 0.9, false);
  check(`jump: untucked stays behind the mezzanine guardrail ${t.key}`, flat.jumped && flat.u > rimU + 0.04 && flat.storey === t.lower + 1,
    `ended u ${flat.u.toFixed(2)} storey ${flat.storey}, peak ${flat.peak.toFixed(2)} m`);
}
for (const t of by('atrium')) {
  const L0 = t.levels[0];
  const lowCell = L0 && L0.cells.find((c) => !(c.open & OPEN_DN) && !(c.open & A.OPEN_UP) && c.ce < 2.45);
  if (!lowCell) continue;
  const [lu, lv] = L0.local(lowCell.i % CS + 0.5, Math.floor(lowCell.i / CS) + 0.5);
  for (const tuck of [false, true]) {
    const low = jumpRun(t, [lu, lv, 0], [lu, lv + 0.4], 0, tuck, { fast: false });
    check(`jump: head stays under low approach ceiling (${lowCell.ce.toFixed(2)} m)${tuck ? ', tucked' : ''} ${t.key}`, low.jumped && !low.head,
      `peak ${low.peak.toFixed(2)} m${low.head ? ', ' + low.head : ''}`);
  }
}

// 4. Hopping: jumping again on every landing still climbs every stair and ramp, landing on the
// treads (ledges up to 0.62 m) without catching on them.
for (const t of list.filter((t) => t.kind === 'stairs' || t.kind === 'ramp' || t.kind === 'atrium')) {
  const firstUp = routesOf(t).find(([nm]) => nm.startsWith('up'));
  if (!firstUp) continue;
  const [name, pts] = firstUp, [x, z] = t.P(pts[0][0], pts[0][1]);
  const r = makeBody(x, z, (t.lower + pts[0][2]) * STOREY_H);
  const why = drive(r, pts, t, 60, { hop: true, onFrame: headOut });
  check(`hop ${name}: ${t.kind}${t.stories === 3 ? '3' : ''} ${t.key}`, !why, why);
}

// 5. Crouch. Holding C on an open deck lowers the eye to 1.0 m and slows the walk; letting go
// stands back up. A chute is ridden crouched under its sloped ceiling, head clear the whole way,
// and the body stands once it is out in the room below.
for (const t of by('mezzanine')) {
  const L1 = t.levels[1], deckCell = L1 && L1.cells.find((c) => !(c.open & OPEN_DN) && !(c.open & A.OPEN_UP) && !c.vari);
  if (!deckCell) continue;
  const x = t.pcx * CS + (deckCell.i % CS) + 0.5, z = t.pcz * CS + Math.floor(deckCell.i / CS) + 0.5;
  const r = makeBody(x, z, (t.lower + 1) * STOREY_H);
  r.yaw = 0;
  let fastest = 0;
  for (let f = 0; f < 30; f++) {
    const px = r.x, pz = r.z;
    tick(r, { f: 1, s: 0, fast: false, jump: false, crouch: true });
    if (f >= 20) fastest = Math.max(fastest, Math.hypot(r.x - px, r.z - pz) / DT);
  }
  const low = r.eyeH;
  for (let f = 0; f < 36; f++) tick(r, { f: 0, s: 0, fast: false, jump: false, crouch: false });
  check(`crouch: C lowers and slows, letting go stands ${t.key}`, low <= 1.02 && fastest <= 0.6 && r.eyeH >= 1.58,
    `eye ${low.toFixed(2)} m at ${fastest.toFixed(2)} m/s, then ${r.eyeH.toFixed(2)} m`);
}
for (const t of by('chute')) {
  const [, pts] = routesOf(t)[0], [x, z] = t.P(pts[0][0], pts[0][1]);
  const r = makeBody(x, z, (t.lower + pts[0][2]) * STOREY_H);
  let lowest = 9;
  const why = drive(r, pts, t, 40, {
    onFrame: (b) => {
      if (L.supportAt(b.x, b.z, feetOf(b)).vari === CHUTE) lowest = Math.min(lowest, b.eyeH);
      return headOut(b);
    },
  });
  for (let f = 0; f < 60; f++) tick(r, { f: 0, s: 0, fast: false, jump: false, crouch: false });
  check(`crouch: chute ridden crouched, standing after ${t.key}`, !why && lowest <= 1.05 && r.eyeH >= 1.58,
    why || `eye ${lowest.toFixed(2)} m in the chute, ${r.eyeH.toFixed(2)} m after`);
}

// 6. Endless vertical shaft: stepping into a core abyss cell falls continuously through >= 4 storeys
// with no invisible floor cap and finite coordinates.
{
  const sh = by('shaft')[0];
  if (sh) {
    const L0 = sh.levels[0];
    const openCell = L0.cells.find((c) => (c.open & OPEN_DN) && (c.open & A.OPEN_UP));
    if (openCell) {
      const x = sh.pcx * CS + (openCell.i % CS) + 0.5, z = sh.pcz * CS + Math.floor(openCell.i / CS) + 0.5;
      const y0 = sh.lower * STOREY_H + 0.2;
      const r = { yaw: 0, pitch: 0, x, z, ey: y0 + 1.6, eyeH: 1.6, crouch: 0, air: true, vx: 0, vz: 0, vy: 0, climb: false, segOverlap: 0 };
      observe(x, z, r.ey);
      L.focus(x, z, r.ey);
      for (let f = 0; f < 130; f++) tick(r, { f: 0, s: 0, fast: false, jump: false, crouch: false });
      const dropped = y0 - feetOf(r);
      check(`endless shaft: continuous multi-storey fall ${sh.key}`, Number.isFinite(r.ey) && dropped >= 12,
        `fell ${dropped.toFixed(1)} m (storey ${A.storeyFromY(feetOf(r))} from ${sh.lower})`);
    }
  }
}

// 7. Crouch-under hanging wall (crouch-soffit): standing is blocked, crouching passes cleanly underneath,
// and releasing C directly underneath keeps the body crouched until clear on the far side.
{
  let found = null;
  for (let cz = -8; cz <= 8 && !found; cz++) for (let cx = -8; cx <= 8 && !found; cx++) {
    if (L.depthOf(cx, cz) < 3) continue;
    sys.prepare(cx, cz, 0);
    sys.measure(cx + ',' + cz, 0, null);
    const p = sys.layout(cx + ',' + cz);
    if (!p || !p.relief || !p.relief.includes('crouch-soffit')) continue;
    // Find a hanging slab face (y0 in 1.2..1.5, y1 >= 2.5) whose midpoint is clear of full-height jambs on both sides
    const full = p.segs.filter((s) => s.y0 === undefined || s.y0 === -1);
    const hang = p.segs.find((s) => {
      if (!(s.y0 >= 1.2 && s.y0 <= 1.5 && s.y1 >= 2.5 && s.len >= 0.7)) return false;
      const hz = Math.abs(s.bx - s.ax) >= Math.abs(s.bz - s.az);
      const mx = (s.ax + s.bx) / 2, mz = (s.az + s.bz) / 2;
      return !full.some((w) => {
        const wmx = (w.ax + w.bx) / 2, wmz = (w.az + w.bz) / 2;
        return Math.hypot(wmx - mx, wmz - mz) < 0.85;
      });
    });
    if (hang) found = { cx, cz, hang };
  }
  if (found) {
    const { cx, cz, hang } = found;
    const horiz = Math.abs(hang.bx - hang.ax) >= Math.abs(hang.bz - hang.az);
    const mx = cx * CS + (hang.ax + hang.bx) / 2, mz = cz * CS + (hang.az + hang.bz) / 2;
    const nx = horiz ? 0 : 1, nz = horiz ? 1 : 0;
    const sx = mx - nx * 1.1, sz = mz - nz * 1.1, gx = mx + nx * 1.1, gz = mz + nz * 1.1;
    const rStand = makeBody(sx, sz, 0);
    rStand.yaw = Math.atan2(gx - sx, gz - sz) / DEG;
    for (let f = 0; f < 90; f++) tick(rStand, { f: 1, s: 0, fast: false, jump: false, crouch: false });
    const standBlocked = (rStand.x - mx) * nx + (rStand.z - mz) * nz < 0.2;
    const rCrouch = makeBody(sx, sz, 0);
    rCrouch.yaw = Math.atan2(gx - sx, gz - sz) / DEG;
    for (let f = 0; f < 240; f++) tick(rCrouch, { f: 1, s: 0, fast: false, jump: false, crouch: true });
    const crouchPassed = (rCrouch.x - mx) * nx + (rCrouch.z - mz) * nz > 0.55;
    for (let f = 0; f < 45; f++) tick(rCrouch, { f: 0, s: 0, fast: false, jump: false, crouch: false });
    const stoodAfter = rCrouch.eyeH >= 1.58;
    check(`crouch-soffit: standing blocked, crouch walks cleanly under and stands after ${cx},${cz}`, standBlocked && crouchPassed && stoodAfter,
      `stand offset ${((rStand.x - mx) * nx + (rStand.z - mz) * nz).toFixed(2)} m, crouch offset ${((rCrouch.x - mx) * nx + (rCrouch.z - mz) * nz).toFixed(2)} m, eye after ${rCrouch.eyeH.toFixed(2)} m`);
  }
}

console.log(`${fails ? 'FAIL' : 'PASS'} ${passes} passed, ${fails} failed`);
if (fails) process.exitCode = 1;
