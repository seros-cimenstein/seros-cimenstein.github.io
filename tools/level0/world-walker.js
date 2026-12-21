/* Shared curiosity walk. Coordinates and heights are metres, time is seconds.
   Start facing out at a seeded way-out mouth, or at {x,z,feet}. Then use only
   geometry. Every stride look around at 1 m (including under low soffits)
   with the same ray fan as the checks. Remember floor SEEN in 2 m patches,
   not where our feet went. Depth jumps in the fan mark wall ends/openings.
   Cross known floor towards a gap with unknown space beyond, regardless
   of width. Commit to the chosen gap; retire explored or blocked edges.
   Prefer forward motion, a long view and visible changes of height. Take
   fresh stairs and ladders. Short ducks are fine; avoid long low stretches.
   When no frontier remains retrace to a fork, not back into a spent spur.
   In a closed, fully known room keep walking for the timed observation.
   Sweep a 30 cm radius at 1/8 m steps; auto-duck, slide downhill on chutes,
   clear the lip before a drop. The odometer is plan distance plus vertical
   travel on ladders/drops. Emit whole metres at 1.6 m/s (0.55 crouched). */
'use strict';

const fs = require('node:fs');
const { snap, metres, column, rng, BAND } = require('../../level0/world/01-base.js');
const { regionIndex } = require('../../level0/world/02-regions.js');
const S = require('../../level0/world/03-spans.js');
const World = require('../../level0/world/04-world.js');
const { FLOOR } = require('../../level0/world/05-kinds.js');
const Sheet = require('./world-sheet.js');

const SPEED = 1.6, CROUCH = 0.55, STEP = 0.35, RADIUS = 0.3, STRIDE = 3, INC = 0.125, EPS = 1e-8;
const headings = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);
const cell = (x, y, z) => `${Math.floor(x / 2)},${Math.round(y / 2)},${Math.floor(z / 2)}`;

function home(world, describe) {
  const ways = describe(world, 0, 0).home?.waysOut;
  if (!ways?.length) throw new Error('no home way out in WorldGen.describe');
  const { exit, side, y } = ways[rng(world.seed, 'walker.exit', 0, 0)(0, ways.length - 1)];
  // The seam snaps its final leg to classic cells. Use that leg's real
  // centreline and put the back of the body exactly on its outer face.
  const sign = side[0] === '+' ? 1 : -1, axis = side[1];
  const start = { x: metres((exit.x0 + exit.x1) / 2), z: metres((exit.z0 + exit.z1) / 2),
    feet: y / 1000, hx: 0, hz: 0 };
  start[axis] = metres(exit[axis + (sign > 0 ? '1' : '0')]) + sign * RADIUS;
  start['h' + axis] = sign;
  return start;
}

// The dark legs have circuit -1. The actual CV ring has room -1, not
// that circuit. Neither is a frontier of the generated building. Do not
// change the rays used by eye/reveal to measure what is visible.
function collar(s) {
  const a = s.tile.zones, i = 13 * s.zone;
  return a[i + 5] === -1 || a[i + 7] === -1;
}

function motion(world) {
  const centre = {}, edge = {}, finish = {};
  // Contact with a higher tread is allowed, contact with a wall is not.
  // While suspended, check the actual air column, never snap to a floor.
  function pose(x, feet, z, mode = 'walk') {
    const grounded = mode === 'walk';
    const s = world.support(x, feet, z, grounded ? STEP + EPS : 0, centre);
    if (!s || !Number.isFinite(s.floor) || collar(s)) return null;
    let slide = false, stair = null, toe = null;
    if (grounded) {
      if (feet - s.floor > STEP + EPS) return null;
      feet = s.floor;
      const kind = S.finish(s.tile, s.index, finish).floor;
      slide = kind === FLOOR.CHUTE;
      if (kind === FLOOR.STAIR) {
        const zone = S.zone(s.tile, s.zone);
        stair = `stair:${s.tile.rx},${s.tile.rz},${zone.district},${zone.index}`;
      }
      if (!slide && s.gradeX ** 2 + s.gradeZ ** 2 > 0.6 ** 2 + EPS) return null;
    }
    let clear = s.ceiling - feet;
    // As in body-world-spans.fromTread: the centre must make one legal
    // step. On a short flight the 30 cm circle can touch the riser beyond
    // that. Test it from the actual intervening tread, never by raising
    // STEP or accepting an invalid interpolated pose.
    function fromTread(qx, qz, px, pz, dx, dz) {
      const near = world.support(px, feet, pz, STEP + EPS, edge, qx + dx, qz + dz);
      if (!near || near.floor <= feet || near.ceiling - near.floor < 1.2 - EPS) return null;
      clear = Math.min(clear, near.ceiling - near.floor);
      const far = world.support(px, near.floor, pz, STEP + EPS, edge, qx, qz);
      if (far && x !== px && z !== pz && S.finish(far.tile, far.index, finish).floor === FLOOR.STAIR) {
        toe = { x: px, z: pz };
      }
      return far;
    }
    if (!world.circle(x, z, RADIUS, (qx, qz, px, pz) => {
      let t = world.support(px, feet, pz, STEP + EPS, edge, qx, qz);
      // The heel can still be on the carpet at the first tread.
      if (!t && grounded && x !== px) t = fromTread(qx, qz, px, pz, Math.sign(x - px), 0);
      if (!t && grounded && z !== pz) t = fromTread(qx, qz, px, pz, 0, Math.sign(z - pz));
      if (!t) return false;
      clear = Math.min(clear, t.ceiling - Math.max(feet, t.floor));
      return clear >= 1.2 - EPS;
    })) return null;
    // partsIn is the broad phase. As in body-world-spans.contact, a
    // fitting in a corner of the search box need not touch the disc.
    if (!world.partsIn({ x0: x - RADIUS, x1: x + RADIUS, z0: z - RADIUS, z1: z + RADIUS,
      y0: feet, y1: feet + (clear < 1.7 - EPS ? 1.2 : 1.7) }, (tile, i) => {
      const a = tile.parts, k = 7 * i;
      if (a[k] === S.Part.LADDER) return true;
      const dx = Math.max(a[k + 1] / 1000 - x, 0, x - a[k + 4] / 1000);
      const dz = Math.max(a[k + 3] / 1000 - z, 0, z - a[k + 6] / 1000);
      return dx * dx + dz * dz >= RADIUS * RADIUS;
    })) return null;
    return { x, feet, z, stair, toe, crouched: clear < 1.7 - EPS, mode: slide ? 'chute' : mode,
      gx: slide ? s.gradeX : 0, gz: slide ? s.gradeZ : 0 };
  }

  function segment(path, to, mode) {
    const a = path.at(-1), dx = to.x - a.x, dz = to.z - a.z, dy = to.feet - a.feet;
    const n = Math.ceil(Math.max(Math.hypot(dx, dz), Math.abs(dy)) / INC);
    for (let i = 1; i <= n; i++) {
      const p = pose(a.x + dx * i / n, a.feet + dy * i / n, a.z + dz * i / n, mode);
      if (!p) return false;
      path.push(p);
    }
    return true;
  }

  function drop(p, dx, dz) {
    const path = [p];
    for (let i = 1; i <= 8; i++) {
      const x = p.x + dx * i * INC, z = p.z + dz * i * INC;
      const air = pose(x, p.feet, z, 'drop');
      if (!air || air.feet - centre.floor <= STEP + EPS) return null;
      path.push(air);
      const bottom = pose(x, centre.floor, z);
      if (!bottom) continue;
      const landing = path.slice();
      if (segment(landing, bottom, 'drop')) {
        landing[landing.length - 1] = bottom;
        return landing;
      }
    }
    return null;
  }

  function stride(start, dx, dz, limit = STRIDE) {
    const path = [start];
    for (let i = 0; i * INC < Math.min(limit, STRIDE); i++) {
      const p = path.at(-1), x = p.x + dx * INC, z = p.z + dz * INC;
      const q = pose(x, p.feet, z);
      if (!q) {
        const s = world.support(x, p.feet, z, 0, centre);
        if (s && p.feet - s.floor > STEP + EPS) {
          const fall = drop(p, dx, dz);
          if (fall) path.push(...fall.slice(1));
        }
        break;
      }
      path.push(q);
      if (q.mode === 'chute' && p.mode !== 'chute') break; // follow the gradient next
    }
    return path;
  }

  function ladders(p, offer) {
    const r = 1.6;
    world.partsIn({ x0: p.x - r, x1: p.x + r, z0: p.z - r, z1: p.z + r,
      y0: p.feet - STEP, y1: p.feet + STEP }, (tile, i) => {
      const a = S.part(tile, i);
      if (a.kind !== S.Part.LADDER) return;
      const x = (a.x0 + a.x1) / 2, z = (a.z0 + a.z1) / 2;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const lo = pose(x - dx * 0.5, a.y0, z - dz * 0.5);
        const hi = pose(x + dx * 0.5, a.y1, z + dz * 0.5);
        if (!lo || !hi || Math.abs(lo.feet - a.y0) > EPS || Math.abs(hi.feet - a.y1) > EPS) continue;
        const up = Math.abs(p.feet - a.y0) <= STEP;
        const from = up ? lo : hi, to = up ? hi : lo;
        if (Math.abs(p.feet - from.feet) > STEP || Math.hypot(p.x - from.x, p.z - from.z) > r) continue;
        const path = [p];
        if (!segment(path, from, 'walk') || !segment(path, { ...lo, feet: hi.feet }, 'ladder') ||
          !segment(path, to, 'ladder')) continue;
        path[path.length - 1] = to;
        offer(path, up ? dx : -dx, up ? dz : -dz, `ladder:${x},${a.y0},${z}`);
      }
    });
  }
  return { pose, stride, ladders };
}

const distanceTo = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);

// Each decision uses a new polar sweep. A shadow is a possible frontier,
// not a licence to look through the wall: query supports only along rays.
// An edge seen from both sides, or approached already, is not a new goal.
function navigator(world, draw) {
  const { map } = require('./world-reveal.js');
  const seen = new Map(), spent = new Set(), trail = [], explored = new Set();
  const hit = {}, support = {}, finish = {};
  let frame = 0, goal, stalls = 0;
  const key = (p) => cell(p.x, p.feet, p.z);
  function retire(target) {
    spent.add(target.id);
    goal = null;
  }
  function next(p, hx, hz) {
    frame++;
    // Once we have actually looked around a jamb, don't mistake its
    // opposite silhouette for a new opening back into the same spur.
    explored.add(key(p));
    const rays = [], eye = p.feet + 1;
    const here = world.support(p.x, p.feet, p.z, 0, support);
    const clear = here.ceiling - here.floor;
    function scan(dx, dy, dz, r) {
      const beam = { dx, dz, r, angle: Math.atan2(dz, dx), fresh: 0, low: 0 };
      rays.push(beam);
      for (let d = 0.5; d < r; d += 1.25) {
        const x = p.x + dx * d, z = p.z + dz * d;
        const s = world.support(x, eye, z, 0, support);
        if (!s || !Number.isFinite(s.floor)) continue;
        if (collar(s)) { beam.r = d; break; }
        const k = cell(x, s.floor, z);
        if (!seen.has(k)) seen.set(k, frame);
        if (s.ceiling - s.floor < 1.7 - EPS) beam.low += 1.25;
        if (seen.get(k) !== frame) continue;
        beam.fresh = d;
        const stair = S.finish(s.tile, s.index, finish).floor === FLOOR.STAIR;
        const drop = p.feet - s.floor > STEP;
        if (d > 1 && (stair || drop || Math.abs(s.ceiling - s.floor - clear) >= 0.6)) {
          const value = stair ? 52 : drop ? 29 : 12;
          if (!beam.change || beam.change.value < value) beam.change = { value, d, low: beam.low };
        }
      }
    }
    map(world, p, 1, false, scan);
    const byAngle = (a, b) => a.angle - b.angle;
    rays.sort(byAngle);
    // A narrow opening can fall entirely between rays with ends on one
    // flat wall. Look along the apparent wall every 50 cm for missed gaps.
    // This supplements steering only; it never changes a measured isovist.
    const n = rays.length;
    for (let i = 0; i < n; i++) {
      const a = rays[i], b = rays[(i + 1) % n];
      const x = a.r * a.dx, z = a.r * a.dz, dx = b.r * b.dx - x, dz = b.r * b.dz - z;
      if (Math.min(Math.abs(dx), Math.abs(dz)) > 0.01) continue;
      const steps = Math.ceil(Math.hypot(dx, dz) / 0.5);
      for (let j = 1; j < steps; j++) {
        const u = x + dx * j / steps, v = z + dz * j / steps, d = Math.hypot(u, v);
        const r = world.ray(p.x, eye, p.z, u, 0, v, 96, hit).distance;
        if (r > d + 0.4) scan(u / d, 0, v / d, r);
        else rays.push({ dx: u / d, dz: v / d, r, angle: Math.atan2(v, u), fresh: 0, low: 0 });
      }
    }
    if (rays.length > n) rays.sort(byAngle);

    if (goal) {
      const d = distanceTo(goal, p);
      stalls = d < goal.last - 0.15 ? 0 : stalls + 1;
      goal.last = Math.min(d, goal.last);
      if (d < 0.85 || stalls >= 2 || Math.abs(p.feet - goal.feet) > 1.5) retire(goal);
    }

    let best = null;
    function offer(x, z, value, low, id, sight) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < 1 || spent.has(id) || explored.has(cell(x, p.feet, z))) return;
      const destination = world.support(x, eye, z, 0, support);
      if (destination && collar(destination)) return;
      const forward = ((x - p.x) * hx + (z - p.z) * hz) / d;
      const score = value + 8 * forward + 0.18 * Math.min(55, sight) - 0.1 * d -
        2 * Math.max(0, low - 3) + draw(0, 100) / 100;
      if (!best || score > best.score) best = { x, z, id, feet: p.feet, score, last: Infinity, low };
    }
    for (let i = 0; i < rays.length; i++) {
      const a = rays[i], b = rays[(i + 1) % rays.length];
      if (a.change) {
        const { d, value, low } = a.change;
        const x = p.x + a.dx * d, z = p.z + a.dz * d;
        offer(x, z, value, low, 'height' + cell(x, p.feet, z), a.r);
      }
      // A corridor can run beyond every visible wall end. Follow the
      // newly exposed reach, then look around again before committing.
      if (a.fresh > 5) {
        const d = Math.min(24, a.fresh - 0.5), x = p.x + d * a.dx, z = p.z + d * a.dz;
        offer(x, z, 7 + Math.min(12, a.fresh / 5), a.low * d / a.r, 'reach' + cell(x, p.feet, z), a.r);
      }
      if (Math.abs(a.r - b.r) < 1.25 || Math.abs(a.dx * a.r - b.dx * b.r) < 0.01 ||
        Math.abs(a.dz * a.r - b.dz * b.r) < 0.01) continue;
      const sign = a.r < b.r ? 1 : -1;
      const near = sign > 0 ? a : b, far = sign > 0 ? b : a;
      const u = p.x + near.r * near.dx, v = p.z + near.r * near.dz;
      const sideX = -sign * near.dz, sideZ = sign * near.dx;
      const id = 'edge' + cell(u + 1, p.feet, v + 1);
      if (spent.has(id)) continue;
      // Probe the memory, never the world, on the hidden side of this edge.
      let unknown = 0;
      for (const d of [2, 4, 6]) for (const offset of [2, 4]) {
        if (!seen.has(cell(u + d * near.dx - offset * sideX, p.feet, v + d * near.dz - offset * sideZ))) unknown++;
      }
      if (unknown < 3 && far.fresh < near.r) continue;
      // Two opposed jumps on the same wall: aim between the jambs rather
      // than grazing one corner, especially at a narrow oblique opening.
      let x = u + 0.85 * sideX, z = v + 0.85 * sideZ, opening = false;
      for (let j = 1; j <= rays.length / 2; j++) {
        const k = (i + (sign > 0 ? j : 1 - j) + rays.length) % rays.length;
        const c = rays[k], e = rays[(k + sign + rays.length) % rays.length];
        if (c.r - e.r < 1.25) continue;
        const ex = p.x + e.r * e.dx, ez = p.z + e.r * e.dz;
        if (Math.min(Math.abs(ex - u), Math.abs(ez - v)) < 0.05 && Math.hypot(ex - u, ez - v) <= 12) {
          x = (u + ex) / 2; z = (v + ez) / 2; opening = true;
        }
        break;
      }
      const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz);
      if (d < 0.1) continue;
      const sight = world.ray(p.x, eye, p.z, dx, 0, dz, 96, hit).distance;
      if (sight < d + 0.6) continue;
      let low = 0;
      for (let t = 0.5; t <= d; t++) {
        const q = world.support(p.x + t * dx / d, eye, p.z + t * dz / d, 0, support);
        if (q && q.ceiling - q.floor < 1.7 - EPS) low++;
      }
      const across = Math.min(2, sight - d - 0.4);
      offer(x + across * dx / d, z + across * dz / d, (opening ? 34 : 17) + unknown, low, id, sight);
    }
    if (!goal && best) {
      goal = best;
      stalls = 0;
    }
    if (goal) {
      if (!trail.length || distanceTo(trail.at(-1), p) > 1) trail.push(p);
      return goal;
    }
    // A blind spur has no fresh edge to lead us out. Undo the route to
    // the last decision with a live alternative, testing collision as usual.
    while (trail.length && distanceTo(trail.at(-1), p) < 0.25) trail.pop();
    const previous = trail.pop();
    if (!previous) return null;
    // Never steer through a wall toward a stale trail after a one-way
    // drop, ladder or failed retrace. Only reverse a single real stride.
    if (distanceTo(previous, p) > STRIDE + 0.25 || Math.abs(previous.feet - p.feet) > 2) {
      trail.length = 0;
      return null;
    }
    return previous;
  }
  return { next, spent };
}

// On level carpet the deepest graze of a rounded post is the sagitta
// of a chord one substep long. A short flight has a square corner instead:
// fromTread gives the toe clearance only after crossing the first riser.
// Slide along the second riser's exact tangent within the same substep.
function landingContact(body, move, x, y, z, p, q) {
  const tread = p.stair || q.stair;
  if (!tread && p.feet !== q.feet) return null;
  const floor = body.supportAt(x, z, y).floorY;
  if (!Number.isFinite(floor) || Math.abs(floor - y) > STEP || (!tread && floor !== p.feet)) return null;
  // A tangent can round back into a diagonal corner on level carpet
  // as well as a tread. Project to the clear side if the exact tangent
  // fails, still testing the full radius and the original travel limit.
  const graze = RADIUS - Math.sqrt(RADIUS ** 2 - (INC / 2) ** 2) + EPS;
  function project(radius) {
    const [u, v, blocked] = body.pushOut(x, z, radius, floor, q.crouched ? 1.2 : 1.7, STEP);
    const shift = Math.hypot(u - x, v - z);
    if (blocked || shift >= INC) return null;
    if (!tread && shift >= graze) {
      const between = (n, a, b) => (n - a) * (n - b) <= 0;
      const turn = toe => toe && (
        u === x && between(toe.x, p.x, q.x) && Math.abs(Math.abs(v - toe.z) - radius) < EPS ||
        v === z && between(toe.z, p.z, q.z) && Math.abs(Math.abs(u - toe.x) - radius) < EPS);
      if (!between(u, p.x, q.x) || !between(v, p.z, q.z) || !(turn(p.toe) || turn(q.toe))) return null;
    }
    const a = move.pose(u, floor, v);
    return a?.feet === floor && (tread ? a.stair : !a.stair) ? a : null;
  }
  return tread ? project(RADIUS + EPS) : project(RADIUS) ?? project(RADIUS + EPS);
}

// The first stride off a lip starts on the floor. An odometer mark
// before the edge still follows its grade, not the outgoing air chord.
// Past the edge only a suspended pose is valid; never snap down the fall.
function samplePose(world, move, p, mode, x, y, z) {
  if (p.mode === 'walk' && mode === 'drop') {
    const support = world.support(x, y, z, STEP + EPS);
    if (support && y - support.floor <= STEP + EPS) mode = 'walk';
  }
  return move.pose(x, y, z, mode === 'chute' ? 'walk' : mode);
}

function* walk(world, { start, describe, distance = 20 * 60 * SPEED, seconds = Infinity } = {}) {
  if (!start) start = home(world, describe || require('../../level0/world/20-generate.js').describe);
  const move = motion(world), draw = rng(world.seed, 'walker.turn', column(start.x), column(start.z));
  const nav = navigator(world, draw), ray = {};
  const body = require('../../level0/feel/body-world-spans.js').spans(world);
  let p = move.pose(start.x, start.feet ?? 0, start.z);
  if (!p) throw new Error(`unwalkable start ${JSON.stringify(start)}`);
  let travelled = 0, next = 1, hx = start.hx ?? 0, hz = start.hz ?? 0, elapsed = 0, ducked = 0, stairSign = 0;
  const sample = (a, d, dt = 0, low = false) => ({ x: a.x, feet: a.feet, z: a.z, mode: a.mode,
    crouched: a.crouched, distance: d, seconds: elapsed + dt, crouchSeconds: ducked + (low ? dt : 0) });
  yield sample(p, 0);
  while (next <= distance) {
    let best = -Infinity, route, heading, ladderId;
    const slope = Math.hypot(p.gx, p.gz);
    // Finish the flight before changing our minds about the view behind.
    const target = slope || p.stair ? null : nav.next(p, hx, hz);
    const remaining = target ? distanceTo(p, target) : Infinity;
    function offer(path, dx, dz, ladder = false) {
      if (path.length < 2) return;
      const q = path.at(-1), length = Math.hypot(q.x - p.x, q.z - p.z);
      const sight = world.ray(p.x, p.feet + (p.crouched ? 1 : 1.6), p.z, dx, 0, dz, 36, ray).distance;
      const advance = target ? remaining - distanceTo(q, target) : 0;
      const low = path.filter((a) => a.crouched).length * INC;
      const stairs = path.find((a) => a.stair && !nav.spent.has(a.stair));
      const gain = stairSign ? stairSign * (q.feet - p.feet) : Math.abs(q.feet - p.feet);
      const climb = ladder ? (nav.spent.has(ladder) ? -12 : 70) : stairs ? 35 :
        p.stair ? 8 * (hx * dx + hz * dz) + 12 * Math.min(1.8, gain) : 0;
      const score = climb + length + 7 * advance +
        (target && distanceTo(q, target) < 0.2 ? 3 : 0) +
        (target ? 0.04 : 0.25) * sight + (target ? 1 : 4) * (hx * dx + hz * dz) -
        (target && target.low <= 3 ? 0.3 : 2.5) * low + draw(0, 100) / 100;
      if (score > best) { best = score; route = path; heading = [dx, dz]; ladderId = ladder; }
    }
    if (slope) {
      const dx = -p.gx / slope, dz = -p.gz / slope;
      offer(move.stride(p, dx, dz), dx, dz);
    } else {
      if (target && remaining > EPS) {
        const dx = (target.x - p.x) / remaining, dz = (target.z - p.z) / remaining;
        offer(move.stride(p, dx, dz, remaining), dx, dz);
      }
      for (const [dx, dz] of headings) offer(move.stride(p, dx, dz, Math.max(1, remaining)), dx, dz);
      move.ladders(p, offer);
      if (ladderId) nav.spent.add(ladderId);
    }
    if (!route) throw new Error(`walker stuck after ${travelled.toFixed(1)} m at ${p.x},${p.feet},${p.z}`);
    [hx, hz] = heading;
    for (const q of route.slice(1)) {
      if (q.stair) {
        nav.spent.add(q.stair);
        if (!stairSign) stairSign = Math.sign(q.feet - p.feet);
      } else stairSign = 0;
      const dx = q.x - p.x, dz = q.z - p.z, dy = q.feet - p.feet;
      const len = Math.hypot(dx, dz) || Math.abs(dy);
      const speed = q.crouched ? CROUCH : SPEED;
      if (len > EPS && travelled + len >= next - EPS) {
        const k = Math.min(1, (next - travelled) / len);
        const mode = p.mode === 'walk' || p.mode === 'chute' ? q.mode : p.mode;
        const x = p.x + k * dx, z = p.z + k * dz, y = p.feet + k * dy;
        let a = k > 1 - EPS ? q : samplePose(world, move, p, mode, x, y, z);
        if (!a && mode === 'walk') a = landingContact(body, move, x, y, z, p, q);
        if (!a) throw new Error(`invalid walk interpolation at ${next} m`);
        const dt = len * k / speed;
        if (elapsed + dt > seconds + EPS) return;
        yield sample(a, next++, dt, q.crouched);
        if (next > distance) return;
      }
      travelled += len;
      elapsed += len / speed;
      if (q.crouched) ducked += len / speed;
      p = q;
    }
  }
}

function ratio(path) {
  const a = path[0], b = path.at(-1);
  const chord = (p, q) => Math.hypot(q.x - p.x, q.z - p.z, q.feet - p.feet);
  const direct = chord(a, b);
  let walked = 0;
  for (let i = 1; i < path.length; i++) walked += chord(path[i - 1], path[i]);
  return direct ? walked / direct : Infinity;
}

// Cache intent only. District and surface identity come from the actual
// support span; consult neighbouring regions when a sightline can cross over.
function context(world, describe, far) {
  const cache = new Map();
  function region(rx, rz) {
    const key = `${rx},${rz}`;
    if (!cache.has(key)) {
      const { districts, home } = describe(world, rx, rz);
      // The catalogue already separates great sites and shafts from
      // d.lesser. A second list here loses newly introduced great sites.
      const structures = districts.flatMap((d) => d.structures);
      cache.set(key, { districts, structures, home });
    }
    return cache.get(key);
  }
  function structures(p) {
    const list = [];
    if (describe) {
      for (let rx = regionIndex(column(p.x - far)); rx <= regionIndex(column(p.x + far)); rx++) {
        for (let rz = regionIndex(column(p.z - far)); rz <= regionIndex(column(p.z + far)); rz++) {
          list.push(...region(rx, rz).structures);
        }
      }
    }
    return list;
  }
  return { structures, district: (p) => describe && region(p.rx, p.rz).districts[p.district],
    home: () => cache.get('0,0')?.home };
}

function survey(world, opts) {
  const Eye = require('./world-eye.js'), Reveal = require('./world-reveal.js');
  const intent = context(world, opts.describe, Reveal.FAR);
  const first = { shaft: null, great: null }, path = [];
  for (const p of walk(world, opts)) {
    Eye.sample(world, p, intent, first, opts.flatOnly);
    path.push(p);
  }
  const eye = opts.flatOnly ? null : Eye.measure(path, first);
  const reveal = Reveal.measure(path, intent.district, intent.home());
  for (const p of path) delete p.active; // alias of standing or crouch, not a third observation
  return { seed: world.seed, source: opts.source, ratio: ratio(path), eye, reveal, path };
}

// Decode only map-sheet's own unfiltered, single-IDAT RGBA, not arbitrary PNGs.
function overlay(world, row, file) {
  const { png, FONT } = require('./map-sheet.js'), { inflateSync } = require('node:zlib');
  const path = row.path;
  const extent = (field) => {
    const values = path.map((p) => p[field]);
    return [Math.min(...values), Math.max(...values)];
  };
  const [xl, xr] = row.bounds?.x || extent('x'), [zt, zb] = row.bounds?.z || extent('z');
  const [low, high] = extent('feet');
  const x = Math.round((xl + xr) / 2), z = Math.round((zt + zb) / 2);
  const size = Math.ceil(Math.max(24, xr - xl, zb - zt) + 12);
  const plan = Sheet.plan(world, { x, z, size, firstBand: Math.floor(low / metres(BAND)),
    lastBand: Math.floor(high / metres(BAND)), fixture: row.source !== 'generated' });
  const w = plan.readUInt32BE(16), h = plan.readUInt32BE(20), step = w * 4 + 1;
  const pixels = Buffer.alloc(w * (h + 54) * 4);
  const raw = inflateSync(plan.subarray(41, 41 + plan.readUInt32BE(33)));
  for (let j = 0; j < h; j++) {
    if (raw[j * step] !== 0) throw new Error('expected unfiltered plan PNG');
    raw.copy(pixels, j * w * 4, j * step + 1, (j + 1) * step);
  }
  const ink = 0x172f39, paper = 0xfffcf1, scale = w / size;
  const X = (p) => Math.round(w / 2 + (p.x - x) * scale);
  const Z = (p) => Math.round(88 + w / 2 + (p.z - z) * scale);
  function pixel(u, v, color) {
    if (u >= 0 && u < w && v >= 0 && v < h + 54) pixels.writeUInt32BE(color * 256 + 255, (v * w + u) * 4);
  }
  function dot(u, v, r, color) {
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (i * i + j * j <= r * r) pixel(u + i, v + j, color);
  }
  function label(u, text) {
    for (const c of text) {
      const glyph = FONT[c];
      if (glyph) for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) {
        if (parseInt(glyph[j], 32) & (16 >> i)) dot(u + 2 * i, h + 20 + 2 * j, 1, paper);
      }
      u += 13;
    }
  }
  for (let j = h; j < h + 54; j++) for (let i = 0; i < w; i++) pixel(i, j, ink);
  for (const radius of [3, 1]) for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], dx = X(b) - X(a), dz = Z(b) - Z(a);
    const n = Math.max(1, Math.abs(dx), Math.abs(dz));
    for (let j = 0; j <= n; j++) dot(X(a) + Math.round(dx * j / n), Z(a) + Math.round(dz * j / n),
      radius, radius === 3 ? paper : 0x3347af);
  }
  function marker(p, color) {
    dot(X(p), Z(p), 10, ink); dot(X(p), Z(p), 8, paper); dot(X(p), Z(p), 6, color);
  }
  const keys = [['START', 0x00ae65], ['END', 0x18335d], ['CHANGE', 0x9931ce], ['REVEAL', 0xeb341d]];
  for (const p of path) {
    if (p.change) marker(p, keys[2][1]);
    if (p.reveal) marker(p, keys[3][1]);
  }
  marker(path[0], keys[0][1]); marker(path.at(-1), keys[1][1]);
  keys.forEach(([title, color], i) => {
    dot(40 + i * 172, h + 27, 9, paper); dot(40 + i * 172, h + 27, 7, color);
    label(60 + i * 172, title);
  });
  label(746, `WALK ${path.at(-1).distance} M`);
  fs.writeFileSync(file, png(w, h + 54, pixels));
}

// Synthetic controls, never included in the generator scores. A narrow
// approach turns into a 56 m low run leading into a wide room. The second
// control's diagonal keeps the farthest wall between 15 and 40 m everywhere.
function control(name, seed) {
  const rect = (x0, z0, x1, z1) => ({ x0: snap(x0), z0: snap(z0), x1: snap(x1), z1: snap(z1) });
  const b = S.build(rect(0, 0, 90, 72)), zone = b.zone();
  let start = { x: 10, z: 20, feet: 0 }, distance = 65;
  if (name === 'lip') {
    b.carve(rect(8, 8, 12, 10), S.plane(snap(8), snap(8), 0, 120, 0, snap(4)), 2600, zone);
    b.carve(rect(8, 10, 12, 12), -2500, 2600, zone);
  } else if (name === 'post') {
    b.carve(rect(8, 8, 12, 12), 0, 2600, zone);
    b.part(S.Part.RAIL, { x0: 10000, x1: 10050, z0: 9500, z1: 10000, y0: 0, y1: 1100 });
  } else if (name === 'risers') {
    b.carve(rect(8, 7, 12, 8), 0, 3000, zone);
    b.carve(rect(12, 7, 13, 9), 0, 3000, zone);
    b.stairs(rect(8, 8, 12, 9), { axis: 'z', floor: 0, rise: 720, going: 1,
      ceiling: 3000, zone: b.zone({ floor: FLOOR.STAIR }) });
    b.stairs(rect(60, 4, 64, 8), { axis: 'z', floor: 0, rise: 2400, going: 1,
      ceiling: 4600, zone: b.zone({ floor: FLOOR.STAIR }) });
  } else if (name === 'turn') {
    b.carve(rect(10, 10, 11.5, 21.25), 0, 2600, zone);
    b.carve(rect(10, 21.25, 66, 23.75), 0, 2600, zone);
    b.carve(rect(66, 8, 90, 32), 0, 2600, zone);
    start = { x: 10.75, z: 10.5, feet: 0 };
    distance = 78;
  } else if (name === 'exits') {
    // 60 x 48 m, with a 54 m long low band parallel to the longest
    // view. Three doorways, the narrowest only one metre wide.
    b.carve(rect(6, 6, 66, 54), 0, 2600, zone);
    b.solid(rect(8, 24, 62, 36), 1400, 2600);
    b.carve(rect(66, 16, 86, 17), 0, 2600, zone);
    b.carve(rect(66, 30, 87, 33), 0, 2600, zone);
    b.carve(rect(45, 54, 47, 70), 0, 2600, zone);
    start = { x: 8, z: 9, feet: 0 };
    distance = 100;
  } else {
    b.carve(rect(8, 8, 32, 30), 0, 2600, zone);
    if (name === 'hall') b.carve(rect(16, 8, 32, 30), -250, 6250, zone);
  }
  const volume = b.pack();
  return { world: World.create(seed, { planDistrict: () => volume }), start, distance, source: `synthetic ${name}` };
}

function selftest(opts) {
  const rows = [];
  for (const name of ['turn', 'flat', 'hall', 'exits']) {
    const test = control(name, opts.seed), row = survey(test.world, test);
    rows.push(row);
    if (name === 'exits' && opts.sheet) {
      row.bounds = { x: [6, 87], z: [6, 70] };
      overlay(test.world, row, opts.sheet);
    }
  }
  const [turn, flat, hall, exits] = rows;
  const across = exits.path.find((p) => p.standing?.longest >= 58);
  const exit = exits.path.find((p) => p.x >= 66 || p.z >= 54);
  const cells = new Set(exits.path.slice(0, exit?.distance).map((p) => `${Math.floor(p.x)},${Math.floor(p.z)}`));
  const leaveTime = exit?.seconds - across?.seconds, lowMetres = exit?.crouchSeconds * CROUCH;
  const pct = (r) => (100 * r.eye.outside / r.eye.seconds).toFixed(1) + '%';
  const where = turn.path.filter((p) => p.reveal);
  const before = where.length ? turn.path[where[0].revealFrom].standing : null;
  const detail = before ? ` at ${where[0].distance} m: ${before.area.toFixed(1)} to ${where[0].standing.area.toFixed(1)} m2` : '';
  // A 9 s flicker is too short. Count one sustained change, suppress its
  // repeat, then count the same profile again once it has aged out.
  const timeline = Array.from({ length: 401 }, (_, seconds) => {
    const flicker = seconds >= 5 && seconds < 14;
    const special = seconds >= 20 && seconds <= 30 || seconds >= 60 && seconds <= 80 || seconds >= 390;
    const active = { ceilingBand: flicker ? 'low' : special ? 'hall' : 'ordinary', offDatum: flicker || special };
    return { seconds, usual: !active.offDatum, active };
  });
  require('./world-eye.js').measure(timeline, {});
  const onsets = timeline.filter((p) => p.change).map((p) => p.seconds);
  const stairs = control('risers', opts.seed).world, risers = motion(stairs);
  const stairBody = require('../../level0/feel/body-world-spans.js').spans(stairs);
  const tread = risers.pose(63.65, 0.6, 4.78);
  const side = risers.pose(12.305, 0, 8.36), foot = risers.pose(12.255, 0, 8.246);
  const rail = control('post', opts.seed).world, post = motion(rail);
  const lip = control('lip', opts.seed).world, ramp = motion(lip);
  const toe = ramp.pose(10, 0.06, 9.98);
  const beforeLip = samplePose(lip, ramp, toe, 'drop', 10.01, toe.feet, 9.99);
  const afterLip = samplePose(lip, ramp, toe, 'drop', 10.04, toe.feet, 10.02);
  const body = require('../../level0/feel/body-world-spans.js').spans(rail);
  const a = post.pose(9.9625, 0, 10.299), b = post.pose(10.0875, 0, 10.299);
  const dz = 1 / Math.hypot(1, 0.1), dx = dz * 0.1;
  const x = 10.05 + dx * 0.299, z = 10 + dz * 0.299;
  const from = post.pose(x + dz * 0.06, 0, z - dx * 0.06), to = post.pose(x - dz * 0.06, 0, z + dx * 0.06);
  const diagonal = from && to && landingContact(body, post, x, 0, z, from, to);
  const sites = context(null, () => ({ districts: [
    { structures: [{ kind: 'court' }], lesser: { kind: 'atrium' } },
    { structures: [{ kind: 'shaft' }] }
  ] }), 1).structures({ x: 0, z: 0 });
  const tests = [
    [sites.map(s => s.kind).join(',') === 'court,shaft', 'great catalogue includes the court and shaft, not a lesser atrium'],
    ...require('./world-reveal.js').instrumentTests(),
    ...require('./world-eye.js').instrumentTests(),
    [!ramp.pose(10.01, toe.feet, 9.99, 'drop') && beforeLip?.mode === 'walk' &&
      Math.abs(beforeLip.feet - 0.0603) < EPS && afterLip?.mode === 'drop' && afterLip.feet === toe.feet &&
      !samplePose(lip, ramp, toe, 'drop', 12.1, toe.feet, 10.02),
      'sloping lip: follow the last 0.3 mm rise, stay in air over a 2.5 m fall, reject the wall'],
    [a && b && !post.pose(10.025, 0, 10.299) &&
      landingContact(body, post, 10.025, 0, 10.299, a, b)?.z === 10.3 &&
      !landingContact(body, post, 10.025, 0, 10.28, a, b),
      'two clear level poses: resolve a 1 mm post graze, not a 2 cm penetration'],
    [diagonal && !post.pose(x, 0, z) && Math.hypot(diagonal.x - 10.05, diagonal.z - 10) >= RADIUS &&
      Math.hypot(diagonal.x - x, diagonal.z - z) < 0.0011,
      'diagonal graze between clear poses: project a 1 mm contact outside the full post radius'],
    [post.pose(9.702, 0, 10.228) && !post.pose(9.749, 0, 10.115),
      'rail corner: 37.5 cm clear of centre passes, 27.6 cm blocks'],
    [landingContact(stairBody, risers, 63.74, 0.45, 4.78, tread, tread)?.feet === 0.6 &&
      !landingContact(stairBody, risers, 63.9, 0.45, 4.78, tread, tread),
      'tread tangent at 64 m: resolve a 4 cm contact, never a 20 cm penetration'],
    [side && foot && !risers.pose(12.28, 0, 8.303) &&
      landingContact(stairBody, risers, 12.28, 0, 8.303, side, foot)?.x === 12.3 &&
      !landingContact(stairBody, risers, 12.28, 0, 8.67, side, foot),
      'level carpet beside a short stair: follow the second riser tangent only within the crossing'],
    [risers.pose(10, 0, 7.98)?.feet === 0 && !risers.pose(8.26, 0, 7.98),
      'toe reaches the second riser while the heel is still on carpet'],
    [risers.pose(10, 0.36, 8.49)?.feet === 0.36 && !risers.pose(8.26, 0.36, 8.49),
      'two 18 cm risers touch the body on a 25 cm tread; a side wall still blocks'],
    [where.length === 1 && where[0].x < 12, `hidden turn: ${where.length} reveal(s)${detail}`],
    [turn.path.some((p) => p.x > 66) && !where.some((p) => p.x > 66), 'wide room reached, zero reveals'],
    [flat.eye.outside === 0 && flat.reveal.count === 0, `flat 2.6 m: ${pct(flat)} outside, ${flat.reveal.count} reveals`],
    [hall.eye.outside > 0 && hall.path.some((p) => p.floor < p.datum), `tall hall and sunken floor: ${pct(hall)} outside`],
    [onsets.join(',') === '20,390', `10 s persistence and five-minute memory: ${onsets.join(',')} s`],
    [leaveTime >= 0 && leaveTime <= 60 && cells.size < 0.05 * 60 * 48 && lowMetres <= 10,
      `three exits: left in ${leaveTime.toFixed(1)} s of 60 s, ${cells.size}/2880 floor cells, ${lowMetres.toFixed(1)} m crouched`]
  ];
  for (const [ok, label] of tests) console.log(`${ok ? 'ok  ' : 'FAIL'} synthetic ${label}`);
  return { rows, ok: tests.every(([ok]) => ok) };
}

function parse(args) {
  const opts = { seed: 42, seeds: 10, minutes: 20 };
  while (args.length) {
    const arg = args.shift();
    if (['--fixture', '--selftest', '--help'].includes(arg)) opts[arg.slice(2)] = true;
    else if (['--seed', '--seeds', '--minutes'].includes(arg)) opts[arg.slice(2)] = Number(args.shift());
    else if (['--trace', '--sheet'].includes(arg) && args[0] && !args[0].startsWith('--')) opts[arg.slice(2)] = args.shift();
    else if (arg === '--start') {
      const xyz = (args.shift() || '').split(',').map(Number);
      if (![2, 3].includes(xyz.length) || !xyz.every(Number.isFinite)) throw new Error('expected --start X,Z[,FEET]');
      opts.start = { x: xyz[0], z: xyz[1], feet: xyz[2] ?? 0 };
    } else throw new Error(`unknown or incomplete flag: ${arg}`);
  }
  if (!Number.isSafeInteger(opts.seed) || !Number.isSafeInteger(opts.seeds) || opts.seeds < 1 ||
    !Number.isFinite(opts.minutes) || opts.minutes * 60 * SPEED < 1) throw new Error('expected integer seed, positive count and at least 1 m of walking');
  if (opts.fixture && opts.selftest) throw new Error('use --fixture or --selftest, not both');
  return opts;
}

function main(name) {
  const tag = `world-${name}`;
  try {
    const opts = parse(process.argv.slice(2));
    if (opts.help) {
      console.log(`node tools/level0/${tag}.js [--seed 42] [--seeds 10] [--minutes 20] [--start X,Z[,FEET]]
  [--trace all.json] [--sheet first.png] [--fixture | --selftest]
  Generated worlds are scored; --fixture is a synthetic smoke walk only.`);
      return;
    }
    const check = name === 'eye' ? require('./world-eye.js') : require('./world-reveal.js');
    let rows = [], ok = true;
    if (opts.selftest) {
      ({ rows, ok } = selftest(opts));
    } else {
      if (!opts.fixture && !fs.existsSync(`${__dirname}/../../level0/world/20-generate.js`)) {
        throw new Error('level0/world/20-generate.js missing; use --fixture for synthetic smoke only');
      }
      const gen = opts.fixture ? null : require('../../level0/world/20-generate.js');
      const source = gen ? 'generated' : 'synthetic fixture';
      const seconds = opts.minutes * 60, distance = Math.floor(seconds * SPEED);
      console.log(`${tag} ${source}: ${opts.seeds} seeds, ${opts.minutes} minutes each`);
      for (let n = 0; n < opts.seeds; n++) {
        const seed = opts.seed + n;
        let world, row;
        try {
          world = gen ? gen.create(seed, { maxTiles: 192, maxDistricts: 24 }) : Sheet.fixture(seed);
          const start = opts.start || (opts.fixture ? { x: 64, z: 54, feet: 26 } : null);
          const flatOnly = name === 'reveal' && !opts.trace && (n !== 0 || !opts.sheet);
          row = survey(world, { start, describe: gen?.describe, distance, seconds, source, flatOnly });
        } catch (e) {
          console.error(`FAIL seed ${seed}: ${e.message}`);
          ok = false;
          continue;
        }
        const stat = check.summary([row[name]], false);
        console.log(`${opts.fixture || stat.ok ? 'ok  ' : 'FAIL'} seed ${seed} path/straight ${row.ratio.toFixed(2)}, ${stat.text}`);
        if (!n && opts.sheet) overlay(world, row, opts.sheet);
        if (!opts.trace) delete row.path;
        rows.push(row);
      }
      if (rows.length) {
        const total = check.summary(rows.map((row) => row[name]));
        ok = ok && (opts.fixture || total.ok);
        console.log(`${opts.fixture ? 'synthetic smoke, not scored' : 'aggregate'} (${rows.length}/${opts.seeds} walks): ${total.text}`);
      }
    }
    if (opts.trace) fs.writeFileSync(opts.trace, JSON.stringify(rows) + '\n');
    console.log(`${tag} ${ok ? 'ok' : 'FAIL'}`);
    if (!ok) process.exitCode = 1;
  } catch (e) {
    console.error(`${tag} FAIL: ${e.message}`);
    process.exitCode = 1;
  }
}

module.exports = { walk, ratio, survey, main };
