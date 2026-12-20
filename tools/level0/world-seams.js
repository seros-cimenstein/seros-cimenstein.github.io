#!/usr/bin/env node
/* node tools/level0/world-seams.js [--seed 42 --seeds 10 --size 192] [--fixture]
 * Edge neighbours needn't be equal (a stair riser, drop or wall may sit
 * exactly on a tile edge). Compare both with their independent uncut district
 * spans, then require just the exposed height difference in each direction.
 */
'use strict';

const { TILE, BAND, metres } = require('../../level0/world/01-base.js');
const { regionIndex, districtAt } = require('../../level0/world/02-regions.js');
const S = require('../../level0/world/03-spans.js');
const { bands, run, fail } = require('./world-solid.js');
const H = metres(BAND), EPS = 1e-8;
const same = (a, b) => a === b || Math.abs(a - b) < EPS;
const equal = (a, b) => a.length === b.length && a.every((h, i) => same(h, b[i]));

// Full (unclipped) planes have to survive a band cut, even if only one
// corner of a ramp crosses it. Also catch artificial coincident caps.
function crossing(t, start, end, x, z, y, fromBelow) {
  for (let i = start; i < end; i++) {
    const u = t.planes, f = 6 * t.floor[i], c = 6 * t.ceiling[i];
    const low = S.floor(t, i, metres(x + (u[f + 3] < 0)), metres(z + (u[f + 4] < 0)));
    const high = S.ceiling(t, i, metres(x + (u[c + 3] > 0)), metres(z + (u[c + 4] > 0)));
    if (low < y && y < high) return i;
    if (fromBelow ? high === y && !u[c + 3] && !u[c + 4] : low === y && !u[f + 3] && !u[f + 4]) return -2;
  }
  return -1;
}

function continuous(a, b, x, z, y, ra, rb) {
  let i = ra.start, j = rb.start;
  for (;;) {
    i = crossing(a, i, ra.end, x, z, y, true);
    j = crossing(b, j, rb.end, x, z, y, false);
    if (i < 0 || j < 0) return i < 0 && j < 0 && !(i === -2 && j === -2);
    for (let k = 0; k < 4; k++) {
      const mx = metres(x + (k & 1)), mz = metres(z + (k >> 1));
      if (!same(S.floor(a, i, mx, mz), S.floor(b, j, mx, mz)) || !same(S.ceiling(a, i, mx, mz), S.ceiling(b, j, mx, mz))) return false;
    }
    i++; j++;
  }
}

function profile({ tile, start, end }, x, z, band) {
  const values = [];
  for (let i = start; i < end; i++) {
    const lo = Math.max(H * band, S.floor(tile, i, x, z)), hi = Math.min(H * (band + 1), S.ceiling(tile, i, x, z));
    if (lo < hi) values.push(lo, hi);
  }
  return values;
}

function subtract(a, b) {
  const faces = [];
  for (let i = 0; i < a.length; i += 2) {
    let y = a[i];
    const top = a[i + 1];
    for (let j = 0; j < b.length && y < top; j += 2) {
      if (y < b[j]) faces.push(y, Math.min(top, b[j]));
      y = Math.max(y, b[j + 1]);
    }
    if (y < top) faces.push(y, top);
  }
  return faces;
}

function faces(world, x, z, dx, dz, band) {
  const pieces = [];
  world.faces(x, z, dx, dz, band, (_, i, u, v, a, b, c, d) => pieces.push({ u, v, a, b, c, d }));
  return u => {
    const result = [];
    for (const p of pieces) if (p.u <= u && (u < p.v || u === 1 && p.v === 1)) {
      const s = (u - p.u) / (p.v - p.u), lo = p.a + (p.b - p.a) * s, hi = p.c + (p.d - p.c) * s;
      if (lo < hi) result.push(lo, hi);
    }
    return result;
  };
}

function edge(world, x, z, dx, dz, band) {
  function district(qx, qz) {
    const r = world.region(regionIndex(qx), regionIndex(qz));
    return S.range(world.district(r, districtAt(r, qx, qz), band), qx, qz);
  }
  const a = world.range(x - dx, z - dz, band, {}), b = world.range(x, z, band, {});
  const aa = district(x - dx, z - dz), bb = district(x, z);
  const left = faces(world, x - dx, z - dz, dx, dz, band), right = faces(world, x, z, -dx, -dz, band);
  for (const u of [0, 0.5, 1]) {
    const mx = metres(x + u * dz), mz = metres(z + u * dx);
    const p = profile(aa, mx, mz, band), q = profile(bb, mx, mz, band);
    if (!equal(p, profile(a, mx, mz, band)) || !equal(q, profile(b, mx, mz, band))) return 'tile-cut';
    if (!equal(subtract(p, q), left(u)) || !equal(subtract(q, p), right(u))) return 'wall-face';
  }
}

// Check both declared ends, not a deduplicated, one-sided list. A matching
// pair on paper is insufficient: every q of the opening must actually exist.
function gates(world, source, area, error) {
  const descriptions = new Map(), seen = new Set(), r = {};
  function describe(rx, rz) {
    const id = `${rx},${rz}`;
    if (!descriptions.has(id)) descriptions.set(id, source.describe(world, rx, rz).districts);
    return descriptions.get(id);
  }
  function check(rx, rz, d, g) {
    const { x, z, y, height, width, side } = g;
    if (x < area.x0 || x > area.x1 || z < area.z0 || z > area.z1) return;
    const other = describe(g.rx, g.rz).find(a => a.index === g.district);
    const opposite = (side[0] === '+' ? '-' : '+') + side[1];
    const matches = other?.gates.filter(a => a.rx === rx && a.rz === rz && a.district === d.index && a.x === x && a.z === z
      && a.width === width && a.side === opposite && a.y === y && a.height === height);
    if (matches?.length !== 1 || width <= 0 || width % 2 || height < 1200) return error('gate-pair', x, z, side);
    const key = [x, z, side[1], y].join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const dx = +(side[1] === 'x'), dz = 1 - dx, sign = side[0] === '+' ? 1 : -1;
    for (let i = -width / 2; i < width / 2; i++) for (const j of [-1, 0]) {
      const qx = x + i * dz + j * dx, qz = z + i * dx + j * dz;
      const owner = world.region(regionIndex(qx), regionIndex(qz)), own = (j === -1) === (sign > 0);
      if (owner.rx !== (own ? rx : g.rx) || owner.rz !== (own ? rz : g.rz) ||
        districtAt(owner, qx, qz) !== (own ? d.index : g.district)) return error('gate-owner', qx, qz, side);
      world.range(qx, qz, Math.floor(y / (1000 * H)), r);
      for (const end of [i, i + 1]) {
        const mx = metres(x + end * dz), mz = metres(z + end * dx);
        let open = false;
        for (let k = r.start; k < r.end; k++) {
          if (same(S.floor(r.tile, k, mx, mz), y / 1000) && S.ceiling(r.tile, k, mx, mz) >= (y + height) / 1000 - EPS) open = true;
        }
        if (!open) return error('blocked-gate', qx, qz, side);
      }
    }
  }
  for (let rx = regionIndex(area.x0); rx <= regionIndex(area.x1 - 1); rx++) {
    for (let rz = regionIndex(area.z0); rz <= regionIndex(area.z1 - 1); rz++) {
      for (const d of describe(rx, rz)) for (const g of d.gates) check(rx, rz, d, g);
    }
  }
  return seen.size;
}

function seams(world, { area, source, fixture }) {
  const { x0, x1, z0, z1 } = area, errors = {}, a = {}, b = {};
  let horizontal = 0, vertical = 0;
  function error(kind, x, z, seam) {
    const entry = errors[kind] ??= { count: 0, firstQ: [x, z], seam };
    entry.count++;
  }
  for (let tx = Math.floor(x0 / TILE); tx * TILE < x1; tx++) {
    for (let tz = Math.floor(z0 / TILE); tz * TILE < z1; tz++) {
      const tiles = bands.map(band => world.tile(tx, tz, band));
      for (let x = Math.max(x0, tx * TILE); x < Math.min(x1, (tx + 1) * TILE); x++) {
        for (let z = Math.max(z0, tz * TILE); z < Math.min(z1, (tz + 1) * TILE); z++) {
          for (let i = 1; i < bands.length; i++) {
            S.range(tiles[i - 1], x, z, a); S.range(tiles[i], x, z, b);
            if (!continuous(a.tile, b.tile, x, z, H * bands[i], a, b)) error('band', x, z, bands[i]);
            vertical++;
          }
          for (const dx of [0, 1]) {
            if ((dx ? x : z) % TILE) continue;
            for (const band of bands) {
              const problem = edge(world, x, z, dx, 1 - dx, band);
              if (problem) error(problem, x, z, band);
              horizontal++;
            }
          }
        }
      }
    }
  }
  const count = fixture ? 'n/a' : gates(world, source, area, error);
  if (!horizontal) error('no-tile-edge-in-sample', x0, z0, 'increase --size');
  return { ok: horizontal > 0 && !Object.keys(errors).length,
    line: `${horizontal} tile-edge and ${vertical} band-edge columns; ${count} gate pairs; ${JSON.stringify(errors)}` };
}

if (require.main === module) { try { run(seams); } catch (e) { fail(e); } }
