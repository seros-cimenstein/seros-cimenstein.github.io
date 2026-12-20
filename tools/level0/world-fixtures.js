#!/usr/bin/env node
/* Check the generated building, not catalogue demos. Plan lengths are q,
   boxes/lamps mm, and body/ray queries metres. Work on uncut boxes so a
   tile seam cannot make half a ladder appear detached. */
'use strict';
const { parseArgs } = require('node:util');
const Gen = require('../../level0/world/20-generate.js');
const S = require('../../level0/world/03-spans.js');
const Lights = require('../../level0/world/17-lights.js');
const { FLOOR } = require('../../level0/world/05-kinds.js');
const { districtAt } = require('../../level0/world/02-regions.js');
const BodyWorld = require('../../level0/feel/body-world-spans.js');
const Body = require('../../level0/feel/body.js');
const { BODY_R, CROUCH_H, STEP_UP, WALK_GRADE } = Body;
const DROP = 1.2, EPS = 1e-6;
const close = (a, b) => Math.abs(a - b) < EPS;
const label = p => `${p.kind}@${p.x0},${p.y0},${p.z0}`;
const point = p => ({ x: p.x / 4, z: p.z / 4, y: p.y / 1000 });
const fmt = v => [v.x, v.z, v.y].map(n => n.toFixed(2)).join(',');

function oldParts(t) {
  const list = [], names = ['','door','glass','rail','ladder'];
  for (let i = 0; i < t.parts.length; i += 7) {
    const [kind, x0, y0, z0, x1, y1, z1] = t.parts.subarray(i, i + 7);
    list.push({ kind: names[kind], x0, y0, z0, x1, y1, z1 });
  }
  return list;
}

// Floor and roof are planes. Testing the four corners of each clipped
// cell tests the entire box, including partial columns on a ramp.
function fit(world, p) {
  let attached = false;
  const y = (p.y0 + p.y1) / 2000;
  for (let i = Math.floor(p.x0 / 250); i * 250 < p.x1; i++) {
    for (let j = Math.floor(p.z0 / 250); j * 250 < p.z1; j++) {
      const x0 = Math.max(i * 250, p.x0), x1 = Math.min((i + 1) * 250, p.x1);
      const z0 = Math.max(j * 250, p.z0), z1 = Math.min((j + 1) * 250, p.z1);
      for (const x of [x0, x1]) for (const z of [z0, z1]) {
        const s = world.support(x / 1000, y, z / 1000, 0, {}, i, j);
        if (!s || s.floor * 1000 > p.y0 + EPS || s.ceiling * 1000 < p.y1 - EPS) return { solid: true };
        if (close(s.floor * 1000, p.y0) || close(s.ceiling * 1000, p.y1)) attached = true;
      }
      const x = (x0 + x1) / 2000, z = (z0 + z1) / 2000;
      if (x0 === p.x0 && !world.support(x0 / 1000 - EPS, y, z, 0) ||
          x1 === p.x1 && !world.support(x1 / 1000 + EPS, y, z, 0) ||
          z0 === p.z0 && !world.support(x, y, z0 / 1000 - EPS, 0) ||
          z1 === p.z1 && !world.support(x, y, z1 / 1000 + EPS, 0)) attached = true;
    }
  }
  return { attached };
}

function fittings(world, parts, check) {
  const queue = [], contacts = new Map();
  for (const p of parts) {
    const { solid, attached } = fit(world, p);
    check('solid', !solid, label(p));
    if (attached) queue.push(p);
    contacts.set(p, []);
  }
  // A jamb, pane, or post may be fixed through another fitting. Only
  // positive-area face contact transmits support; a corner does not.
  parts.sort((a, b) => a.x0 - b.x0);
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    for (let j = i + 1; j < parts.length && parts[j].x0 <= p.x1; j++) {
      const q = parts[j];
      const dx = Math.min(p.x1, q.x1) - q.x0;
      const dy = Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0);
      const dz = Math.min(p.z1, q.z1) - Math.max(p.z0, q.z0);
      if (dy < 0 || dz < 0) continue;
      if (dx && dy && dz) check('overlap', false, `${label(p)} / ${label(q)}`);
      else if (dx * dy || dy * dz || dx * dz) { contacts.get(p).push(q); contacts.get(q).push(p); }
    }
  }
  const held = new Set(queue);
  for (const p of queue) for (const q of contacts.get(p)) if (!held.has(q)) { held.add(q); queue.push(q); }
  for (const p of parts) check('attached', held.has(p), label(p));
}

function ladder(world, w, p) {
  const x = (p.x0 + p.x1) / 2000, z = (p.z0 + p.z1) / 2000;
  const bottom = p.y0 / 1000, top = p.y1 / 1000;
  const l = w.ladderHere(x, z, bottom);
  if (!l || !close(l.top, top) || !close(l.bottom, bottom)) return false;
  for (const [offset, y] of [[-0.6, bottom], [0.5, top]]) {
    const a = x + (l.face + offset) * l.nx, b = z + (l.face + offset) * l.nz;
    const s = world.support(a, y, b, 0);
    if (!s || !close(s.floor, y) || s.ceiling - y < CROUCH_H) return false;
  }
  return true;
}

function onGrid(t, l) {
  const { start, end } = S.range(t, Math.floor(l.x / 250), Math.floor(l.z / 250));
  for (let i = start; i < end; i++) {
    if (!close(S.ceiling(t, i, l.x / 1000, l.z / 1000) * 1000, l.y)) continue;
    const k = t.zone[i] * 13, a = t.zones;
    if (l.kind === 'renovation') return true;
    if (l.w === a[k + 1] && l.h === a[k + 2] && !((l.x - l.w / 2 - a[k + 3]) % l.w) &&
        !((l.z - l.h / 2 - a[k + 4]) % l.h)) return true;
  }
  return false;
}

// Compare the actual high and low floor at each quarter-metre lip. Rail
// strips and open flights designate guards. Incidental and intentionally
// open drops are counted separately; *both* still need a walked return.
function guards(t, region, d, parts, check, nav, stats) {
  const rails = parts.filter(p => p.kind === 'rail' || p.kind === 'handrail');
  const deliberate = (d.openings || []).filter(j => j.oneWay || j.unrailed);
  const designated = (d.openings || []).filter(j => j.rail || j.treads?.both ||
    ['bridge','skywalk','balcony','gallery','overlook'].includes(j.kind) && !j.view && !j.unrailed);
  function edge(i, j, x, z, dx, dz) {
    for (let a = t.offsets[i]; a < t.offsets[i + 1]; a++) for (let b = t.offsets[j]; b < t.offsets[j + 1]; b++) {
      const f = S.floor(t, a, x, z), g = S.floor(t, b, x, z), y = Math.max(f, g);
      if (Math.abs(f - g) <= DROP + EPS || y < -28 || y >= 28 ||
          Math.min(S.ceiling(t, a, x, z), S.ceiling(t, b, x, z)) - y < CROUCH_H) continue;
      const nx = dx * Math.sign(f - g), nz = dz * Math.sign(f - g);
      if (districtAt(region, Math.floor(x * 4 + 0.5 * nx), Math.floor(z * 4 + 0.5 * nz)) !== d.index) continue;
      const guarded = rails.some(p => p.y0 <= y * 1000 + 1050 && p.y1 >= y * 1000 + 750 &&
        x * 1000 >= p.x0 - 250 && x * 1000 <= p.x1 + 250 && z * 1000 >= p.z0 - 250 && z * 1000 <= p.z1 + 250);
      const at = (r, u, v) => u >= r.x0 && u < r.x1 && v >= r.z0 && v < r.z1;
      const marked = designated.find(j => {
        if (j.treads) return at(j.treads.rect, x * 4 + 0.5 * nx, z * 4 + 0.5 * nz);
        if (j.kind === 'overlook' && !j.rail) return close(y * 1000, d.overlook?.above) &&
          at(j.rect, x * 4 - 0.5 * nx, z * 4 - 0.5 * nz);
        // A gallery envelope also contains unrelated flights and rooms.
        if (j.kind === 'gallery' && !j.rail && j.rect === d.overlook?.gallery) return false;
        return close(j.y, y * 1000) && at(j.rect, x * 4 + 0.5 * nx, z * 4 + 0.5 * nz);
      });
      const mouth = deliberate.find(j => close(j.y, y * 1000) && at(j.rect, x * 4 - 0.5 * nx, z * 4 - 0.5 * nz));
      const location = `${d.index} ${marked?.kind || mouth?.kind || 'incidental'} x,z,y=${x},${z},${y}`;
      if (marked) check('guards', guarded, location);
      else if (mouth) { if (!guarded) stats.deliberate++; }
      else { stats.incidental++; if (!guarded) stats.open++; }
      if (guarded) continue;
      const low = Math.min(f, g);
      try {
        const outcome = nav.escape(x, z, nx, nz, y, low);
        if (outcome === 'closed') stats.closed++;
        else check('falls', true);
      } catch (e) { check('falls', false, `${location} to ${low}: ${e.message}`); }
    }
  }
  const w = t.x1 - t.x0;
  for (let z = t.z0, k = 0; z < t.z1; z++) for (let x = t.x0; x < t.x1; x++, k++) {
    const a = t.columns[k];
    if (!a) continue;
    if (x > t.x0 && t.columns[k - 1] && a !== t.columns[k - 1]) edge(a, t.columns[k - 1], x / 4, (z + 0.5) / 4, 1, 0);
    if (z > t.z0 && t.columns[k - w] && a !== t.columns[k - w]) edge(a, t.columns[k - w], (x + 0.5) / 4, z / 4, 0, 1);
  }
}

const level = new Set(['wallEnd', 'broad', 'door', 'pair', 'row', 'throat', 'narrowLane', 'dogleg', 'lowSide', 'finish']);
function opening(world, j) {
  const { rect: r, y, height } = j;
  if (!r || !level.has(j.kind) || height < CROUCH_H * 1000) return false;
  // Walkable cuts have air right to the local ceiling, across the entire
  // opening, not a clear centre ray hiding a lintel at the jamb.
  for (let i = r.x0; i < r.x1; i++) for (let k = r.z0; k < r.z1; k++) {
    const s = world.support((i + 0.5) / 4, y / 1000, (k + 0.5) / 4, 0);
    if (!s || !close(s.floor * 1000, y) || !close(s.ceiling * 1000, y + height)) return false;
  }
  return true;
}

function doors(world, w, d, parts, check) {
  const open = new Set();
  for (const j of d.openings) {
    if (j.glass) check('windows', parts.some(p => p.kind === 'glass' && p.join?.id === j.id), `${d.index}/${j.id}`);
    if (!level.has(j.kind)) continue;
    const ok = opening(world, j);
    check('openings', ok, `${d.index}/${j.id} ${j.kind}`);
    if (ok) open.add(j.id);
    if (j.door) {
      check('leaves', parts.filter(p => p.kind === 'door' && p.join?.id === j.id).length === j.door, `${d.index}/${j.id}`);
      const r = j.rect, u = j.axis;
      let clear = true;
      for (let k = r[u+'0']; k < r[u+'1']; k++) {
        const x = u === 'x' ? (k + 0.5) / 4 : (r.x0 + r.x1) / 8;
        const z = u === 'z' ? (k + 0.5) / 4 : (r.z0 + r.z1) / 8;
        const moved = w.pushOut(x, z, BODY_R, j.y / 1000, Body.STAND_H, STEP_UP);
        if (moved[2] || !close(moved[0], x) || !close(moved[1], z)) clear = false;
      }
      check('doorways', clear, `${d.index}/${j.id}`);
    }
  }
  for (const p of parts) {
    if (p.kind !== 'door' && p.kind !== 'exit') continue;
    const j = d.openings[p.join?.id];
    const valid = j && open.has(j.id);
    if (p.kind === 'door') check('doors', valid && j.door && p.y0 === j.y && p.y1 === j.y + j.height, label(p));
    else {
      const u = j?.axis === 'x' ? 'z' : 'x', v = j?.axis;
      const centre = k => (p[k + '0'] + p[k + '1']) / 500;
      check('exits', valid && p.y0 >= j.y + 1900 && p.y1 <= j.y + j.height &&
        centre(u) >= j.rect[u + '0'] && centre(u) <= j.rect[u + '1'] &&
        centre(v) >= j.rect[v + '0'] - 4 && centre(v) <= j.rect[v + '1'] + 4, label(p));
    }
  }
}

// Search the actual floor on either side of the named two-way return.
// This only supplies steering waypoints. Success requires the real body
// to descend and walk the whole circuit, with no place() after the start.
function navigation(world, w, d, parts) {
  const solved = new Map(), cache = new Map(), links = new Map(), region = world.region(0, 0);
  const key = (x, z, y) => `${x}:${z}:${Math.round(1000 * y)}`;
  const B = Body.using(w), inside = (x, z) => {
    const r = d.bounds;
    return 4*x >= r.x0 && 4*x < r.x1 && 4*z >= r.z0 && 4*z < r.z1 &&
      districtAt(region, Math.floor(4*x), Math.floor(4*z)) === d.index;
  };
  function floor(x, z, y) {
    if (!inside(x, z)) return;
    const s = w.supportAt(x, z, y);
    if (s.solid || s.slope > WALK_GRADE || Math.abs(s.floorY - y) > STEP_UP + EPS ||
        s.ceilY - s.floorY < CROUCH_H || s.finish === FLOOR.CHUTE) return;
    const id = key(x, z, s.floorY);
    if (!cache.has(id)) {
      const pos = w.pushOut(x, z, BODY_R, s.floorY, CROUCH_H, STEP_UP);
      const ok = !pos[2] && close(pos[0], x) && close(pos[1], z) && !w.ladderHere(x, z, s.floorY);
      cache.set(id, ok ? { x, z, y: s.floorY, id } : null);
    }
    return cache.get(id);
  }
  function nearest(port) {
    const a = point(port);
    for (let k = 0; k <= 16; k++) for (let i = -k; i <= k; i++) for (let j = -k; j <= k; j++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== k) continue;
      const q = floor(a.x + (i + 0.5) / 4, a.z + (j + 0.5) / 4, a.y);
      if (q && close(q.y, a.y)) return q;
    }
    throw Error(`no dry port ${fmt(a)}`);
  }
  // Explicit ladder transitions on the real catch faces, including
  // alternating shaft ladders where there is no ordinary join record.
  for (const part of parts) if (part.kind === 'ladder') {
    const x = (part.x0 + part.x1) / 2000, z = (part.z0 + part.z1) / 2000;
    const l = w.ladderHere(x, z, part.y0 / 1000);
    if (!l) continue;
    const end = (step, y) => floor((Math.floor((x + l.nx * (step + l.face)) * 4) + 0.5) / 4,
      (Math.floor((z + l.nz * (step + l.face)) * 4) + 0.5) / 4, y);
    const a = end(-1.125, l.bottom), b = end(0.625, l.top);
    if (a && b) links.set(a.id, b);
  }
  let r;
  const feet = () => r.ey - r.eyeH;
  function startAt(start) {
    r = B.place({ yaw: 0 }, start.x, start.z, start.y);
    if (!close(feet(), start.y) || !close(r.x, start.x) || !close(r.z, start.z)) throw Error(`incorrect start ${fmt(start)}`);
  }
  function move(to, crouch = false) {
    let best = Infinity, idle = 0;
    // Long aisles can exceed sixty seconds when crouched. The idle
    // counter, not the length of the aisle, bounds a failed attempt.
    for (;;) {
      const dx = to.x - r.x, dz = to.z - r.z, dist = Math.hypot(dx, dz), error = dist + Math.abs(feet() - to.y);
      if (dist < Body.WALK / 30 && Math.abs(feet() - to.y) < 0.06 && !r.air && !r.climb) return;
      if (error < best - 0.01) { best = error; idle = 0; }
      if (++idle > 90) break;
      const scale = Math.max(dist, crouch ? 0.12 : 0.32);
      B.step(r, { s: dx / scale, f: dz / scale, crouch, fast: false }, 1 / 30);
      if (!inside(r.x, r.z) || r.segOverlap) throw Error('left district or overlapped wall');
    }
    throw Error(`stuck ${fmt({ x:r.x, z:r.z, y:feet() })} to ${fmt(to)}`);
  }
  function follow(from, goal, height) {
    const queue = [from], parents = new Map([[from.id, null]]);
    for (let k = 0; k < queue.length; k++) {
      const v = queue[k];
      if (goal(v)) {
        const path = [];
        for (let a = v; a; a = parents.get(a.id)) path.push(a);
        for (let i = path.length - 2; i >= 0; i--) {
          const a = path[i + 1], b = path[i], c = path[i - 1];
          const climb = links.get(a.id) === b;
          if (c && !climb && links.get(b.id) !== c && b.x - a.x === c.x - b.x && b.z - a.z === c.z - b.z) continue;
          move(b, !climb);
        }
        if (height != null) for (const a of path) solved.set(a.id, Math.max(height, solved.get(a.id) ?? -Infinity));
        return;
      }
      function add(a) {
        if (a && !parents.has(a.id)) { queue.push(a); parents.set(a.id, v); }
      }
      add(floor(v.x + 0.25, v.z, v.y)); add(floor(v.x - 0.25, v.z, v.y));
      add(floor(v.x, v.z + 0.25, v.y)); add(floor(v.x, v.z - 0.25, v.y));
      add(links.get(v.id));
    }
    throw Error(`no district route from ${fmt(from)}`);
  }
  function circuit(down, up) {
    if (!up || up.oneWay || !['stair', 'ladder'].includes(up.kind) ||
        down.approach.y !== up.landing.y || down.landing.y !== up.approach.y) throw Error('missing matching return');
    const start = nearest(down.approach), land = nearest(down.landing);
    const low = nearest(up.approach), high = nearest(up.landing);
    startAt(start);
    move(land, down.kind === 'chute');
    follow(land, v => v === low);
    move(high);
    follow(high, v => v === start);
    solved.set(land.id, start.y);
  }
  // For each open lip, land just clear of its face. If the body cannot fit
  // anywhere on that side the lip is not a fall. Stop at the original
  // level (one step tolerance), or a waypoint already walked back to it.
  function escape(x, z, nx, nz, high, low) {
    // Tiny corners against a jamb can expose an edge in section but the
    // centre of the 0.6 m body can never cross it, even when crouched.
    const lip = w.pushOut(x, z, BODY_R, high, CROUCH_H, STEP_UP);
    if (lip[2] || !close(lip[0], x) || !close(lip[1], z)) return 'closed';
    if (!Number.isFinite(low)) throw Error('bottomless');
    let land;
    // At an inside corner the body is pushed along the wall on landing.
    // Look either side of the normal, but never across a wall or a pier.
    const ax = x - 0.125 * nx, az = z - 0.125 * nz;
    search: for (const offset of [0.375, 0.625, 0.875, 1.125]) {
      for (const tangent of [0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75]) {
        const a = x - offset * nx - tangent * nz, b = z - offset * nz + tangent * nx;
        const q = floor(a, b, low);
        if (!q || world.ray(ax, low + 0.8, az, a - ax, 0, b - az, Math.hypot(a - ax, b - az)).kind !== 'none') continue;
        land = q;
        break search;
      }
    }
    if (!land) throw Error('no walkable landing');
    const goal = v => v.y >= high - STEP_UP || solved.get(v.id) >= high;
    if (goal(land)) return;
    startAt(land);
    follow(land, goal, high);
  }
  return { circuit, escape };
}

function checkSeed(seed, detail) {
  const world = Gen.create(seed, { maxDistricts: 24, maxTiles: 256 }), region = world.region(0, 0);
  const { districts } = Gen.describe(world), w = BodyWorld.spans(world);
  const joins = districts.every(d => Array.isArray(d.openings));
  const Parts = joins && require('node:fs').existsSync(`${__dirname}/../../level0/world/45-parts.js`) ? require('../../level0/world/45-parts.js') : null;
  const pending = [];
  if (!Parts) pending.push('built-in attachment', 'built-in solid/part intersections', 'door leaves', 'exit signs');
  if (!joins) pending.push('walkable openings', 'catalogue one-way returns');
  const counts = {}, failures = {}, examples = {}, kinds = {};
  function check(key, ok, why) {
    counts[key] = (counts[key] || 0) + 1;
    if (ok) return;
    failures[key] = (failures[key] || 0) + 1;
    examples[key] ??= why;
    if (detail) console.error(`  ${key}: ${why}`);
  }
  const all = [], stats = { incidental: 0, open: 0, closed: 0, deliberate: 0 };
  for (const d of districts) {
    const t = world.district(region, d.index, 0);
    const parts = (Parts ? Parts.list(t) : oldParts(t)).filter(p => p.y0 >= -28000 && p.y0 < 28000);
    all.push(...parts);
    for (const l of Lights.district(world, region, d.index, 0)) check('grid', onGrid(t, l), l.id);
    for (const p of parts) {
      kinds[p.kind] = (kinds[p.kind] || 0) + 1;
      if (p.kind === 'ladder') check('ladders', ladder(world, w, p), label(p));
    }
    const nav = navigation(world, w, d, parts);
    if (joins) doors(world, w, d, parts, check);
    const openings = joins ? d.openings : d.joins.map(j => ({ ...j, oneWay: ['drop', 'chute'].includes(j.kind),
      approach: j.ports[0], landing: j.ports[1], wayBack: d.waysBack.find(b => b.from.x === j.ports[1].x && b.from.z === j.ports[1].z)?.via }));
    for (const j of openings.filter(a => a.oneWay)) {
      try { nav.circuit(j, openings[j.wayBack]); check('returns', true); }
      catch (e) { check('returns', false, `${d.index}/${j.kind}: ${e.message}`); }
    }
    guards(t, region, d, parts, check, nav, stats);
  }
  fittings(world, all, check);
  if (!counts.grid) check('grid', false, 'no lamps');
  const status = Object.keys(failures).length ? 'FAIL' : 'ok';
  console.log(`${status} seed ${seed}: ${Object.entries(counts).map(([k,n]) => `${k} ${n - (failures[k] || 0)}/${n}`).join(', ')}`);
  for (const [key, msg] of Object.entries(examples)) console.log(`  ${key} first: ${msg}`);
  return { counts, failures, pending, kinds, stats };
}

function main() {
  const { values } = parseArgs({ options: { seed: { type: 'string', default: '42' }, seeds: { type: 'string', default: '10' }, detail: { type: 'boolean' } } });
  const first = Number(values.seed), count = Number(values.seeds);
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(count) || count < 1) throw Error('expected integer seed and positive count');
  const total = {}, failures = {}, kinds = {}, pending = new Set();
  const stats = { incidental: 0, open: 0, closed: 0, deliberate: 0 };
  console.log('world-fixtures: home regions, uncut volumes band 0. Guard designated edges >1.2 m; walk every open landing back.');
  for (let n = 0; n < count; n++) {
    const row = checkSeed(first + n, values.detail);
    for (const [sum, items] of [[total,row.counts], [failures,row.failures], [kinds,row.kinds]]) {
      for (const [key, v] of Object.entries(items)) sum[key] = (sum[key] || 0) + v;
    }
    for (const gate of row.pending) pending.add(gate);
    for (const k of Object.keys(stats)) stats[k] += row.stats[k];
  }
  if (pending.size) console.log(`PENDING: ${[...pending].join(', ')}`);
  console.log(`incidental edges unguarded ${stats.open}/${stats.incidental} (${(100 * stats.open / stats.incidental).toFixed(1)}%), deliberate ${stats.deliberate}, body cannot cross ${stats.closed}`);
  console.log(`parts ${JSON.stringify(kinds)}`);
  const ok = !Object.keys(failures).length;
  console.log(`world-fixtures ${ok ? 'ok' : 'FAIL'}: ${JSON.stringify(total)}, failures ${JSON.stringify(failures)}`);
  if (!ok) process.exitCode = 1;
}
if (require.main === module) main();
