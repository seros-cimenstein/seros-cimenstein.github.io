#!/usr/bin/env node
'use strict';

// Only the starting position goes through place(). Every move, including
// mounting a ladder and going round a corner, goes through the roam integrator.
// Usage: node tools/level0/world-walk.js [--fixture] [--seed N] [--seeds N]
const assert = require('node:assert/strict');
const { parseArgs } = require('node:util');
const { BAND, SNAP, metres, column } = require('../../level0/world/01-base.js');
const S = require('../../level0/world/03-spans.js');
const { FLOOR, PART } = require('../../level0/world/05-kinds.js');
const BodyWorld = require('../../level0/feel/body-world-spans.js');
const Body = require('../../level0/feel/body.js');
const { BODY_R: R, STAND_H, CROUCH_H, STEP_UP, WALK_GRADE } = Body;
const DT = 1 / 30, BAND_H = metres(BAND);
const feet = r => r.ey - r.eyeH;
const fmt = (x, z, y) => [x, z, y].map(v => v.toFixed(2)).join(',');
const near = (a, b, tol = 0.03) => Math.abs(a - b) <= tol;
let passed = 0, failed = 0;
function check(name, test) {
  try {
    const detail = test();
    console.log(`ok   ${name}${detail ? ` (${detail})` : ''}`);
    passed++;
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message}`);
    failed++;
  }
}

function driver(world, observe) {
  const w = BodyWorld.spans(world), B = Body.using(w);
  const keys = { f: 0, s: 0, fast: false, crouch: false };
  function start(x, z, y) {
    const r = B.place({ yaw: 0 }, x, z, y);
    assert(!w.supportAt(r.x, r.z, feet(r)).solid && near(feet(r), y) && near(x, r.x) && near(z, r.z),
      `no start at X,Z,Y ${fmt(x, z, y)}`);
    return r;
  }
  function tick(r, x, z, crouch = false, fast = false) {
    keys.s = x; keys.f = z; keys.crouch = crouch; keys.fast = fast;
    const result = B.step(r, keys, DT);
    if (!Number.isFinite(r.x + r.z + r.ey) || r.segOverlap) throw Error(`bad pose at ${fmt(r.x, r.z, feet(r))}`);
    if (observe) observe(r, result);
  }
  function move(r, x, z, y, crouch = false) {
    // Reduce stick deflection as we get close, so inertia won't cut the
    // next corner. A ladder or a fall can be making progress only in Y.
    let best = Infinity, idle = 0;
    for (;;) {
      const dx = x - r.x, dz = z - r.z, d = Math.hypot(dx, dz), error = d + Math.abs(feet(r) - y);
      if (d < 0.035 && near(feet(r), y, 0.06) && !r.air && !r.climb) return;
      if (error < best - 0.01) { best = error; idle = 0; }
      if (++idle > 2 / DT) throw Error(`stuck X,Z,Y ${fmt(r.x, r.z, feet(r))} toward ${fmt(x, z, y)}`);
      const k = 1 / Math.max(d, crouch ? 0.12 : 0.32);
      tick(r, dx * k, dz * k, crouch);
    }
  }
  return { w, B, start, tick, move };
}

function fixture(seed) {
  console.log(`seed ${seed} synthetic world-sheet fixture (not generated)`);
  const world = require('./world-sheet.js').fixture(seed);
  const { w, B, start, tick, move } = driver(world);
  check('walk across room and through opening', () => {
    const r = start(54, 55.5, 26);
    move(r, 64, 55.5, 26); move(r, 64, 66, 26);
    assert(!r.air && !r.crouch);
  });
  check('climb 12 m ramp across 28 m band edge', () => {
    const r = start(55, 59, 26);
    move(r, 55, 66, 27.75);
    const s = w.supportAt(r.x, r.z, feet(r));
    assert(near(s.flGz, 3.5 / 12, 1e-8) && s.flGx === 0 && s.slope === s.flGz);
    move(r, 55, 73.5, 29.5);
  });
  check('walk up and down all 20 real treads', () => {
    const r = start(61, 61, 26), levels = new Set();
    // A larger probe straddles two treads. Neither individual 17.5 cm
    // riser should block a 20 cm step, but the first must block a 10 cm step.
    assert.equal(w.pushOut(61, 61.95, 0.6, 26, STAND_H, 0.2, 'wall')[2], 0);
    assert.equal(w.pushOut(61, 61.95, 0.6, 26, STAND_H, 0.1, 'wall')[2], 1);
    for (const sign of [1, -1]) {
      levels.clear();
      for (let i = 0; i < 240; i++) {
        tick(r, 0, sign);
        const s = w.supportAt(r.x, r.z, feet(r));
        assert(!s.solid && !r.air && !s.slope);
        levels.add(s.floorY);
      }
      assert.equal(levels.size, 21);
      assert(near(feet(r), sign > 0 ? 29.5 : 26));
    }
  });
  check('1.2 m band refuses standing; crouch through and stand on exit', () => {
    const r = start(56, 55.5, 26);
    for (let i = 0; i < 60; i++) tick(r, 0, -1);
    assert(near(r.z, 54 + R));
    move(r, 56, 51, 26, true);
    for (let i = 0; i < 15; i++) tick(r, 0, 0);
    assert(r.crouch === 1 && !B.headroomOK(r.x, r.z, 26));
    assert(near(w.ceilingOver(r.x, r.z, R, 26), 27.2));
    move(r, 56, 55.5, 26, true);
    for (let i = 0; i < 15; i++) tick(r, 0, 0);
    assert.equal(r.crouch, 0);
  });
  check('round all four pillar corners', () => {
    const r = start(66, 62.5, 26);
    for (const [x, z] of [[68, 62.5], [68, 64.5], [66, 64.5], [66, 62.5]]) move(r, x, z, 26);
    assert(w.pushOut(66.4, 62.9, R, 26, STAND_H, STEP_UP, 'wall')[2]);
  });
  for (const fast of [false, true]) check(`0.5 m wall: ${fast ? 'run' : 'walk'} straight, diagonal and corner`, () => {
    for (const sign of [1, -1]) for (const [x, dx] of [[71, 0], [70, 0.6], [68, 0.5]]) {
      const edge = sign === 1 ? 57 : 57.5;
      const r = start(x, edge - 2 * sign, 26);
      let touched = false;
      for (let i = 0; i < 90; i++) {
        tick(r, dx, sign, false, fast);
        const d = Math.hypot(Math.max(0, 69 - r.x), Math.max(0, (edge - r.z) * sign));
        assert(d >= R - 1e-6, `wall penetration at ${fmt(r.x, r.z, feet(r))}`);
        if (near(d, R, 1e-6) && (x >= 69 || r.x < 69)) touched = true;
      }
      assert(touched, `missed ${x < 69 ? 'corner' : 'wall'} from ${x}, direction ${sign}`);
    }
  });
  check('climb ladder to its top and back down (no upper exit in fixture)', () => {
    const r = start(53.5, 58.375, 26);
    for (let i = 0; i < 165; i++) tick(r, -1, 0);
    assert(r.climb && near(feet(r), 29.5));
    for (let i = 0; i < 150; i++) tick(r, 1, 0);
    assert(!r.climb && near(feet(r), 26) && r.x > 53);
  });
  check('shoe sweep, sightlines, retained samples and 16-field room record', () => {
    assert(w.floorSpan(70, 54, 70, 58, 26, STAND_H, 0.3, STEP_UP, 0.12) < 0.75);
    assert.equal(w.floorSpan(64, 54, 64, 58, 26, STAND_H, 0.3, STEP_UP, 0.12), 1);
    assert(w.sightline(64, 27, 54, 64, 27, 58) && !w.sightline(70, 27, 54, 70, 27, 58));
    const s = w.supportAt(55, 66, 28);
    w.supportAt(64, 54, 26);
    assert.equal(s.floorY, 27.75);
    const f = w.lampFieldAt(64, 66, 27.6);
    w.lampFieldAt(55, 52, 27);
    assert.equal(Object.keys(f).length, 16);
    assert.equal(f.ceilH, 6.5);
  });
}

// Navigation is deliberately independent of the generator's sequence graph.
// One vertex per actual tread/floor at a quarter-metre column centre. A
// 30 cm circle at that point overlaps the surrounding eight columns. Keep
// all zone IDs, including those with no reachable vertex, in the denominator.
function raster(world, w, district, rect, low, high) {
  const { x0, x1, z0, z1 } = rect, stride = x1 - x0 + 2;
  const cells = new Array(stride * (z1 - z0 + 2)), zones = new Set();
  const at = (x, z) => (z - z0 + 1) * stride + x - x0 + 1;
  const offsets = [1, -1, stride, -stride];
  const around = [...offsets, stride + 1, stride - 1, 1 - stride, -stride - 1];
  const range = {}, zone = {}, finish = {}, nodes = [];
  // Band cuts contain complete planes. Own each span in its floor's
  // band, and never turn the bottomless core of a shaft into a floor.
  for (let b = Math.floor(low / BAND_H); b * BAND_H < high; b++) {
    for (let qz = z0; qz < z1; qz++) for (let qx = x0; qx < x1; qx++) {
      const { tile: t, start, end } = world.range(qx, qz, b, range);
      for (let i = start; i < end; i++) {
        const a = S.zone(t, t.zone[i], zone);
        if (a.district !== district) continue;
        const x = metres(qx + 0.5), z = metres(qz + 0.5), y = S.floor(t, i, x, z);
        if (y < low || y >= high || Math.floor(y / BAND_H) !== b) continue;
        zones.add(a.index);
        const roof = S.ceiling(t, i, x, z), col = at(qx, qz), k = t.floor[i] * 6;
        const grade = Math.hypot(t.planes[k + 3], t.planes[k + 4]) / (250 * t.planes[k + 5]);
        const slide = S.finish(t, i, finish).floor === FLOOR.CHUTE;
        const v = { x, z, y, roof, col, zone: a.index, next: cells[col], link: null,
          collar: a.room === -1 || a.circuit === -1,
          ok: !slide && grade <= WALK_GRADE && roof - y >= 1.2 - 1e-6,
          low: roof - y < STAND_H, duck: false, seen: 0, parent: null };
        nodes.push(v); cells[col] = v;
      }
    }
  }
  for (const v of nodes) {
    if (!v.ok) continue;
    v.duck = v.low;
    for (const delta of around) {
      let p = cells[v.col + delta];
      while (p && (p.y > v.y + STEP_UP + 1e-6 || p.roof < v.y + CROUCH_H)) p = p.next;
      if (!p) { v.ok = false; break; }
      if (p.low || p.roof < v.y + STAND_H) v.duck = true;
    }
  }

  function nearest(x, z, y, limit = 0.45) {
    let best, d = limit * limit;
    const n = Math.ceil(limit / SNAP);
    for (let j = Math.max(z0, column(z) - n); j <= Math.min(z1 - 1, column(z) + n); j++) {
      for (let i = Math.max(x0, column(x) - n); i <= Math.min(x1 - 1, column(x) + n); i++) {
        for (let p = cells[at(i, j)]; p; p = p.next) {
          if (!p.ok || !near(p.y, y, 0.17)) continue;
          const dsq = (p.x - x) ** 2 + (p.z - z) ** 2;
          if (dsq < d) { best = p; d = dsq; }
        }
      }
    }
    if (!best) throw Error(`no usable floor near X,Z,Y ${fmt(x, z, y)}`);
    return best;
  }

  // A ladder spans two decks, not a walkable rise. Reserve its catch
  // region so a route passing beside it can't accidentally start climbing.
  const ladders = [];
  world.partsIn({ x0: metres(x0), x1: metres(x1), z0: metres(z0), z1: metres(z1), y0: low, y1: high }, (t, i) => {
    const p = S.part(t, i);
    if (p.kind === PART.LADDER) {
      if (p.y0 < low || p.y1 >= high) return;
      const x = (p.x0 + p.x1) / 2, z = (p.z0 + p.z1) / 2;
      // A jogged district's bounding rectangle can include its neighbour.
      const floor = world.support(x, p.y0, z, 0, range);
      if (!floor || S.zone(floor.tile, floor.zone, zone).district !== district) return;
      const l = w.ladderHere(x, z, p.y0);
      if (!l) throw Error(`no rungs at ${fmt(x, z, p.y0)}`);
      const fx = x + l.face * l.nx + l.along * l.nz, fz = z + l.face * l.nz - l.along * l.nx;
      if (ladders.some(a => a.y === p.y0 && Math.hypot(a.x - fx, a.z - fz) < 0.5)) return;
      ladders.push({ x: fx, z: fz, y: p.y0, top: p.y1, nx: l.nx, nz: l.nz });
    }
    for (let j = Math.max(z0, column(p.z0 - 1)); j <= Math.min(z1 - 1, column(p.z1 + 1)); j++) {
      for (let q = Math.max(x0, column(p.x0 - 1)); q <= Math.min(x1 - 1, column(p.x1 + 1)); q++) {
        for (let v = cells[at(q, j)]; v; v = v.next) {
          if (!v.ok || v.y >= p.y1 + 0.5 || v.y + STAND_H <= p.y0) continue;
          if (p.kind === PART.LADDER) {
            if (w.ladderHere(v.x, v.z, v.y)) v.ok = false;
          } else if (v.y < p.y1 && Math.hypot(Math.max(0, p.x0 - v.x, v.x - p.x1),
            Math.max(0, p.z0 - v.z, v.z - p.z1)) < R) v.ok = false;
        }
      }
    }
  });
  for (const a of ladders) {
    a.bottom = nearest(a.x - a.nx * 1.125, a.z - a.nz * 1.125, a.y);
    a.landing = nearest(a.x + a.nx * 0.625, a.z + a.nz * 0.625, a.top);
    a.bottom.link = a.landing; a.landing.link = a.bottom;
  }

  const queue = [];
  let epoch = 0;
  function path(start, target, lowOnly = false, outside = false) {
    queue.length = 0; queue.push(start); start.parent = null; start.seen = ++epoch;
    for (let i = 0; i < queue.length; i++) {
      const v = queue[i];
      if (target(v)) {
        const points = [];
        for (let p = v; p; p = p.parent) points.push(p);
        return points.reverse();
      }
      for (const delta of offsets) {
        for (let p = cells[v.col + delta]; p; p = p.next) {
          if (!p.ok || p.seen === epoch || Math.abs(p.y - v.y) > 0.3 + 1e-6 || (lowOnly && !p.low)) continue;
          if (outside && p.collar) continue;
          queue.push(p); p.seen = epoch; p.parent = v;
        }
      }
      if (!lowOnly && v.link && v.link.seen !== epoch) {
        queue.push(v.link); v.link.seen = epoch; v.link.parent = v;
      }
    }
    return null;
  }
  // Cross each connected low opening from one rim to a distant rim, not
  // merely to the first low cell in its zone. The body must lower its eye.
  function openings() {
    const pairs = [], done = new Set();
    let isolated = 0;
    for (const v of nodes) {
      if (!v.ok || !v.low || done.has(v)) continue;
      path(v, () => false, true);
      let entry, exit, far = 0;
      for (const p of queue) {
        done.add(p);
        for (const delta of offsets) for (let t = cells[p.col + delta]; t; t = t.next) {
          if (!t.ok || t.low || !near(t.y, p.y, 0.3)) continue;
          if (!entry) entry = { rim: t, lip: p };
          const d = Math.abs(t.x - entry.rim.x) + Math.abs(t.z - entry.rim.z);
          if (d > far) { far = d; exit = { rim: t, lip: p }; }
        }
      }
      // A low ceiling over the top of a raised partition can be a
      // disconnected patch. Count it separately; it is not a passage.
      if (!entry) { isolated++; continue; }
      exit ||= entry;
      pairs.push([entry.rim, ...path(entry.lip, p => p === exit.lip, true), exit.rim]);
    }
    return { pairs, isolated };
  }
  return { zones, nodes, nearest, path, openings, ladders };
}

// Follow the planned columns, combining straight runs. Never teleport
// between waypoints; even a ladder link is just a long push on the stick.
function follow(D, r, path) {
  if (!path) throw Error(`no route from X,Z,Y ${fmt(r.x, r.z, feet(r))}`);
  let duck = false;
  for (let i = 0; i < path.length; i++) {
    const p = path[i], prev = path[i - 1], next = path[i + 1];
    duck ||= p.duck || next?.duck;
    if (prev && next && next.col - p.col === p.col - prev.col && prev.link !== p && p.link !== next) continue;
    D.move(r, p.x, p.z, p.y, duck);
    duck = p.duck;
  }
}

// The CV corridor (room -1) and dark bends (circuit -1) are cut across
// district boundaries. Their clipped pieces need not have a local exit.
// Walk the continuous ring and each way out from its actual CV-side start;
// credit only the zones visited by the body, never the whole reservation.
function walkCollar(world, home) {
  const reached = new Map();
  if (!home) return reached;
  const p = {}, zone = {};
  let dark;
  const D = driver(world, r => {
    const s = world.support(r.x, feet(r), r.z, STEP_UP + 1e-6, p);
    if (!s || r.air) return;
    S.zone(s.tile, s.zone, zone);
    if (zone.room !== -1 && zone.circuit !== -1) return;
    if (!reached.has(zone.district)) reached.set(zone.district, new Set());
    reached.get(zone.district).add(zone.index);
    if (zone.circuit === -1) dark = true;
  });
  const [north, south, west, east] = home.corridor;
  const x = a => metres((a.x0 + a.x1) / 2), z = a => metres((a.z0 + a.z1) / 2);
  check('CV collar circuit', () => {
    const r = D.start(x(west), z(north), 0);
    for (const [u, v] of [[east, north], [east, south], [west, south], [west, north]]) D.move(r, x(u), z(v), 0);
  });
  for (const way of home.waysOut) check(`CV bend to district ${way.district} both ways`, () => {
    const path = way.path, r = D.start(metres(path[0].x), metres(path[0].z), 0);
    for (const direction of [path, path.slice().reverse()]) {
      dark = false;
      for (const v of direction) D.move(r, metres(v.x), metres(v.z), 0);
      assert(dark, 'missed way-out circuit');
    }
  });
  return reached;
}

function walkDistrict(world, d, name, home, reached = new Set()) {
  const p = {}, a = {};
  let climbs = 0, downs = 0, falls = 0, slides = 0, crawls = 0;
  function observe(r, result) {
    const y = feet(r);
    if (r.climb && y > lastY) climbs++;
    if (r.climb && y < lastY) downs++;
    lastY = y;
    if (result.impact > 1) falls++;
    const s = world.support(r.x, y, r.z, STEP_UP + 1e-6, p);
    if (!s || r.air || r.climb) return;
    const zone = S.zone(s.tile, s.zone, a);
    if (zone.district !== d.index) throw Error(`left district at ${fmt(r.x, r.z, y)}`);
    reached.add(zone.index);
    if (s.ceiling - s.floor < STAND_H && r.crouch > 0.5) crawls++;
    if (S.finish(s.tile, s.index, a).floor === FLOOR.CHUTE) slides++;
  }
  let lastY = 0;
  const D = driver(world, observe);
  // Both central bands cover every finite plan. Unbounded ladder runs
  // get a separate three-band ascent below.
  const g = raster(world, D.w, d.index, d.bounds, -BAND_H, BAND_H);
  const spawn = g.nodes.find(v => v.ok && !v.collar && !v.duck && near(v.y, d.datum / 1000, 0.16) && !v.link);
  if (!spawn) throw Error('no standing start');
  const start = () => D.start(spawn.x, spawn.z, spawn.y);
  const here = r => g.nearest(r.x, r.z, feet(r));
  const go = (r, target) => follow(D, r, g.path(here(r), v => v === target));
  const port = p => g.nearest(metres(p.x), metres(p.z), p.y / 1000, 0.75);
  // The other half must connect inside this district, without a shortcut
  // through the CV corridor or another way out.
  for (const way of home?.waysOut ?? []) if (way.district === d.index) {
    check(`${name} way out to network both ways`, () => {
      const point = way.path.at(-1), landing = g.nearest(metres(point.x), metres(point.z), 0);
      assert(!landing.collar, 'way out stops inside collar');
      const path = g.path(spawn, v => v === landing, false, true);
      const r = start();
      follow(D, r, path);
      D.move(r, metres(point.x), metres(point.z), 0);
      follow(D, r, path.reverse());
    });
  }
  for (const j of d.joins.filter(j => j.kind === 'drop' || j.kind === 'chute')) {
    check(`${name} ${j.kind} down and back`, () => {
      const [bottom, top] = j.ports.slice().sort((a, b) => a.y - b.y);
      const back = d.waysBack.find(a => a.from.x === bottom.x && a.from.z === bottom.z &&
        a.from.y === bottom.y && a.to.x === top.x && a.to.z === top.z && a.to.y === top.y);
      const via = d.joins[back?.via];
      assert(via && ['stair', 'ladder'].includes(via.kind), 'missing two-way return');
      const r = start(), up = port(top), down = port(bottom);
      go(r, up);
      const f = falls, s = slides;
      D.move(r, down.x, down.z, down.y, j.kind === 'chute');
      assert(falls > f, 'no landing');
      if (j.kind === 'chute') assert(slides > s, 'missed chute surface');
      const [from, to] = via.ports.slice().sort((a, b) => a.y - b.y);
      go(r, port(from));
      const exit = port(to);
      D.move(r, exit.x, exit.z, exit.y);
      go(r, up);
      return `via ${via.kind}`;
    });
  }
  for (const j of d.joins.filter(j => j.kind === 'ladder')) {
    check(`${name} ladder both ways`, () => {
      const [bottom, top] = j.ports.slice().sort((a, b) => a.y - b.y);
      const r = start(), lower = port(bottom), upper = port(top);
      go(r, lower);
      const c = climbs, b = downs;
      D.move(r, upper.x, upper.z, upper.y);
      D.move(r, lower.x, lower.z, lower.y);
      assert(climbs > c && downs > b, 'body did not climb both ways');
    });
  }
  const { pairs: openings, isolated } = g.openings();
  for (const [i, path] of openings.entries()) {
    check(`${name} crouch through low opening ${i + 1}`, () => {
      const r = start();
      go(r, path[0]);
      const c = crawls;
      follow(D, r, path);
      assert(crawls > c, 'no crouched passage');
    });
  }
  let reason;
  try {
    const r = start();
    D.tick(r, 0, 0);
    while (reached.size < g.zones.size) {
      const path = g.path(here(r), v => !reached.has(v.zone));
      if (!path) break;
      const n = reached.size;
      follow(D, r, path);
      if (n === reached.size) throw Error(`did not enter zone ${path.at(-1).zone}`);
    }
  } catch (e) { reason = e.message; }
  const missing = [...g.zones].filter(id => !reached.has(id));
  const count = `${g.zones.size - missing.length}/${g.zones.size} zones`;
  if (missing.length || reason) throw Error(`${count}, missing ${missing.join(',')}${reason ? `; ${reason}` : ''}`);
  return `${count}, low openings: ${openings.length}${isolated ? `, low patches without a walkable rim: ${isolated}` : ''}`;
}

function shaft(world, d, structure) {
  const D = driver(world), y = structure.baseY / 1000;
  const g = raster(world, D.w, d.index, structure.rect, y - BAND_H, y + 2 * BAND_H);
  const ladders = g.ladders.sort((a, b) => a.y - b.y);
  assert(ladders.length, 'shaft has no ladders');
  const first = ladders[0].bottom, last = ladders.at(-1).landing;
  const path = g.path(first, v => v === last);
  const r = D.start(first.x, first.z, first.y);
  follow(D, r, path);
  const bands = Math.floor(feet(r) / BAND_H) - Math.floor(first.y / BAND_H) + 1;
  assert(bands >= 3 && feet(r) - first.y >= 2 * BAND_H, 'climbed fewer than three bands');
  follow(D, r, path.reverse());
  return `${bands} bands, ${ladders.length} ladders, ${(last.y - first.y).toFixed(2)} m up and down`;
}

function generated(Gen, seed) {
  const world = Gen.create(seed), { districts, home } = Gen.describe(world, 0, 0);
  console.log(`seed ${seed} generated home region`);
  const collar = walkCollar(world, home);
  let shafts = 0;
  for (const d of districts) {
    const name = `district ${d.index} ${d.typology}`;
    check(name, () => walkDistrict(world, d, name, home, collar.get(d.index)));
    for (const s of d.structures.filter(s => s.kind === 'shaft')) {
      shafts++;
      check(`${name} endless shaft`, () => shaft(world, d, s));
    }
  }
  if (!shafts) check('endless shaft', () => { throw Error('no shaft in home region'); });
}

function main() {
  const { values } = parseArgs({ options: { fixture: { type: 'boolean' }, seed: { type: 'string', default: '42' },
    seeds: { type: 'string', default: '1' } } });
  const seed = Number(values.seed), count = Number(values.seeds);
  assert(Number.isSafeInteger(seed) && Number.isSafeInteger(count) && count > 0, 'expected --seed N and --seeds COUNT');
  let Gen;
  if (!values.fixture) {
    const file = '../../level0/world/20-generate.js';
    try { require.resolve(file); } catch { throw Error('missing level0/world/20-generate.js; use --fixture for the synthetic district'); }
    Gen = require(file);
  }
  for (let i = 0; i < count; i++) {
    if (values.fixture) fixture(seed + i);
    else generated(Gen, seed + i);
  }
  console.log(`${failed ? 'FAIL' : 'PASS'} ${passed}/${passed + failed}`);
  if (failed) process.exitCode = 1;
}

try { main(); } catch (e) { console.error(`FAIL world-walk: ${e.message}`); process.exitCode = 1; }
