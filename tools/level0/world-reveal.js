#!/usr/bin/env node
/* The eye and the reveal share a 360-degree plan isovist: integrate polar
   sectors to avoid counting a spin as new space. A contour edge is open
   where a radial shadow, not a wall, bounds the visible patch. Test the
   chords between adjacent ray ends at 25 cm spacing, allowing one grid
   cell of error in the wall position. Long sightlines are a separate test. */
'use strict';

const { metres } = require('../../level0/world/01-base.js');
const N = 128, FAR = 96;
const fan = Array.from({ length: N }, (_, i) => {
  const angle = 2 * Math.PI * i / N;
  return [Math.cos(angle), Math.sin(angle)];
});

function map(world, p, eye, edge, observe) {
  const hit = {}, y = p.feet + eye;
  let longest = 0, area = 0, perimeter = 0, open = 0;
  function cast(dx, dz) {
    world.ray(p.x, y, p.z, dx, 0, dz, FAR, hit);
    const r = hit.distance;
    longest = Math.max(longest, r);
    if (observe) observe(dx, 0, dz, r);
    return { dx, dz, x: r * dx, z: r * dz, nx: hit.nx, nz: hit.nz };
  }
  function wedge(a, b, depth) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const wall = a.nx && a.nx === b.nx && Math.abs(dx) < 1e-6 || a.nz && a.nz === b.nz && Math.abs(dz) < 1e-6;
    // Refine discontinuities to 0.18 degrees. One lucky ray through a thin
    // gap mustn't get credited with a whole 2.8 degree sector of far floor.
    if (!wall && depth && dx * dx + dz * dz > 0.25 ** 2) {
      const x = a.dx + b.dx, z = a.dz + b.dz, norm = Math.sqrt(x * x + z * z);
      const mid = cast(x / norm, z / norm);
      wedge(a, mid, depth - 1);
      wedge(mid, b, depth - 1);
      return;
    }
    area += (a.x * b.z - a.z * b.x) / 2;
    if (!edge) return;
    const length = Math.sqrt(dx * dx + dz * dz);
    perimeter += length;
    if (wall) return;
    const n = Math.ceil(length / 0.25);
    for (let i = 0; i < n; i++) {
      const x = a.x + dx * (i + 0.5) / n, z = a.z + dz * (i + 0.5) / n;
      if (world.ray(p.x + x, y, p.z + z, x, 0, z, 0.25, hit).kind === 'none') open += length / n;
    }
  }
  const first = cast(...fan[0]);
  let a = first;
  for (let i = 1; i <= N; i++) {
    const b = i === N ? first : cast(...fan[i]);
    wedge(a, b, 4);
    a = b;
  }
  return edge ? { area, longest, openEdge: perimeter ? open / perimeter : 0 } : { area, longest };
}

function revealed(a, b, counts) {
  const before = a.active, after = b.active;
  const step = Math.hypot(a.x - b.x, a.z - b.z);
  const tests = {
    step: step >= 1 - 1e-6 && step <= 2 + 1e-6,
    ceiling: a.clear >= 2.4 - 1e-6 && a.clear <= 2.8 + 1e-6 && b.clear >= 2.4 - 1e-6 && b.clear <= 2.8 + 1e-6,
    areaBefore: before.area <= 150, edgeOpen: before.openEdge <= 0.15, nearBefore: before.longest <= 20,
    farAfter: after.longest >= 30, ratio: after.area >= 6 * before.area
  };
  // Marginal, not cumulative: a failed early condition cannot hide later ones.
  if (counts) for (const [k, pass] of Object.entries(tests)) counts[k] = (counts[k] || 0) + Number(pass);
  return Object.values(tests).every(Boolean);
}

function measure(path, district) {
  let openMetres = 0, openReveals = 0, count = 0, hinted = 0;
  const candidates = { pairs: Math.floor((path.length - 1) / 2) };
  for (let i = 1; i < path.length; i++) {
    const b = path[i];
    if (b.typology === 'openField') openMetres += b.distance - path[i - 1].distance;
    if (i % 2 || !revealed(path[i - 2], b, candidates)) continue;
    count++;
    if (b.typology === 'openField') openReveals++;
    // Intent can only tag an already measured event. No node, no hint.
    const a = path[i - 2];
    b.reveal = true;
    b.hinted = [a, b].some((p) => district(p)?.graph.nodes.some((n) => n.role === 'reveal' && n.hint &&
      Math.hypot(metres(n.x) - p.x, metres(n.z) - p.z) <= 2));
    if (b.hinted) hinted++;
  }
  return { openMetres, openReveals, count, hinted, candidates };
}

function summary(rows) {
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const open = sum('openMetres'), n = sum('openReveals'), total = sum('count'), hints = sum('hinted');
  const ok = open > 0 && n * 120 >= open && hints * 5 <= total;
  const counts = {};
  for (const r of rows) for (const [k, value] of Object.entries(r.candidates || {})) counts[k] = (counts[k] || 0) + value;
  const detail = Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ');
  return { ok, text: `open ${n} in ${open.toFixed(0)} m (${n ? (open / n).toFixed(1) + ' m/reveal' : 'none'}), ` +
    `all districts ${total}, hinted ${hints}/${total}; independent counts: ${detail}` };
}

module.exports = { FAR, fan, map, revealed, measure, summary };
if (require.main === module) require('./world-walker.js').main('reveal');
