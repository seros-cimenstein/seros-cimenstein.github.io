#!/usr/bin/env node
/* The eye and the reveal share a 360-degree plan isovist: integrate polar
   sectors to avoid counting a spin as new space. A contour edge is open
   where a radial shadow, not a wall, bounds the visible patch. Test the
   chords between adjacent ray ends at 25 cm spacing, allowing one grid
   cell of error in the wall position. For reveals the limits on visibility
   (nothing past 20 m / a view to 30 m) still test individual rays. The
   eye profile instead uses the longest 0.6 m bundle.
   Open district = the after-sample's support belongs to a district with
   describe().typology === 'openField'. Apply that rule to both metres
   and distinct turns. The non-home comparison drops home exit events
   only, keeping the same exposure denominator. */
'use strict';

const { metres } = require('../../level0/world/01-base.js');
const N = 128, FAR = 96;
const fan = Array.from({ length: N }, (_, i) => {
  const angle = 2 * Math.PI * i / N;
  return [Math.cos(angle), Math.sin(angle)];
});

// Recursive wedges finish in angular order. Their widths are whole units
// of one sixteenth of the base pitch. Find the farthest depth where a
// contiguous run of rays spans a 60 cm chord at its shallowest endpoint.
// A wider run can only decrease this minimum. Include the 360/0 seam.
const circle = 16 * N;
const chord = Float64Array.from({ length: circle / 2 + 1 }, (_, i) => 2 * Math.sin(Math.PI * i / circle));
function bundled(rays) {
  let best = 0;
  for (let i = 0; i < rays.length; i++) {
    let depth = rays[i].r, width = 0;
    for (let j = i; depth > best && width < circle / 2; j++) {
      width += rays[j % rays.length].width;
      depth = Math.min(depth, rays[(j + 1) % rays.length].r);
      if (depth * chord[Math.min(width, circle / 2)] >= 0.6) {
        best = Math.max(best, depth);
        break;
      }
    }
  }
  return best;
}

function map(world, p, eye, edge, observe) {
  const hit = {}, y = p.feet + eye, rays = [];
  let rayLongest = 0, area = 0, perimeter = 0, open = 0;
  function cast(dx, dz) {
    world.ray(p.x, y, p.z, dx, 0, dz, FAR, hit);
    const r = hit.distance;
    rayLongest = Math.max(rayLongest, r);
    if (observe) observe(dx, 0, dz, r, hit.kind);
    return { dx, dz, r, width: 0, x: r * dx, z: r * dz, nx: hit.nx, nz: hit.nz };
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
    a.width = 1 << depth;
    rays.push(a);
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
  const result = { area, longest: bundled(rays), rayLongest };
  if (edge) result.openEdge = perimeter ? open / perimeter : 0;
  return result;
}

function revealed(a, b, counts) {
  const before = a.active, after = b.active;
  const step = Math.hypot(a.x - b.x, a.z - b.z);
  const tests = {
    step: step >= 1 - 1e-6 && step <= 2 + 1e-6,
    ceiling: a.clear >= 2.4 - 1e-6 && a.clear <= 2.8 + 1e-6 && b.clear >= 2.4 - 1e-6 && b.clear <= 2.8 + 1e-6,
    areaBefore: before.area <= 150, edgeOpen: before.openEdge <= 0.15, nearBefore: (before.rayLongest ?? before.longest) <= 20,
    farAfter: (after.rayLongest ?? after.longest) >= 30, ratio: after.area >= 6 * before.area
  };
  // Marginal, not cumulative: a failed early condition cannot hide later ones.
  if (counts) for (const [k, pass] of Object.entries(tests)) counts[k] = (counts[k] || 0) + Number(pass);
  return Object.values(tests).every(Boolean);
}

// Half a normal 3.5 m storey tolerates a sunken/raised landing but not a
// second floor. Anchor clusters at first sight, not at the last repeat.
function sameTurn(a, b) {
  return Math.abs((a.floor ?? a.feet) - (b.floor ?? b.feet)) < 1.75 && Math.hypot(a.x - b.x, a.z - b.z) <= 6;
}

function measure(path, district, home) {
  let openMetres = 0, openReveals = 0, hinted = 0, rawPasses = 0, windows = 0;
  let nonHome = 0, openNonHome = 0;
  const candidates = { pairs: 0 }, places = [];
  const exits = (home?.waysOut || []).filter((g) => g.turn?.turn).map(({ y, turn }) =>
    ({ x: metres(turn.turn.x), z: metres(turn.turn.z), floor: y / 1000 }));
  for (let i = 1; i < path.length; i++) {
    const b = path[i], open = b.typology === 'openField';
    if (open) openMetres += b.distance - path[i - 1].distance;
    let a;
    for (let j = Math.max(0, i - 2); j < i; j++) {
      candidates.pairs++;
      if (!revealed(path[j], b, candidates)) continue;
      windows++;
      a ??= path[j];
    }
    if (!a) continue;
    // Overlapping positive windows on consecutive metres are one pass.
    const place = places.find((v) => sameTurn(v.first, b));
    if (!place || place.last < i - 1) {
      rawPasses++;
      b.rawReveal = true;
    }
    if (place) { place.last = i; continue; }
    places.push({ first: b, last: i });
    b.reveal = true;
    b.revealFrom = a.distance;
    b.homeExit = exits.some((exit) => sameTurn(exit, b));
    if (open) openReveals++;
    if (!b.homeExit) { nonHome++; if (open) openNonHome++; }
    // Intent can only tag an already measured event. No node, no hint.
    b.hinted = [a, b].some((p) => district(p)?.graph.nodes.some((n) => n.role === 'reveal' && n.hint &&
      Math.hypot(metres(n.x) - p.x, metres(n.z) - p.z) <= 2));
    if (b.hinted) hinted++;
  }
  return { openMetres, openReveals, count: places.length, hinted, candidates, rawPasses, windows, nonHome, openNonHome };
}

function summary(rows) {
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  const open = sum('openMetres'), n = sum('openReveals'), total = sum('count'), hints = sum('hinted');
  const ok = open > 0 && n * 120 >= open && hints * 5 <= total;
  const counts = {};
  for (const r of rows) for (const [k, value] of Object.entries(r.candidates || {})) counts[k] = (counts[k] || 0) + value;
  const detail = Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ');
  const rate = (k) => `${k} in ${open.toFixed(0)} m (${k ? (open / k).toFixed(1) + ' m/reveal' : 'none'})`;
  return { ok, text: `open ${rate(n)}, distinct reveals ${total}, hinted ${hints}/${total}, ` +
    `raw passes ${sum('rawPasses')} (${sum('windows')} windows); excluding home: ` +
    `open ${rate(sum('openNonHome'))}, distinct ${sum('nonHome')}; independent counts: ${detail}` };
}

function instrumentTests() {
  const small = { area: 21, longest: 10, openEdge: 0.14 };
  const far = { area: 267, longest: 50, openEdge: 0.5 };
  const neither = { ...small, openEdge: 0.4 };
  const sample = (distance, x, active) => ({ distance, x, z: 0, floor: 0, clear: 2.6, active, typology: 'openField' });
  // Only the window ending at metre 3 qualifies, and only at 2 m length.
  const odd = measure([neither, small, neither, far].map((v, i) => sample(i, i, v)), () => null);
  // One-metre windows, three passes through the same place.
  const repeated = Array.from({ length: 6 }, (_, i) => sample(i, i % 2, i % 2 ? far : small));
  const turns = measure(repeated, () => null, { waysOut: [{ y: 0, turn: { turn: { x: 4, z: 0 } } }] });
  const upper = repeated.map(({ distance, x, active }, i) => ({ ...sample(distance, x, active), floor: i >= 4 ? 3.5 : 0 }));
  return [
    [odd.count === 1 && odd.windows === 1 && odd.candidates.pairs === 5, 'odd metre: 1 to 3 m reveal'],
    [turns.count === 1 && turns.rawPasses === 3 && turns.openNonHome === 0 && turns.openReveals === 1,
      `same home turn: ${turns.rawPasses} raw passes, ${turns.count} distinct, ${turns.openNonHome} non-home`],
    [measure(upper, () => null).count === 2, 'stacked turns: two storeys counted separately']
  ];
}

module.exports = { FAR, fan, map, revealed, measure, summary, instrumentTests };
if (require.main === module) require('./world-walker.js').main('reveal');
