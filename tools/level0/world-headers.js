#!/usr/bin/env node
/* Inspect the finished spans, including openings with no fitting or join ID.
   Gate on named crossings and paired jambs. --bands diagnoses steps across
   corridor mouths; --mouth diagnoses any step near a single wall end, even
   in open floor. Coordinates here are q, heights m. */
'use strict';
const assert = require('node:assert/strict');
const { parseArgs } = require('node:util');
const S = require('../../level0/world/03-spans.js');
const G = require('../../level0/world/20-generate.js');
const { districtAt } = require('../../level0/world/02-regions.js');
const { STEP_UP, CROUCH_H } = require('../../level0/feel/body.js');
const level = new Set(['wallEnd', 'broad', 'door', 'pair', 'row', 'throat', 'narrowLane', 'dogleg', 'lowSide', 'squeeze']);
const across = axis => axis === 'x' ? 'z' : 'x';
const epsilon = 1e-6;

function inspect(t, openings, owns, report, mouth = false, bands = false) {
  const stride = t.x1 - t.x0, { columns, offsets } = t;
  function air(x, z, y) {
    if (x < t.x0 || x >= t.x1 || z < t.z0 || z >= t.z1) return;
    const k = columns[(z - t.z0) * stride + x - t.x0];
    for (let i = offsets[k]; i < offsets[k + 1]; i++) {
      const floor = S.floor(t, i, (x + .5) / 4, (z + .5) / 4);
      const roof = S.ceiling(t, i, (x + .5) / 4, (z + .5) / 4);
      if (Math.abs(floor - y) <= STEP_UP + epsilon && roof - Math.max(y, floor) >= CROUCH_H - epsilon) return { floor, roof, i };
    }
  }
  const passages = [];
  // Check the entire thickness of each named crossing, not just the
  // middle of the open lane. Include deep doglegs and upper-storey doors.
  for (const { kind, source, axis, rect: r, y } of openings) {
    if (!level.has(kind)) continue;
    const u = across(axis), a = r[axis + '0'], b = r[axis + '1'];
    const low = kind === 'lowSide' || kind === 'squeeze';
    let fault;
    for (let i = r[u + '0']; i < r[u + '1']; i++) {
      const at = j => axis === 'x' ? air(j, i, y / 1000) : air(i, j, y / 1000);
      if (low) {
        const centre = Math.floor((a + b) / 2);
        const passage = at(centre);
        for (let k = centre - 4; k < centre + 4; k++) {
          const cut = at(k);
          if (!cut || !passage || cut.roof !== passage.roof || cut.roof - cut.floor > 1.5 + epsilon) {
            fault = { i, k, passage: passage?.roof, roof: cut?.roof };
          }
        }
        continue;
      }
      const near = at(a - 1), far = at(b);
      if (!near || !far) continue;
      const head = Math.min(near.roof, far.roof);
      for (let k = a; k < b; k++) {
        const cut = at(k);
        if (cut && cut.roof + epsilon < head) fault = { i, k, head, roof: cut.roof };
      }
    }
    if (low && !fault) passages.push({ axis, r, y: y / 1000 });
    report(source || kind, axis, r.x0, r.z0, fault);
  }
  // Independently find openings in a continuous wall. Across a real
  // jamb both faces are closed for the thickness of a wall (two q),
  // while the outside face has air. Look in both directions on each axis.
  function face(x, z, axis, sign) {
    const dx = axis === 'x' ? sign : 0, dz = axis === 'z' ? sign : 0;
    const u = across(axis), step = axis === 'x' ? stride : 1, along = dx + stride * dz;
    const at = (z - t.z0) * stride + x - t.x0;
    if (columns[at - step + along] || !columns[at - step - along]) return;
    const max = t[u + '1'] - (axis === 'x' ? z : x);
    let width = 1;
    while (width < max && columns[at + step * width]) width++;
    const end = at + step * width;
    if (width < 3 || width === max || columns[end + along] || !columns[end - along]) return;
    // Two isolated corners do not make an opening. Require two solid
    // shoulders at least half a metre wide and an uninterrupted apron
    // in front of the whole face, right up to both jambs.
    if (columns[at - 2 * step] || columns[end + step]) return;
    for (let i = 0; i < width; i++) {
      if (!columns[at + i * step - along] || !columns[at + i * step + along]) return;
    }
    let fault, crossed = false;
    for (let i = 0; i < width; i++) {
      const a = x + (axis === 'z' ? i : 0), b = z + (axis === 'x' ? i : 0);
      const k = columns[at + step * i];
      if (!owns(a, b)) continue;
      for (let j = offsets[k]; j < offsets[k + 1]; j++) {
        const floor = S.floor(t, j, (a + .5) / 4, (b + .5) / 4);
        const roof = S.ceiling(t, j, (a + .5) / 4, (b + .5) / 4);
        if (roof - floor < CROUCH_H || !Number.isFinite(floor)) continue;
        const outside = air(a - dx, b - dz, floor), inside = air(a + dx, b + dz, floor);
        if (!outside || !inside) continue;
        crossed = true;
        const xx = (a + (1 - dx) / 2) / 4, zz = (b + (1 - dz) / 2) / 4;
        const head = S.ceiling(t, outside.i, xx, zz), edge = S.ceiling(t, j, xx, zz);
        if (Math.abs(head - edge) > epsilon) fault = { a, b, sign, head, edge, floor };
      }
    }
    if (!crossed) return;
    const join = openings.find(j => j.axis === axis && level.has(j.kind) &&
      x >= j.rect.x0 - 1 && z >= j.rect.z0 - 1 && x <= j.rect.x1 && z <= j.rect.z1);
    report(join?.source || join?.kind || 'wall', axis, x, z, fault);
  }
  // Find a jamb on *either* side of the walk, on each storey. Require
  // 0.5 m of wall in both directions, not a stair edge or a corner of a
  // floor opening. Trace a body-wide path (3 q) alongside that shoulder
  // and through the face, including both sides of the wall plane.
  function jamb(x, z, axis, side, sign) {
    const dx = axis === 'x' ? sign : 0, dz = axis === 'z' ? sign : 0;
    const ux = axis === 'z' ? side : 0, uz = axis === 'x' ? side : 0;
    const index = (u, v) => (z + u * uz + v * dz - t.z0) * stride + x + u * ux + v * dx - t.x0;
    const at = (u, v, y) => air(x + u * ux + v * dx, z + u * uz + v * dz, y);
    const flat = i => !t.planes[6 * t.ceiling[i] + 3] && !t.planes[6 * t.ceiling[i] + 4];
    function wall(u, v, y) {
      const a = x + u * ux + v * dx, b = z + u * uz + v * dz;
      if (a < t.x0 || a >= t.x1 || b < t.z0 || b >= t.z1) return false;
      const k = columns[index(u, v)];
      for (let i = offsets[k]; i < offsets[k + 1]; i++) {
        if (S.floor(t, i, (a + .5) / 4, (b + .5) / 4) < y + CROUCH_H - epsilon &&
          S.ceiling(t, i, (a + .5) / 4, (b + .5) / 4) > y + STEP_UP + epsilon) return false;
      }
      return true;
    }
    // The walk goes from the room (-v) into the lane (+v). The
    // opposite shoulder can be a staggered wall or the edge of a deck;
    // look up to 2 m along the passage to measure its actual clear width.
    function corridor(y) {
      let width = 0, inset = 0;
      for (; inset <= 8; inset++) {
        if (!wall(-1, inset, y)) return;
        width = 0;
        while (width <= 16 && at(width, inset, y)) width++;
        if (width <= 16) break;
      }
      if (width < 3 || width > 16) return;
      // Don't turn the corner of a post into a corridor. Two aligned
      // jambs need only the wall thickness; a single end needs a sustained
      // lane. Count a symmetric mouth just once.
      const pair = !inset && wall(width, 0, y) && wall(width, 1, y) && at(width, -1, y);
      if (pair && side < 0) return;
      const depth = inset + (pair ? 2 : 4);
      for (let v = inset; v < depth; v++) {
        if (!wall(-1, v, y) || at(width, v, y)) return;
        for (let u = 0; u < width; u++) if (!at(u, v, y)) return;
      }
      // A metre of open floor beyond both shoulders and in front of
      // the lane distinguishes a room from another stretch of corridor.
      for (let v = -4; v < 0; v++) for (let u = -4; u < width + 4; u++) if (!at(u, v, y)) return;
      // A short recess can look like a door in plan. Require a body-wide
      // route through the band, not just two isolated walkable cells.
      let paths = 0;
      for (let u = 0; u < width; u++) {
        let a = at(u, -4, y), v = -3;
        for (; v < Math.max(4, depth); v++) {
          const b = at(u, v, y);
          if (!b || Math.abs(a.floor - b.floor) > STEP_UP + epsilon ||
            Math.min(a.roof, b.roof) - Math.max(a.floor, b.floor) < CROUCH_H - epsilon) break;
          a = b;
        }
        if (v === Math.max(4, depth)) paths |= 1 << u;
      }
      // Each set bit now marks the start of a 3 q clear path.
      paths &= (paths >> 1) & (paths >> 2);
      if (!paths) return;
      const need = Math.max(3, Math.ceil(width * .75));
      let fault;
      for (let v = -3; v <= 3; v++) {
        let run = 0, head, edge;
        for (let u = 0; u < width; u++) {
          const a = at(u, v - 1, y), b = at(u, v, y);
          if (!a || !b || !flat(a.i) || !flat(b.i) || Math.abs(a.roof - b.roof) < epsilon ||
            Math.abs(a.floor - b.floor) > STEP_UP + epsilon ||
            Math.min(a.roof, b.roof) - Math.max(a.floor, b.floor) < CROUCH_H - epsilon) {
            run = 0;
            continue;
          }
          if (a.roof !== head || b.roof !== edge) run = 0;
          head = a.roof; edge = b.roof;
          if (++run < need) continue;
          const start = u + 1 - run;
          if ((paths >> start) & ((1 << (run - 2)) - 1)) {
            fault ??= { side, sign, floor: y, width, inset, setback: v, u: start, head, edge };
          }
        }
      }
      report('band', axis, x, z, fault);
    }
    const k = columns[index(0, 0)];
    for (let i = offsets[k]; i < offsets[k + 1]; i++) {
      const floor = S.floor(t, i, (x + .5) / 4, (z + .5) / 4);
      if (!Number.isFinite(floor) || !wall(-1, 0, floor) || !wall(-2, 0, floor) ||
        !wall(-1, 1, floor) || !wall(-2, 1, floor) || !at(-1, -1, floor) || !owns(x, z)) continue;
      if (bands) corridor(floor);
      if (!mouth) continue;
      let fault;
      for (const direction of [1, -1]) {
        let last = [0, 1, 2].map(u => at(u, direction > 0 ? -1 : 0, floor));
        if (last.some(a => !a)) break;
        for (let d = 0; d < 4; d++) {
          const v = direction > 0 ? d : -1 - d;
          const next = last.map((a, u) => at(u, v, a.floor));
          if (next.some((a, u) => !a || a.floor > last[u].roof - CROUCH_H + epsilon ||
            Math.abs(a.floor - next[0].floor) > STEP_UP + epsilon)) break;
          for (let u = 0; u < 3; u++) {
            const a = last[u], b = next[u];
            if (!flat(a.i) || !flat(b.i) || Math.abs(a.roof - b.roof) < epsilon) continue;
            // At a right angle the side of a valid low passage also
            // ends at its jamb. Its length was checked along its own axis.
            const along = across(axis), q = (axis === 'x' ? x : z) + (1 - sign) / 2 + direction * sign * d;
            const h = (axis === 'x' ? z : x) + side * u;
            if (Math.min(a.roof, b.roof) - floor <= 1.5 + epsilon && passages.some(p =>
              p.axis === along && Math.abs(floor - p.y) < epsilon && (q === p.r[axis + '0'] || q === p.r[axis + '1']) &&
              h >= p.r[along + '0'] - 4 && h < p.r[along + '1'] + 4)) continue;
            fault ??= { side, sign, floor, setback: direction * d, u, head: a.roof, edge: b.roof };
          }
          last = next;
        }
      }
      report('jamb', axis, x, z, fault);
    }
  }
  for (let z = t.z0 + 1; z < t.z1 - 1; z++) for (let x = t.x0 + 1, k = (z - t.z0) * stride + 1; x < t.x1 - 1; x++, k++) {
    if (!columns[k]) continue;
    if (!columns[k - stride]) { face(x, z, 'x', 1); face(x, z, 'x', -1); }
    if (!columns[k - 1]) { face(x, z, 'z', 1); face(x, z, 'z', -1); }
    if (!mouth && !bands) continue;
    // Only stacks with a different neighbour can border a wall. The
    // shoulder must have air immediately in front of it, too.
    for (const side of [-1, 1]) {
      const a = k - side * stride, b = k - side;
      if (columns[a] !== columns[k]) {
        if (columns[a - 1] && columns[a - 1] !== columns[a]) jamb(x, z, 'x', side, 1);
        if (columns[a + 1] && columns[a + 1] !== columns[a]) jamb(x, z, 'x', side, -1);
      }
      if (columns[b] !== columns[k]) {
        if (columns[b - stride] && columns[b - stride] !== columns[b]) jamb(x, z, 'z', side, 1);
        if (columns[b + stride] && columns[b + stride] !== columns[b]) jamb(x, z, 'z', side, -1);
      }
    }
  }
}

function controls() {
  function model(roof, depth) {
    const b = S.build({ x0: 0, z0: 0, x1: 20, z1: 16 });
    const zone = b.zone({});
    b.carve({ x0: 0, z0: 0, x1: 20, z1: 16 }, 0, 2600, zone);
    b.solid({ x0: 9, z0: 0, x1: 11, z1: 5 });
    b.solid({ x0: 9, z0: 11, x1: 11, z1: 16 });
    b.solid({ x0: 9 - depth, z0: 5, x1: 11 + depth, z1: 11 }, roof);
    let errors = 0;
    const kind = roof < 1700 ? 'lowSide' : 'broad';
    const opening = { kind, rect: { x0: 9, z0: 5, x1: 11, z1: 11 }, axis: 'x', y: 0 };
    inspect(b.pack(), [opening], () => true, (kind, axis, x, z, fault) => { if (fault) errors++; });
    return errors;
  }
  assert(model(2100, 0) > 0);
  assert.equal(model(2600, 0), 0);
  assert(model(1200, 1) > 0);
  assert.equal(model(1200, 4), 0);
  function oneJamb(setback, mouth = true) {
    const b = S.build({ x0: 0, z0: 0, x1: 20, z1: 16 });
    b.carve({ x0: 0, z0: 0, x1: 20, z1: 16 }, 0, 3000, b.zone({}));
    b.solid({ x0: 9, z0: 0, x1: 20, z1: 5 });
    b.solid({ x0: 9 + setback, z0: 0, x1: 20, z1: 16 }, 2000);
    let errors = 0;
    inspect(b.pack(), [], () => true, (kind, axis, x, z, fault) => { if (fault) errors++; }, mouth);
    return errors;
  }
  assert.equal(oneJamb(0, false), 0);
  assert.equal(oneJamb(0), 1);
  assert.equal(oneJamb(3), 1);
  assert.equal(oneJamb(-3), 1);
  assert.equal(oneJamb(4), 0);
  assert.equal(oneJamb(-4), 0);
  console.log('controls: one- and two-jamb headers and short low cut rejected; 1 m setbacks, full height and low passage accepted');
  function lane(setback, kind) {
    const b = S.build({ x0: 0, z0: 0, x1: 32, z1: 32 });
    const zone = b.zone({});
    b.carve({ x0: 0, z0: 0, x1: 32, z1: 32 }, 0, 3000, zone);
    b.solid({ x0: 12, z0: 0, x1: 32, z1: 8 });
    // Open side of the gallery. The edge of its upper walk is the
    // second side of the passage, not a second jamb at the wall end.
    b.solid({ x0: 20, z0: 22, x1: 32, z1: 32 });
    b.carve({ x0: 20, z0: 22, x1: 32, z1: 32 }, -3500, 3000, zone);
    if (kind === 'parallel') b.solid({ x0: 0, z0: 16, x1: 32, z1: 32 }, 2000);
    else b.solid({ x0: 12 + setback, z0: 0, x1: 32, z1: 32 }, kind === 'low' ? 1200 : kind === 'blue' ? 1850 : 2000);
    let errors = 0;
    inspect(b.pack(), [], () => true, (kind, axis, x, z, fault) => {
      if (kind === 'band' && fault) errors++;
    }, false, true);
    return errors;
  }
  assert.equal(lane(0, 'pink'), 1);
  assert.equal(lane(3, 'pink'), 1);
  assert.equal(lane(-3, 'pink'), 1);
  assert.equal(lane(4, 'blue'), 0);
  assert.equal(lane(0, 'parallel'), 0);
  assert.equal(lane(-4, 'low'), 0);
  console.log('bands: pink rejected; blue at 1 m, parallel gallery edge and through low passage accepted');
}

function main() {
  const { values } = parseArgs({ options: { seed: { type: 'string', default: '42' },
    seeds: { type: 'string', default: '10' }, verbose: { type: 'boolean' },
    mouth: { type: 'boolean' }, bands: { type: 'boolean' } } });
  const first = Number(values.seed), seeds = Number(values.seeds);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(seeds) || seeds < 1) throw Error('expected integer seed and positive count');
  controls();
  let errors = 0;
  const totals = { openings: [0, 0] };
  if (values.bands) totals.bands = [0, 0];
  if (values.mouth) totals.jambs = [0, 0];
  // The looks census enters all four neighbours as well as home. Check
  // their whole districts, not just the openings the walkers happened to see.
  const regions = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];
  // Remaining seed-42 world-looks stills: offset bays, runner, white
  // box, service, concourse, pool and pink galleries (blue is in 1,0).
  const stills = [[-2, -2], [0, -2], [-1, 1], [-1, -2], [-1, -1], [3, -4], [-2, 1]];
  for (let n = 0; n < seeds; n++) for (const [rx, rz] of first + n === 42 ? regions.concat(stills) : regions) {
    const seed = first + n, world = G.create(seed), region = world.region(rx, rz);
    const byKind = {};
    let count = 0, failed = 0;
    for (const d of G.describe(world, rx, rz).districts) {
      const t = world.district(region, d.index);
      const openings = [...d.openings];
      for (const s of d.structures) for (const a of s.ports) if (a.walk) {
        const axis = a.side[1], u = across(axis), centre = a[axis] + (a.side[0] === '-' ? 1 : -1);
        const rect = { [axis + '0']: centre - 1, [axis + '1']: centre + 1,
          [u + '0']: a[u] - a.width / 2, [u + '1']: a[u] + a.width / 2 };
        openings.push({ kind: a.height <= 1500 ? 'lowSide' : 'broad', source: s.kind, axis, rect, y: a.y });
      }
      inspect(t, openings, (x, z) => districtAt(region, x, z) === d.index, (kind, axis, x, z, fault) => {
        const tally = kind === 'band' ? totals.bands : kind === 'jamb' ? totals.jambs : totals.openings;
        count++; tally[1]++;
        if (!fault) return;
        failed++; tally[0]++;
        byKind[kind] = (byKind[kind] || 0) + 1;
        if (values.verbose) console.log(`${seed} ${rx},${rz} D${d.index} ${kind} ${axis} ${x},${z} ${JSON.stringify(fault)}`);
      }, values.mouth, values.bands);
    }
    console.log(`${seed} ${rx},${rz} headers ${failed}/${count} ${JSON.stringify(byKind)}`);
    errors += failed;
  }
  for (const [kind, [bad, count]] of Object.entries(totals)) console.log(`${kind}: ${bad}/${count}`);
  console.log(`world-headers ${errors ? 'FAIL' : 'ok'}: ${errors} violations`);
  if (errors) process.exitCode = 1;
}
if (require.main === module) main();
