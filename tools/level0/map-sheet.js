#!/usr/bin/env node
/* node tools/level0/map-sheet.js [--corner | --upper-return] [--seed N] [--out DIR]
 * Collapse the deep raster through product views; write its floor plan, eight
 * subject frames, a same-pose recall pair, and a per-chunk census.
 * --corner instead searches for and renders a walkable depth reveal (seed 42 by default).
 * --upper-return walks a stacked overlook there and back and renders the same lower landmark from both floors.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { isDeepStrictEqual } = require('node:util');
const { ROOT, loadRenderer, requireQuantum, requireArch } = require('../lib/engine.js');
const Body = require('../../level0/feel/body.js');
const { BODY_R, STAND_EYE, STAND_H } = Body;
const Q = requireQuantum();
const Arch = requireArch();

const SEED = 20261109, FIRST = 2, LAST = 13, CS = 16;
const WINDOW_RADIUS = 2; // The renderer traces into a 5 x 5 chunk window.
const VIEW = { w: 1440, h: 900, pitch: 0, ey: 1.6 };
const W = 480, H = 320, KF = 0.5 * Math.sqrt(W * H) / (W * Math.tan(37 * Math.PI / 180));
const idOf = (cx, cz) => cx + ',' + cz;
const cellOf = (x, z) => Math.floor(z) * CS + Math.floor(x);
const cellX = (i) => i % CS + 0.5;
const cellZ = (i) => (i / CS | 0) + 0.5;
const yawTo = (dx, dz) => Math.atan2(dx, dz) * 180 / Math.PI;

class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
}
function load() {
  const win = { Arch };
  loadRenderer(ROOT, ['window', 'ImageData', 'performance', 'Map'], [win, ImageData, performance, Map]);
  return win.Level0;
}
function png(w, h, rgba) {
  const crc = (b) => {
    let c = ~0;
    for (let i = 0; i < b.length; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
    return (~c) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function makeScene(seed) {
  const L = load();
  L.setSeed(seed, true);
  const sys = Q.create({ seed, edgeOf: (cx, cz, s) => L.edgeFor(cx, cz, s), far: 52 });
  L.setPlanSource((cx, cz) => sys.layout(idOf(cx, cz)));
  let dirty = false;
  function invalidate(cx, cz) {
    L.invalidate(cx, cz);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(cx + dx, cz + dz);
    dirty = true;
  }
  function view(pose, t) {
    const res = sys.view({ ...VIEW, ...pose }, t);
    for (const { id } of res.changed) {
      const [cx, cz] = id.split(',').map(Number);
      invalidate(cx, cz);
    }
  }
  function refresh() {
    if (dirty) { L.refresh(); dirty = false; }
  }
  return { L, sys, view, refresh, invalidate };
}

function scene(seed) {
  const s = makeScene(seed), { L, sys, view, refresh } = s;
  const chunks = [];
  let t = 0;
  for (let cz = FIRST; cz <= LAST; cz++) for (let cx = FIRST; cx <= LAST; cx++) {
    const id = idOf(cx, cz), x = cx * CS, z = cz * CS;
    for (const yaw of [0, 90, 180, 270]) {
      view({ x: x + 8, z: z + 8, yaw }, t);
      t += 50;
    }
    const depth = L.depthOf(cx, cz), plan = sys.layout(id);
    if (depth >= 3 && !plan) throw new Error('view did not collapse ' + id);
    chunks.push({ id, cx, cz, x, z, depth, plan });
  }
  // During the sweep no pixels are drawn. Apply the accumulated invalidations once.
  refresh();
  return { ...s, chunks, t };
}

function settle(L, x, z, ey) {
  L.focus(x, z, ey);
  for (let i = 0; i < 4000 && (L.bakeStep(1e9) & 1); i++);
  if (L.bakeStep(0) & 1) throw new Error('bake queue did not empty');
}

const deep = (ch) => ch.depth >= 3;
const largestRoom = (plan) => plan?.rooms.reduce((best, room) => !best || room.cells > best.cells ? room : best, null) ?? null;
function roomState(plan, room) {
  if (room.ids.some((i) => plan.lamp[i] === 1)) return 'on';
  return room.ids.some((i) => plan.lamp[i] === 3) ? 'dim' : 'dead';
}

// Each run starts after a seam that closes the spine lane and ends at the next one.
function spineRuns(chunks, seed) {
  const byId = new Map(chunks.map((ch) => [ch.id, ch]));
  const spine = (ch) => ['spine', 'core'].includes(ch?.plan?.macro?.role) ? ch.plan.macro.spine : null;
  const sameCluster = (a, b) => Arch.clusterOf(a.cx, a.cz, seed).id === Arch.clusterOf(b.cx, b.cz, seed).id;
  function joins(a, b, s) {
    const next = spine(b);
    if (!next || next.alongX !== s.alongX || next.lane !== s.lane || next.width !== s.width || !sameCluster(a, b)) return false;
    const mask = a.plan.seam[s.alongX ? 'E' : 'S'], facing = b.plan.seam[s.alongX ? 'W' : 'N'];
    for (let i = s.lane; i < s.lane + s.width; i++) if (!mask[i] || !facing[i]) return false;
    return true;
  }
  const runs = [];
  for (const ch of chunks) {
    const s = spine(ch);
    if (!s) continue;
    const dx = +s.alongX, dz = 1 - dx;
    const prev = byId.get(idOf(ch.cx - dx, ch.cz - dz));
    if (spine(prev) && joins(prev, ch, s)) continue;
    const run = [ch];
    let last = ch, next;
    while (joins(last, next = byId.get(idOf(last.cx + dx, last.cz + dz)), s)) {
      run.push(next);
      last = next;
    }
    if (run.length >= 2) runs.push(run);
  }
  return runs;
}

function paint(img, x, z, r, g, b) {
  if (x < 0 || z < 0 || x >= img.width || z >= img.height) return;
  const k = (z * img.width + x) * 4;
  img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
}
function topdown(L, chunks) {
  const scale = 4, size = (LAST - FIRST + 1) * CS * scale;
  const img = new ImageData(size, size);
  const offset = FIRST * CS * scale;
  const lamps = [], walls = [];
  for (const { cx, cz, x, z, plan } of chunks) {
    const cells = plan || L.chunkInfo(cx, cz);
    const spine = ['spine', 'core'].includes(plan?.macro?.role) ? plan.macro.spine : null;
    const ox = x * scale - offset, oz = z * scale - offset;
    for (let i = 0; i < CS * CS; i++) {
      const lx = i % CS, lz = i / CS | 0, px = ox + lx * scale, pz = oz + lz * scale;
      const shade = cells.solid[i] ? 27 : Math.max(45, Math.min(148, 92 + 25 * (cells.fl?.[i] ?? 0)));
      const lane = spine?.alongX ? lz : lx;
      const blue = !cells.solid[i] && spine && lane >= spine.lane && lane < spine.lane + spine.width;
      for (let dz = 0; dz < scale; dz++) for (let dx = 0; dx < scale; dx++) {
        paint(img, px + dx, pz + dz, shade - (blue ? 24 : 0), shade, shade + (blue ? 55 : 0));
      }
      const code = cells.lamp[i];
      if (code >= 1 && code <= 3) lamps.push([px + 1, pz + 1, code]);
    }
    for (const s of plan?.planSegs || []) walls.push([ox, oz, s]);
  }
  for (const [ox, oz, s] of walls) {
    const n = Math.ceil(Math.hypot(s.bx - s.ax, s.bz - s.az) * scale);
    for (let j = 0; j <= n; j++) {
      const t = n ? j / n : 0;
      paint(img, ox + Math.floor((s.ax + t * (s.bx - s.ax)) * scale),
        oz + Math.floor((s.az + t * (s.bz - s.az)) * scale), 255, 255, 255);
    }
  }
  const colors = [null, [255, 234, 81], [129, 34, 38], [255, 148, 44]];
  for (const [x, z, code] of lamps) for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) {
    paint(img, x + dx, z + dz, ...colors[code]);
  }
  return img;
}

const DIRS = Array.from({ length: 16 }, (_, i) => {
  const a = i * Math.PI / 8;
  return [Math.cos(a), Math.sin(a)];
});
function clearEye(L, x, z, ey) {
  if (L.isSolid(Math.floor(x), Math.floor(z)) || ey < L.floorAt(x, z) + 0.25 || ey > L.ceilAt(x, z) - 0.18) return false;
  const [px, pz, overlap] = L.segPush(x, z, 0.32);
  if (overlap || Math.hypot(px - x, pz - z) > 0.008) return false;
  return DIRS.every(([dx, dz]) => L.probeRay(x, ey, z, dx, 0, dz).t >= 0.32);
}
function eyeAt(L, ch, lx, lz) {
  const x = ch.x + lx, z = ch.z + lz, ey = L.floorAt(x, z) + 1.6;
  return clearEye(L, x, z, ey) ? { x, z, ey, pitch: 0 } : null;
}
function aimOpen(L, eye) {
  let best = -1, yaw = 0;
  for (const [dx, dz] of DIRS) {
    const t = L.probeRay(eye.x, eye.ey, eye.z, dx, 0, dz).t;
    if (t > best) { best = t; yaw = yawTo(dx, dz); }
  }
  return { ...eye, yaw };
}
function roomEyes(L, ch, room) {
  L.focus(ch.x + 8, ch.z + 8);
  const near = (i) => (cellX(i) - room.x) ** 2 + (cellZ(i) - room.z) ** 2;
  const cells = room.ids.slice().sort((a, b) => near(a) - near(b));
  return (function* () {
    if (room.ids.includes(cellOf(room.x, room.z))) {
      const eye = eyeAt(L, ch, room.x, room.z);
      if (eye) yield eye;
    }
    for (const i of cells) {
      const eye = eyeAt(L, ch, cellX(i), cellZ(i));
      if (eye) yield eye;
    }
  })();
}
function roomPose(L, ch, room) {
  if (!room) return null;
  for (const eye of roomEyes(L, ch, room)) return aimOpen(L, eye);
  return null;
}

// Plans carry no door records: recover the gaps between collinear plan walls, and
// identify the room on each side by cell.
function roomDoors(plan) {
  const roomAt = new Array(CS * CS);
  for (const r of plan.rooms) for (const i of r.ids) roomAt[i] = r;
  const lines = new Map();
  for (const s of plan.planSegs) {
    if (s.seam) continue;
    const alongX = Math.abs(s.az - s.bz) < 1e-5;
    if (!alongX && Math.abs(s.ax - s.bx) >= 1e-5) continue;
    const at = alongX ? s.az : s.ax, key = +alongX + ',' + at.toFixed(4);
    if (!lines.has(key)) lines.set(key, { alongX, at, spans: [] });
    const a = alongX ? s.ax : s.az, b = alongX ? s.bx : s.bz;
    lines.get(key).spans.push([Math.min(a, b), Math.max(a, b)]);
  }
  const doors = [];
  for (const { alongX, at, spans } of lines.values()) {
    spans.sort((a, b) => a[0] - b[0]);
    let end = spans[0][1];
    for (const [a, b] of spans) {
      const width = a - end, mid = (a + end) / 2;
      end = Math.max(end, b);
      if (width < 0.65 || width > 3) continue;
      const x = alongX ? mid : at, z = alongX ? at : mid;
      function side(sign) {
        for (const d of [0.55, 1.05, 1.55, 2.05]) {
          const u = at + sign * d, rx = alongX ? mid : u, rz = alongX ? u : mid;
          if (u < 0 || u >= CS) break;
          const room = roomAt[cellOf(rx, rz)];
          if (room) return { room, x: rx, z: rz };
        }
        return null;
      }
      const lo = side(-1), hi = side(1);
      if ((lo || hi) && lo?.room !== hi?.room) doors.push({ x, z, width, alongX, lo, hi });
    }
  }
  return doors.sort((a, b) => b.width - a.width);
}
function doorPose(L, ch, door, from) {
  for (const eye of roomEyes(L, ch, from.room)) {
    const dx = ch.x + door.x - eye.x, dz = ch.z + door.z - eye.z, d = Math.hypot(dx, dz);
    if (d < 1.1 || Math.hypot(eye.x - ch.x - from.room.x, eye.z - ch.z - from.room.z) > 3) continue;
    if (L.probeRay(eye.x, eye.ey, eye.z, dx / d, 0, dz / d).t >= d) return { ...eye, yaw: yawTo(dx, dz) };
  }
  return null;
}

function darkDoorShot(L, ch, door, from, to, sign, corridor) {
  const { plan } = ch;
  if (!to || (to.room.light ?? (roomState(plan, to.room) === 'dead' ? 2 : -1)) !== 2 ||
      roomState(plan, to.room) !== 'dead') return null;
  if (!corridor && (!from || (from.room.light ?? 0) !== 0 || roomState(plan, from.room) !== 'on')) return null;
  const spine = corridor && plan.macro?.role === 'spine' ? plan.macro.spine : null;
  if (corridor && !spine) return null;
  L.focus(ch.x + 8, ch.z + 8);
  const nx = door.alongX ? 0 : sign, nz = door.alongX ? sign : 0;
  const inChunk = (x, z) => x >= 0 && z >= 0 && x < CS && z < CS;
  const inBand = (x, z) => {
    const v = spine.alongX ? z : x;
    return v >= spine.lane && v < spine.lane + spine.width;
  };
  let best = null;
  for (const back of corridor ? [2.5, 2, 1.5, 1] : [2.5, 2.15, 2.85, 3.25, 1.8]) for (const slide of [0, -0.45, 0.45, -0.9, 0.9]) {
    const x = door.x + nx * back + nz * slide, z = door.z + nz * back + nx * slide;
    if (!inChunk(x, z)) continue;
    if (corridor) {
      if (!inBand(x, z) || !plan.lamp.some((code, i) => code === 1 &&
        inBand(cellX(i), cellZ(i)) && Math.hypot(cellX(i) - x, cellZ(i) - z) < 4)) continue;
    } else if (!from.room.ids.includes(cellOf(x, z))) continue;
    const eye = eyeAt(L, ch, x, z);
    if (!eye) continue;
    const dx = door.x - x, dz = door.z - z, d = Math.hypot(dx, dz), ux = dx / d, uz = dz / d;
    const reach = L.probeRay(eye.x, eye.ey, eye.z, ux, 0, uz).t;
    for (const far of [4.5, 3.5, 2.5, 1.75]) {
      const tx = door.x + far * ux, tz = door.z + far * uz;
      if (reach < d + far || !inChunk(tx, tz) || !to.room.ids.includes(cellOf(tx, tz))) continue;
      const score = far + door.width - Math.abs(back - 2.5) - Math.abs(slide) * 0.5;
      if (!best || score > best.score) best = { ch, pose: { ...eye, yaw: yawTo(dx, dz) },
        near: [eye.x + ux, eye.z + uz], far: [ch.x + tx, ch.z + tz], score };
      break;
    }
  }
  return best;
}
function spinePose(L, ch, sign, except) {
  const { alongX, lane, width } = ch.plan.macro.spine;
  L.focus(ch.x + 8, ch.z + 8);
  const v = lane + width / 2, dx = alongX ? sign : 0, dz = alongX ? 0 : sign;
  let best = null, reach = 0;
  for (const u0 of [1.5, 2.5, 3.5, 4.5, 6.5]) {
    const u = sign > 0 ? u0 : CS - u0;
    const eye = eyeAt(L, ch, alongX ? u : v, alongX ? v : u);
    if (!eye || (eye.x === except?.x && eye.z === except?.z)) continue;
    const t = L.probeRay(eye.x, eye.ey, eye.z, dx, 0, dz).t;
    if (t > reach) { reach = t; best = { ...eye, yaw: yawTo(dx, dz) }; }
  }
  return reach >= 3 ? { pose: best, reach } : null;
}

function corePose(L, ch, sign) {
  const { alongX, lane, width } = ch.plan.macro.spine;
  L.focus(ch.x + 8, ch.z + 8);
  const dx = alongX ? sign : 0, dz = alongX ? 0 : sign;
  let best = null;
  for (const back of [3, 2.5, 3.5, 2, 4]) for (const slide of [0.13, -0.35, 0.45]) {
    const u = sign > 0 ? CS - back : back, v = lane + width / 2 + slide;
    const eye = eyeAt(L, ch, alongX ? u : v, alongX ? v : u);
    if (!eye) continue;
    const intoHall = L.probeRay(eye.x, eye.ey, eye.z, dx, 0, dz).t - back;
    const score = Math.min(intoHall, 10) - 2 * Math.abs(back - 3) - Math.abs(slide);
    if (intoHall >= 2 && (!best || score > best.score)) best = { ch, pose: { ...eye, yaw: yawTo(dx, dz) }, score };
  }
  return best;
}

function frameSubjects(L, chunks, seed) {
  const isSpine = (ch) => ch?.plan.macro?.role === 'spine';
  const runs = spineRuns(chunks, seed);
  const ends = [];
  let intoCore = null;
  for (const run of runs) {
    const core = run.findIndex((ch) => ch.plan.macro.role === 'core');
    if (core >= 0) for (const sign of [1, -1]) {
      const ch = run[core - sign];
      if (!isSpine(ch)) continue;
      const shot = corePose(L, ch, sign);
      if (shot && (!intoCore || shot.score > intoCore.score)) intoCore = shot;
    }
    for (const [ch, sign] of [[run[0], 1], [run.at(-1), -1]]) {
      if (!isSpine(ch)) continue;
      const shot = spinePose(L, ch, sign);
      if (shot) ends.push({ ...shot, ch, sign, cluster: Arch.clusterOf(ch.cx, ch.cz, seed).id });
    }
  }
  // Prefer an independent spine in each frame, away from the core shot's cluster.
  const coreCluster = intoCore && Arch.clusterOf(intoCore.ch.cx, intoCore.ch.cz, seed).id;
  ends.sort((a, b) => (a.cluster === coreCluster) - (b.cluster === coreCluster) || b.reach - a.reach);
  const corridors = [], clusters = new Set(), spare = [];
  for (const end of ends) {
    if (end.ch === intoCore?.ch || clusters.has(end.cluster)) spare.push(end);
    else { corridors.push(end); clusters.add(end.cluster); }
  }
  for (const end of spare) {
    if (corridors.length >= 2) break;
    const other = end.ch === intoCore?.ch ? intoCore.pose : undefined;
    const shot = other ? spinePose(L, end.ch, end.sign, other) : end;
    if (shot) corridors.push({ ...shot, ch: end.ch });
  }
  const corridorShots = [corridors[0], corridors[1], intoCore].filter(Boolean);
  const sameEye = (a, b) => a.x === b.x && a.z === b.z;
  const darkShots = [], corridorDarkShots = [], wingShots = [];
  for (const ch of chunks) {
    const wing = ch.plan.macro?.role === 'wing';
    const triedRooms = new Set();
    let darkShot = null, corridorDarkShot = null, wingShot = null;
    for (const door of roomDoors(ch.plan)) {
      for (const [from, to, sign] of [[door.lo, door.hi, -1], [door.hi, door.lo, 1]]) {
        const shot = darkDoorShot(L, ch, door, from, to, sign, false);
        if (shot && (!darkShot || shot.score > darkShot.score)) darkShot = shot;
        if (!darkShot && isSpine(ch)) {
          const fallback = darkDoorShot(L, ch, door, from, to, sign, true);
          if (fallback && !corridorShots.some((s) => sameEye(s.pose, fallback.pose)) &&
              (!corridorDarkShot || fallback.score > corridorDarkShot.score)) corridorDarkShot = fallback;
        }
        if (!wing || !from || wingShots.length === 2 || wingShot || triedRooms.has(from.room)) continue;
        triedRooms.add(from.room); // Doors are ordered widest first; try only this room's largest.
        const pose = doorPose(L, ch, door, from);
        if (pose) wingShot = { ch, pose };
      }
    }
    if (darkShot && !corridorShots.some((s) => sameEye(s.pose, darkShot.pose))) darkShots.push(darkShot);
    if (corridorDarkShot) corridorDarkShots.push(corridorDarkShot);
    if (wingShot) wingShots.push(wingShot);
  }
  // Compare baked light on the visible floor either side of the door, not just circuit labels.
  function pickDark(candidates) {
    let best = null, bestScore = 0;
    candidates.sort((a, b) => b.score - a.score);
    for (const shot of candidates.slice(0, 8)) {
      if (wingShots.some((s) => sameEye(s.pose, shot.pose))) continue;
      settle(L, shot.pose.x, shot.pose.z);
      const near = L.lightAt(...shot.near), far = L.lightAt(...shot.far);
      const score = Math.max(0, near - far) * near * shot.score;
      if (score > bestScore) { best = shot; bestScore = score; }
    }
    return best;
  }
  function openDarkShot() {
    let best = null;
    for (const ch of chunks) {
      if (ch.depth < 4 || corridorShots.some((s) => s.ch.id === ch.id) || wingShots.some((s) => s.ch.id === ch.id)) continue;
      settle(L, ch.x + 8, ch.z + 8);
      for (const lz of [3.5, 8.5, 12.5]) for (const lx of [3.5, 8.5, 12.5]) {
        const eye = eyeAt(L, ch, lx, lz);
        if (!eye) continue;
        const near = L.lightAt(eye.x, eye.z);
        if (near < 0.45) continue;
        for (const [dx, dz] of DIRS) {
          const reach = L.probeRay(eye.x, eye.ey, eye.z, dx, 0, dz).t;
          if (reach < 10) continue;
          const far = L.lightAt(eye.x + dx * 8.5, eye.z + dz * 8.5);
          if (far > 0.06) continue;
          const score = (near - far * 4) * near + Math.min(reach, 20) * 0.04;
          if (!best || score > best.score) best = { ch, pose: { ...eye, yaw: yawTo(dx, dz) }, score };
        }
      }
      if (best && best.score > 1.2) break;
    }
    return best;
  }
  const intoDead = pickDark(darkShots) || pickDark(corridorDarkShots) || openDarkShot();
  const used = new Set([...corridorShots, ...wingShots, intoDead].filter(Boolean).map((shot) => shot.ch.id));
  function atDepth(test) {
    for (const ch of chunks) if (test(ch.depth) && !used.has(ch.id)) {
      const pose = roomPose(L, ch, largestRoom(ch.plan));
      if (pose) { used.add(ch.id); return { ch, pose }; }
    }
    return null;
  }
  const shots = [
    ['spine 1', corridors[0]], ['spine 2', corridors[1]], ['toward core', intoCore],
    ['wing 1', wingShots[0]], ['wing 2', wingShots[1]], ['lit into dead', intoDead],
    ['depth 3', atDepth((d) => d === 3)], ['depth 6+', atDepth((d) => d >= 6)],
  ];
  let i = 0;
  return shots.map(([subject, shot]) => {
    if (shot) return { ...shot, subject };
    while (i < chunks.length) {
      const ch = chunks[i++];
      if (used.has(ch.id)) continue;
      const pose = roomPose(L, ch, largestRoom(ch.plan));
      if (pose) return { ch, pose, subject: 'fallback for ' + subject };
    }
    throw new Error('no free room for ' + subject);
  });
}

function insideFrameWindow({ cx, cz }) {
  return cx >= FIRST + WINDOW_RADIUS && cx <= LAST - WINDOW_RADIUS &&
    cz >= FIRST + WINDOW_RADIUS && cz <= LAST - WINDOW_RADIUS;
}

function render(L, pose, bakeWindow = false) {
  settle(L, pose.x, pose.z, pose.ey);
  if (bakeWindow) {
    // settle bakes only the inner neighbours. Bake the outer ring too, then
    // copy that light into the active window before tracing the still.
    const [pcx, cz] = L.windowChunk();
    const cx = pcx + L.windowStorey() * Arch.level0.STOREY_SPAN;
    let updated = false;
    for (let z = cz - WINDOW_RADIUS; z <= cz + WINDOW_RADIUS; z++) {
      for (let x = cx - WINDOW_RADIUS; x <= cx + WINDOW_RADIUS; x++) {
        if (L.isBaked(x, z)) continue;
        while (!L.prebakeStep(x, z, 1e9));
        updated = true;
      }
    }
    if (updated) L.refresh();
  }
  const T = L.makeTarget(W, H);
  L.setRotation(pose.yaw, pose.pitch, 0);
  L.render(T, [pose.x, pose.ey, pose.z], Float64Array.from(L.R), 0, H, KF);
  return T.img.data;
}
function blit(img, pixels, x, y) {
  for (let j = 0; j < H; j++) img.data.set(pixels.subarray(j * W * 4, (j + 1) * W * 4), ((y + j) * img.width + x) * 4);
}

// Five-by-seven bitmap rows (base 32) keep the PNG caption dependency-free.
const FONT = {
  A: 'ehhvhhh', B: 'uhhuhhu', C: 'ehggghe', D: 'uhhhhhu', E: 'vgguggv', F: 'vgguggg',
  G: 'ehgnnhe', H: 'hhhvhhh', I: 'e44444e', J: '7222iic', K: 'hikokih', L: 'ggggggv',
  M: 'hrllhhh', N: 'hpljhhh', O: 'ehhhhhe', P: 'uhh uggg'.replace(' ', ''), Q: 'ehhhlid', R: 'uhhukih',
  S: 'fgg e11u'.replace(' ', ''), T: 'v444444', U: 'hhhh hhe'.replace(' ', ''), V: 'hhhhha4', W: 'hhhllrh',
  X: 'hha4ahh', Y: 'hha4444', Z: 'v1248gv', '-': '000v000', ':': '0440440',
  0: 'ehjlphe', 1: '4c4444e', 2: 'eh1248v', 3: 'u11e11u', 4: '26aiv22', 5: 'vggu11u',
  6: 'eggu hhe'.replace(' ', ''), 7: 'v124888', 8: 'ehhehhe', 9: 'ehhf11e',
};
function caption(img, x, text, y = H, width = W) {
  for (let z = y; z < img.height; z++) for (let u = x; u < x + width; u++) paint(img, u, z, 21, 21, 21);
  let left = x + 8;
  for (const c of text.toUpperCase()) {
    const glyph = FONT[c];
    if (glyph) for (let j = 0; j < 7; j++) {
      const row = parseInt(glyph[j], 32);
      for (let i = 0; i < 5; i++) if (row & (16 >> i)) {
        for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) paint(img, left + i * 2 + dx, y + 4 + j * 2 + dz, 240, 240, 240);
      }
    }
    left += 12;
  }
}
function returnPair(s, chunks) {
  const { L, sys } = s;
  let t = s.t;
  const ordered = chunks.slice().sort((a, b) =>
    Number(insideFrameWindow(b)) - Number(insideFrameWindow(a)) ||
    Number(b.plan.macro?.role === 'wing') - Number(a.plan.macro?.role === 'wing'));
  let fallback;
  function sheet({ ch, first, last, before, after }, changed) {
    const img = new ImageData(W * 2, H + 22);
    blit(img, before, 0, 0);
    blit(img, after, W, 0);
    caption(img, 0, `Tier: ${first.recallTier}  Loss: ${first.recallLoss}`);
    caption(img, W, changed ? `Tier: ${last.recallTier}  Loss: ${last.recallLoss}` : 'No changed same-pose pair found');
    console.log(`return: ${ch.id} ${first.recallTier}/${first.recallLoss} -> ${last.recallTier}/${last.recallLoss}` +
      (changed ? ' (geometry changed)' : ' (no changed same-pose pair found)'));
    return img;
  }
  for (const ch of ordered) {
    const home = roomPose(L, ch, largestRoom(sys.layout(ch.id)));
    if (!home) continue;
    const bakeWindow = insideFrameWindow(ch);
    // Try several absences at the same eye before moving on, including regions
    // already at maximum recall loss: a later collapse can still change walls.
    for (const absence of [2600, 3850, 5100, 6350]) {
      s.view(home, t);
      s.refresh();
      if (!clearEye(L, home.x, home.z, home.ey)) { t += 50; break; }
      const first = sys.layout(ch.id), before = render(L, home, bakeWindow);
      s.view({ x: 8, z: 8, yaw: 0 }, t + 100);
      t += 100 + absence;
      s.view(home, t);
      t += 50;
      s.refresh();
      if (!clearEye(L, home.x, home.z, home.ey)) break;
      const last = sys.layout(ch.id);
      // The plan hash mixes in the recall labels, so a new hash alone doesn't
      // prove that the walls or the room section actually changed.
      const changed = !isDeepStrictEqual(first.segs, last.segs) ||
        !isDeepStrictEqual(first.fl, last.fl) || !isDeepStrictEqual(first.ceil, last.ceil);
      if (!changed && fallback) continue;
      const after = render(L, home, bakeWindow);
      const pair = { ch, first, last, before, after };
      if (changed && before.some((value, i) => value !== after[i])) return sheet(pair, true);
      fallback ??= pair;
    }
  }
  if (fallback) return sheet(fallback, false);
  throw new Error('no free same-pose recall pair');
}

function census(ch, L) {
  const { plan } = ch, cells = plan || L.chunkInfo(ch.cx, ch.cz), lampCounts = [0, 0, 0, 0, 0];
  for (const code of cells.lamp) lampCounts[code]++;
  return { cx: ch.cx, cz: ch.cz, depth: ch.depth,
    skeleton: plan?.skeleton ?? null, macroRole: plan?.macro?.role ?? null,
    largestRoomCells: largestRoom(plan)?.cells ?? 0, lampCounts };
}

const CORNER_SEED = 42, CORNER_CX = 5, CORNER_CZ = 2;
const CORNER_STEP = 0.05, CORNER_FAN = [-15, 0, 15], CORNER_DEPTH = 8;

function cornerWallRuns(plan) {
  // The plan contains centre lines clipped at cell boundaries, not whole walls.
  const lines = new Map(), runs = [];
  for (const s of plan.planSegs) {
    if (!s.thick || s.link || s.seam) continue;
    const vertical = s.ax === s.bx, fixed = vertical ? s.ax : s.az;
    const key = `${vertical},${fixed}`;
    if (!lines.has(key)) lines.set(key, { vertical, fixed, spans: [] });
    lines.get(key).spans.push(vertical ? [s.az, s.bz] : [s.ax, s.bx]);
  }
  for (const { vertical, fixed, spans } of lines.values()) {
    spans.sort((a, b) => a[0] - b[0]);
    let lo = spans[0][0], hi = -Infinity;
    for (const [a, b] of spans) {
      if (a > hi + 0.001 && hi >= lo) {
        runs.push({ vertical, fixed, lo, hi });
        lo = a;
      }
      hi = Math.max(b, hi);
    }
    runs.push({ vertical, fixed, lo, hi });
  }
  return runs;
}

function* cornerAssemblies(plan) {
  const runs = cornerWallRuns(plan);
  const near = (a, b) => Math.abs(a - b) <= 0.001;
  for (const [side, vertical, seam, dir] of [['W', true, 0, 1], ['N', false, 0, 1],
    ['E', true, CS, -1], ['S', false, CS, -1]]) {
    const mask = plan.seam[side];
    let door = null;
    for (let i = 0; i < CS;) {
      if (!mask[i]) { i++; continue; }
      const a = i;
      while (i < CS && mask[i]) i++;
      const width = i - a;
      if (a >= 2 && i <= CS - 2 && width >= 2 && width <= 7 && (!door || width > door.width)) {
        door = { mid: (a + i) / 2, width };
      }
    }
    if (!door) continue;
    const edge = door.mid < CS / 2 ? 1 : -1;
    for (const screen of runs) {
      const depth = (screen.fixed - seam) * dir;
      if (screen.vertical !== vertical || (!near(depth, 2.75) && !near(depth, 3.25))) continue;
      const tip = edge > 0 ? screen.hi : screen.lo, closed = edge > 0 ? screen.lo : screen.hi;
      const overhang = (tip - door.mid) * edge - door.width / 2;
      // planSegs stores the screen's centreline. A square return extends its
      // closed end by half a slab; a peeking screen instead falls short.
      const closedOverhang = (door.mid - closed) * edge - door.width / 2;
      if (overhang < 3 || ![0.75, 0.975, -0.25].some((length) => near(closedOverhang, length))) continue;
      for (const flank of runs) {
        if (flank.vertical === vertical) continue;
        const gap = (flank.fixed - tip) * edge;
        if (!near(gap, 2) && !near(gap, 2.5)) continue;
        const nearEnd = dir > 0 ? flank.lo : flank.hi;
        const farEnd = dir > 0 ? flank.hi : flank.lo;
        if (!near((nearEnd - seam) * dir, 1.25) || (farEnd - screen.fixed) * dir < CORNER_DEPTH - 0.001) continue;
        yield { side, seam, dir, edge, door, screen, tip, flank, gap, flankBeyondScreen: (farEnd - screen.fixed) * dir };
      }
    }
  }
}

function cornerClearance(L, route) {
  const feet = route[0].ey - STAND_EYE;
  // Nearest sample is at most half a step away. Inflate the standing body's
  // radius by that much and test the enclosing square for floor and headroom.
  const radius = BODY_R + CORNER_STEP / 2, eps = 1e-6;
  let minHeadroom = Infinity, maxHeadroom = 0, samples = 0, distance = 0;
  for (let k = 1; k < route.length; k++) {
    const a = route[k - 1], b = route[k], dx = b.x - a.x, dz = b.z - a.z;
    const length = Math.hypot(dx, dz), steps = Math.ceil(length / CORNER_STEP);
    distance += length;
    for (let n = k === 1 ? 0 : 1; n <= steps; n++) {
      const x = a.x + dx * n / steps, z = a.z + dz * n / steps;
      const [px, pz, overlap] = L.segPush(x, z, radius, feet, STAND_H + 0.05);
      if (overlap || Math.hypot(px - x, pz - z) > eps) return null;
      const [fx, fz] = L.propPush(x, z, radius, feet + 0.05, feet + STAND_H);
      if (Math.hypot(fx - x, fz - z) > eps) return null;
      for (let j = Math.floor(z - radius); j <= Math.floor(z + radius); j++) {
        for (let i = Math.floor(x - radius); i <= Math.floor(x + radius); i++) {
          // Within a cell the ceiling is a plane; its extrema on this box are at its corners.
          for (const sx of [Math.max(x - radius, i), Math.min(x + radius, i + 1 - eps)]) {
            for (const sz of [Math.max(z - radius, j), Math.min(z + radius, j + 1 - eps)]) {
              const sup = L.supportAt(sx, sz, feet), headroom = sup.ceilY - feet;
              if (sup.solid || sup.storey !== 0 || sup.slope > eps || Math.abs(sup.floorY - feet) > eps ||
                  headroom < STAND_H + 0.05 || headroom > 3.15) return null;
              minHeadroom = Math.min(minHeadroom, headroom);
              maxHeadroom = Math.max(maxHeadroom, headroom);
            }
          }
        }
      }
      samples++;
    }
  }
  return { bodyRadius: BODY_R, testedRadius: radius, bodyHeight: STAND_H, maxSampleStep: CORNER_STEP,
    distance, samples, feet, minHeadroom, maxHeadroom };
}

function cornerRays(L, pose) {
  return CORNER_FAN.map((offset) => {
    const a = (pose.yaw + offset) * Math.PI / 180;
    return L.probeRay(pose.x, pose.ey, pose.z, Math.sin(a), 0, Math.cos(a));
  });
}

function cornerWallHit(ch, screen, from, dx, dz, ray) {
  if (ray.hit !== 3) return false;
  const x = from.x - ch.x + ray.t * dx, z = from.z - ch.z + ray.t * dz;
  const fixed = screen.vertical ? x : z, along = screen.vertical ? z : x;
  // A tip is still part of the screen: the renderer can hit the shared endpoint
  // of its long face and cap on the final blocked step of a sweep.
  if (Math.abs(fixed - screen.fixed) > 0.24 || along < screen.lo - 0.001 || along > screen.hi + 0.001) return false;
  // Match the hit to a full-height face of that slab, not a nearer wall or a fitting.
  return ch.plan.segs.some((s) => s.thick && !s.link && s.y0 === undefined && (
    screen.vertical ? Math.abs(s.ax - x) < 0.001 && s.ax === s.bx && z >= s.az - 0.001 && z <= s.bz + 0.001
      : Math.abs(s.az - z) < 0.001 && s.az === s.bz && x >= s.ax - 0.001 && x <= s.bx + 0.001));
}

function cornerSight(L, ch, shot, before) {
  const { approach: start, reveal: end, assembly: { screen, flank, edge }, dx, dz } = shot;
  const after = cornerRays(L, end);
  if (after[1].t < CORNER_DEPTH || Math.max(after[0].t, after[2].t) < 5.5) return null;
  const a = 18 * Math.PI / 180;
  const fx = dx * Math.cos(a) + (screen.vertical ? 0 : edge * Math.sin(a));
  const fz = dz * Math.cos(a) + (screen.vertical ? edge * Math.sin(a) : 0);
  const sideWall = L.probeRay(end.x, end.ey, end.z, fx, 0, fz);
  if (!cornerWallHit(ch, flank, end, fx, fz, sideWall)) return null;
  const target = { x: end.x + dx * CORNER_DEPTH, y: end.ey, z: end.z + dz * CORNER_DEPTH };
  const length = Math.hypot(target.x - start.x, target.z - start.z);
  const tx = (target.x - start.x) / length, tz = (target.z - start.z) / length;
  const hidden = L.probeRay(start.x, start.ey, start.z, tx, 0, tz);
  if (hidden.t >= length || !cornerWallHit(ch, screen, start, tx, tz, hidden)) return null;
  return { fanDegrees: CORNER_FAN, before: before.map((r) => r.t), after: after.map((r) => r.t),
    flankHitAfter: sideWall.t, target, targetDistanceBefore: length, targetBlockedAtBefore: hidden.t };
}

function cornerBefore(L, ch, shot) {
  const rays = cornerRays(L, shot.approach);
  return rays[1].t >= 2.5 && rays[1].t <= 3.5 && rays.every((r) => r.t <= 5.5) &&
    cornerWallHit(ch, shot.assembly.screen, shot.approach, shot.dx, shot.dz, rays[1]) ? rays : null;
}

function cornerOpening(L, ch, shot) {
  const { route, dx, dz, assembly: { screen } } = shot;
  let prev = shot.approach;
  let prevRay = L.probeRay(prev.x, prev.ey, prev.z, dx, 0, dz);
  // Keep the establishing shot at the doorway, but capture the reveal at the
  // first long forward ray during the actual walk, not at the route's far end.
  for (let leg = 2; leg < route.length; leg++) {
    const a = route[leg - 1], b = route[leg], vx = b.x - a.x, vz = b.z - a.z;
    const distance = Math.hypot(vx, vz), steps = Math.ceil(distance / CORNER_STEP);
    for (let n = 1; n <= steps; n++) {
      const pose = { ...a, x: a.x + vx * n / steps, z: a.z + vz * n / steps };
      const ray = L.probeRay(pose.x, pose.ey, pose.z, dx, 0, dz);
      if (ray.t >= CORNER_DEPTH) {
        if (!cornerWallHit(ch, screen, prev, dx, dz, prevRay)) return null;
        const transition = { leg, blockedPose: prev, blockedDistance: prevRay.t, openDistance: ray.t,
          step: distance / steps };
        return { reveal: pose, transition };
      }
      prev = pose;
      prevRay = ray;
    }
  }
  return null;
}

function cornerApproach(L, ch, assemblies) {
  let best = null;
  for (const assembly of assemblies) {
    const { screen: { vertical, fixed }, seam, dir, edge, door, tip, gap } = assembly;
    const dx = vertical ? dir : 0, dz = vertical ? 0 : dir, yaw = yawTo(dx, dz);
    const point = (u, v) => ({ x: ch.x + (vertical ? u : v), z: ch.z + (vertical ? v : u) });
    for (const setback of [0.15, 0, 0.35]) {
      const start = point(seam - dir * setback, door.mid);
      const ey = L.floorAt(start.x, start.z) + STAND_EYE;
      const pose = (u, v) => ({ ...point(u, v), ey, yaw, pitch: 0 });
      const approach = pose(seam - dir * setback, door.mid);
      const shot = { assembly, approach, dx, dz };
      const before = cornerBefore(L, ch, shot);
      if (!before) continue;
      const entry = pose(seam - dir * 0.6, door.mid);
      for (const turnDepth of [0.85, 1.15, 1.45]) for (const offset of [0.75, 1, 1.25]) {
        const u = fixed - dir * turnDepth, v = tip + edge * offset;
        const route = [entry, approach, pose(u, door.mid), pose(u, v), pose(fixed + dir * 0.55, v)];
        const opening = cornerOpening(L, ch, { ...shot, route });
        if (!opening) continue;
        const candidate = { ...shot, route, ...opening };
        const sight = cornerSight(L, ch, candidate, before);
        if (!sight) continue;
        const score = Math.min(16, sight.after[1]) - Math.abs(3.1 - before[1].t) - 0.25 * Math.abs(gap / 2 - offset);
        if ((!best || score > best.score) && cornerClearance(L, route)) best = { ...candidate, score };
      }
    }
  }
  return best;
}

function cornerSheet(seed, out) {
  const { L, sys, view, refresh, invalidate } = makeScene(seed);
  const candidates = [];
  // The fitted wings displace some former ordinary corner assemblies.
  const radius = 24;
  for (let dz = -radius; dz <= radius; dz++) for (let dx = -radius; dx <= radius; dx++) candidates.push([dx, dz]);
  candidates.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  for (const [dx, dz] of candidates) {
    const cx = CORNER_CX + dx, cz = CORNER_CZ + dz, id = idOf(cx, cz);
    if (L.depthOf(cx, cz) < 3) continue;
    const prearm = (i, j) => {
      if (!sys.layout(idOf(i, j)) && sys.prearm(i, j, 0)) invalidate(i, j);
    };
    prearm(cx, cz);
    const plan = sys.layout(id);
    if (!plan) continue;
    const assemblies = [...cornerAssemblies(plan)];
    if (!assemblies.length) continue;
    // Fill the product trace windows only for chunks containing a matching assembly.
    const r = WINDOW_RADIUS + 1;
    for (let j = cz - r; j <= cz + r; j++) for (let i = cx - r; i <= cx + r; i++) prearm(i, j);
    const ch = { x: cx * CS, z: cz * CS, plan };
    refresh();
    L.focus(ch.x + CS / 2, ch.z + CS / 2);
    const shot = cornerApproach(L, ch, assemblies);
    if (!shot) continue;
    const { route, approach: before, reveal: after } = shot;
    [...route.slice(0, shot.transition.leg), after].forEach((pose, i) => view(pose, i * 500));
    refresh();
    L.focus(ch.x + CS / 2, ch.z + CS / 2);
    ch.plan = sys.layout(id);
    const clearance = cornerClearance(L, route);
    const opening = cornerOpening(L, ch, shot);
    if (!opening || opening.reveal.x !== after.x || opening.reveal.z !== after.z) {
      throw new Error(`first corner opening moved after observing chunk ${id}`);
    }
    L.focus(before.x, before.z);
    const rays = cornerBefore(L, ch, shot);
    L.focus(after.x, after.z);
    const sight = rays && cornerSight(L, ch, shot, rays);
    if (!clearance || !sight) {
      throw new Error(`corner proof no longer holds after observing chunk ${id}`);
    }
    fs.mkdirSync(out, { recursive: true });
    for (const [name, pose] of [['before', before], ['after', after]]) {
      fs.writeFileSync(path.join(out, `corner-${name}.png`), png(W, H, render(L, pose, true)));
    }
    console.log(JSON.stringify({ seed, chunk: id, plan: ch.plan.hash, assembly: shot.assembly, route,
      approach: before, reveal: after, transition: opening.transition, clearance, sight, out }, null, 2));
    return;
  }
  throw new Error(`no walkable short-to-long corner found near ${CORNER_CX},${CORNER_CZ} for seed ${seed}`);
}

const RETURN_DT = 1 / 60;
const RETURN_TOL = 0.08;

function returnSupport(L, body, height = STAND_H) {
  const feet = body.ey - body.eyeH;
  const support = L.supportAt(body.x, body.z, feet);
  // Roam eases the feet toward support even on a single stair riser; a drop
  // between storeys still fails on the first airborne frame.
  if (!Number.isFinite(feet) || body.air || body.climb || support.solid || body.segOverlap ||
      Math.abs(feet - support.floorY) > Arch.level0.STAIR_RISE + 0.025 || feet + height > support.ceilY + 0.02) {
    throw new Error(`upper return lost standing support at ${body.x}, ${feet}, ${body.z}`);
  }
  return support;
}

function walkUpperReturn(L, B, body, route, observe) {
  const stats = { frames: 0, distance: 0, risingFrames: 0, highestGrade: 0, stops: [] };
  for (const goal of route) {
    const distance = () => Math.hypot(goal.x - body.x, goal.z - body.z);
    if (distance() > RETURN_TOL) body.yaw = yawTo(goal.x - body.x, goal.z - body.z);
    observe(body);
    const step = (f) => {
      L.focus(body.x, body.z, body.ey);
      const { x, z } = body;
      B.step(body, { f, s: 0, jump: false, fast: false, crouch: false }, RETURN_DT);
      const support = returnSupport(L, body), travel = Math.hypot(body.x - x, body.z - z);
      stats.distance += travel;
      stats.frames++;
      if (travel > 0.001 && support.slope > 0.01) stats.risingFrames++;
      stats.highestGrade = Math.max(stats.highestGrade, support.slope);
    };
    const frameLimit = Math.ceil((distance() / Body.WALK * 2 + 4) / RETURN_DT);
    for (let frame = 0, d = distance(); d > RETURN_TOL; frame++, d = distance()) {
      if (frame >= frameLimit) {
        throw new Error(`upper return stuck before ${goal.name} at ${body.x}, ${body.ey - body.eyeH}, ${body.z}`);
      }
      body.yaw = yawTo(goal.x - body.x, goal.z - body.z);
      step(Math.min(1, 3 * d));
    }
    for (let frame = 0; frame < 30; frame++) step(0);
    const feet = body.ey - body.eyeH;
    if (distance() > RETURN_TOL || Math.abs(feet - goal.y) > RETURN_TOL) {
      throw new Error(`upper return missed ${goal.name}: wanted ${goal.x}, ${goal.y}, ${goal.z}, got ${body.x}, ${feet}, ${body.z}`);
    }
    stats.stops.push({ name: goal.name, x: body.x, y: feet, z: body.z, storey: returnSupport(L, body).storey });
  }
  return stats;
}


function upperReturnHit(L, pose, target) {
  L.focus(pose.x, pose.z, pose.ey);
  const dx = target.x - pose.x, dy = target.y - pose.ey, dz = target.z - pose.z;
  const distance = Math.hypot(dx, dy, dz);
  L.setRotation(pose.yaw, pose.pitch, 0);
  const [rx, ry, rz, ux, uy, uz, fx, fy, fz] = L.R;
  const depth = fx * dx + fy * dy + fz * dz, f = W * KF / depth;
  const screen = { x: W / 2 + f * (rx * dx + ry * dy + rz * dz),
    y: H / 2 - f * (ux * dx + uy * dy + uz * dz) };
  if (!(depth > 0 && 1 < screen.x && screen.x < W - 1 && 1 < screen.y && screen.y < H - 1)) {
    throw new Error(`upper return landmark is outside the rendered frame: ${JSON.stringify(screen)}`);
  }
  const hit = L.probeRay(pose.x, pose.ey, pose.z, dx / distance, dy / distance, dz / distance);
  if (hit.hit !== 3 || Math.abs(hit.t - distance) > 0.015) {
    throw new Error(`upper return missed its witness face at ${target.x},${target.y},${target.z}: first hit ${hit.hit} at ${hit.t}, expected wall at ${distance}`);
  }
  return { distance, hit, screen };
}

// The emitted wall faces, not merely the template's rectangles, must still
// exist after collapse and reachability repair.
function returnWallFace(plan, x, z, y, bounded) {
  const eps = 0.002;
  return plan.segs.find((s) => s.thick && !s.link && (s.y0 !== undefined) === bounded &&
    (!bounded || s.y0 + eps < y && y < s.y1 - eps) &&
    (Math.abs(s.ax - s.bx) < eps
      ? Math.abs(x - s.ax) < eps && z >= s.az - eps && z <= s.bz + eps
      : Math.abs(z - s.az) < eps && x >= s.ax - eps && x <= s.bx + eps));
}

function upperReturnAperture(pose, target, slot, ch, plans) {
  const { axis, planes, lo, hi, bottom, top } = slot;
  const across = axis === 'x' ? 'z' : 'x';
  const yBase = ch.upper * Arch.level0.STOREY_H;
  const delta = target[axis] - pose[axis];
  const at = (t) => ({
    x: pose.x + (target.x - pose.x) * t,
    y: pose.ey + (target.y - pose.ey) * t,
    z: pose.z + (target.z - pose.z) * t,
  });
  const cross = planes.map((plane) => {
    const t = (plane - pose[axis]) / delta, p = at(t);
    if (!(0 < t && t < 1 && lo + 0.02 < p[across] && p[across] < hi - 0.02 &&
          bottom + 0.02 < p.y && p.y < top - 0.02)) {
      throw new Error(`upper return sight does not cross the low aperture: ${JSON.stringify(p)}`);
    }
    const sill = returnWallFace(plans[1], p.x - ch.x, p.z - ch.z, bottom - yBase - 0.05, true);
    const header = returnWallFace(plans[1], p.x - ch.x, p.z - ch.z, top - yBase + 0.05, true);
    if (!sill || !header || Math.abs(sill.y1 + yBase - bottom) > 0.002 ||
        Math.abs(header.y0 + yBase - top) > 0.002) {
      throw new Error('upper return aperture is missing its actual sill or header');
    }
    return p;
  });
  const descent = (yBase - pose.ey) / (target.y - pose.ey);
  const slab = at(descent), x = slab.x - ch.x, z = slab.z - ch.z, i = cellOf(x, z);
  const { OPEN_UP, OPEN_DN } = Arch.level0;
  if (!(descent > 0 && descent < 1 && x >= 0 && x < CS && z >= 0 && z < CS &&
        (plans[0].open[i] & OPEN_UP) && (plans[1].open[i] & OPEN_DN))) {
    throw new Error(`upper return sight misses the real inter-storey opening: ${JSON.stringify(slab)}`);
  }
  return { cross, slab };
}

function returnSight(L, pose, ch, plans, throughSlot = false) {
  const { targets, slot, x, z, lower } = ch;
  const { STOREY_H } = Arch.level0;
  // Both views must resolve patches of both faces of the same junction.
  return Object.fromEntries(targets.map((target) => {
    const along = target.axis === 'x' ? 'z' : 'x';
    const rays = [0, -0.12, 0.12].map((offset) => {
      const point = { ...target, [along]: target[along] + offset };
      if (!returnWallFace(plans[0], point.x - x, point.z - z, point.y - lower * STOREY_H, target.bounded)) {
        throw new Error(`upper return is missing the ${target.name} face from the lower layout`);
      }
      return { point, ...upperReturnHit(L, pose, point), aperture: throughSlot
        ? upperReturnAperture(pose, point, slot, ch, plans) : undefined };
    });
    return [target.name, rays];
  }));
}

// Template metres in shared/arch.js's overlookTemplate. Partition B ends at
// the carried pier, whose east face and the partition's south face are visible from both floors.
const UPPER_RETURN_TEMPLATE = {
  route: [
    ['outside the room', 9, 1.75, 0],
    ['through the entry', 6, 1.75, 0],
    ['around the first partition', 1.9, 1.75, 0],
    ['enter the lane between partitions', 1.9, 3.85, 0],
    ['between the partitions', 6.2, 3.85, 0],
    ['past the pier and the second partition', 6.55, 6.55, 0],
    ['lower doorway', 1.8, 6.1, 0],
    ['foot of the flight', 1.8, 8.2, 0],
    ['upper landing', 10, 8.2, Arch.level0.STOREY_H],
    ['around the upper turn', 10, 6.35, Arch.level0.STOREY_H],
    ['along the slot wall', 8.25, 6.35, Arch.level0.STOREY_H],
    ['overlook near the south jamb', 8.25, 5.75, Arch.level0.STOREY_H],
  ],
  lowerShot: 5,
  lowerAim: [4.15, 5.1, 1.81],
  upperAim: [4.9, 5.48, 2.12],
  landmarks: [
    ['pier east face', 5.4, 4.975, 2.73, 'u', false],
    ['partition south face', 4.05, 5.2, 2.23, 'v', true],
  ],
  jamb: [7.45, 6.2, 0.66],
  aperture: { axis: 'u', box: [7.45, 2.0, 7.0, 6.0], bottom: 0.14, top: 1.08 },
};

function upperReturnFrame(cx, cz, connector, witness) {
  const { STOREY_H } = Arch.level0;
  const { lower, local } = connector, upper = lower + 1, x = cx * CS, z = cz * CS;
  const [u0, v0] = local(0, 0), [ux, vx] = local(1, 0), [uz, vz] = local(0, 1);
  // Connector local() is a rigid rotation/reflection; transpose its basis to
  // carry the template-space checkpoints through the seeded stamp into the world.
  const world = (u, v) => ({
    x: x + (u - u0) * (ux - u0) + (v - v0) * (vx - v0),
    z: z + (u - u0) * (uz - u0) + (v - v0) * (vz - v0),
  });
  const worldAxis = (axis) => (axis === 'u' ? ux - u0 : vx - v0) ? 'x' : 'z';
  const route = witness.route.map(([name, u, v, lift]) => ({ name, ...world(u, v), y: lower * STOREY_H + lift }));
  const point = ([u, v, h], storey = lower) => ({ ...world(u, v), y: storey * STOREY_H + h });
  const targets = witness.landmarks.map(([name, u, v, h, axis, bounded]) => ({
    name, ...point([u, v, h]), axis: worldAxis(axis), bounded,
  }));
  const { axis: slotAxis, box, bottom, top } = witness.aperture;
  const [a, b] = [world(box[0], box[1]), world(box[2], box[3])], axis = worldAxis(slotAxis);
  const across = axis === 'x' ? 'z' : 'x';
  const slot = { axis, planes: [a[axis], b[axis]], lo: Math.min(a[across], b[across]), hi: Math.max(a[across], b[across]),
    bottom: upper * STOREY_H + bottom, top: upper * STOREY_H + top };
  return { route, targets, slot, x, z, cx, cz, lower, upper, lowerShot: witness.lowerShot,
    lowerAim: point(witness.lowerAim), upperAim: point(witness.upperAim), jamb: point(witness.jamb, upper) };
}

function upperReturnWitness(seed) {
  const { connectorAt, STOREY_SPAN } = Arch.level0;
  const candidates = [], centerX = 1, centerZ = -6, radius = 12;
  for (let dz = -radius; dz <= radius; dz++) for (let dx = -radius; dx <= radius; dx++) candidates.push([dx, dz]);
  candidates.sort(([ax, az], [bx, bz]) => ax * ax + az * az - bx * bx - bz * bz);
  for (const [dx, dz] of candidates) {
    const cx = centerX + dx, cz = centerZ + dz;
    const connector = connectorAt(cx - STOREY_SPAN, cz, seed);
    if (connector?.kind === 'overlook' && connector.lower === -1) {
      // The stamp varies the pier width and both slot jambs. Read their actual
      // extents before testing the emitted faces, not the old fixed prototype.
      const bounds = box => {
        const [u,v]=connector.local(box.x0,box.z0), [a,b]=connector.local(box.x1,box.z1);
        return [Math.min(u,a),Math.min(v,b),Math.max(u,a),Math.max(v,b)];
      };
      const pier=connector.walls.map(bounds).find(([u,v,a,b])=>u>4 && u<5 && v<4.975 && b>4.975 && a-u<1);
      const sill=connectorAt(cx,cz,seed).bounded.find(w=>w.y0===0 && w.y1===.14);
      if (!pier || !sill) continue;
      const [,lo,,hi]=bounds(sill);
      const witness=structuredClone(UPPER_RETURN_TEMPLATE);
      witness.landmarks[0][1]=pier[2];
      // Leave the line from the crouched eye clear of the seeded pier's south edge.
      witness.landmarks[1][1]=pier[0]-1.25;
      witness.aperture.box=[7.45,lo,7,hi];
      witness.jamb[1]=hi+.2;
      witness.route.at(-1)[2]=hi-.25;
      return upperReturnFrame(cx, cz, connector, witness);
    }
  }
  throw new Error(`no -1 to 0 overlook within ${radius} chunks of ${centerX},${centerZ} for seed ${seed}`);
}

function upperReturnSheet(seed, out) {
  const { L, sys, view, refresh } = makeScene(seed);
  const ch = upperReturnWitness(seed);
  const { route, targets, slot, cx, cz, lower, upper, lowerShot, lowerAim, upperAim, jamb } = ch;
  const { STOREY_SPAN } = Arch.level0;
  const ids = [lower, upper].map((s) => [cx + s * STOREY_SPAN, cz]);
  // These two product prearms materialize the connected vertical ring as well.
  for (const [px, pz] of ids) {
    if (!sys.prearm(px, pz, 0)) throw new Error(`could not prearm upper return chunk ${px},${pz}`);
  }
  const plans = () => ids.map(([px, pz]) => {
    const plan = sys.layout(idOf(px, pz));
    if (!plan) throw new Error(`upper return layout is missing at ${px},${pz}`);
    return plan;
  });
  const B = Body.world(L, Arch.level0), body = { yaw: 0, pitch: 0 };
  const start = route[0];
  L.focus(start.x, start.z, start.y + STAND_EYE);
  B.place(body, start.x, start.z, start.y);
  if (Math.hypot(body.x - start.x, body.z - start.z) > 0.002 || Math.abs(body.ey - STAND_EYE - start.y) > 0.002) {
    throw new Error('upper return start is not on its intended carpet');
  }
  let t = 0;
  const observe = (pose) => {
    view(pose, t);
    t += 200;
    refresh();
    L.focus(pose.x, pose.z, pose.ey);
  };
  const walk = (goals) => walkUpperReturn(L, B, body, goals, observe);
  const pose = (aim) => {
    const dx = aim.x - body.x, dz = aim.z - body.z;
    return { x: body.x, z: body.z, ey: body.ey, yaw: yawTo(dx, dz), pitch: yawTo(aim.y - body.ey, Math.hypot(dx, dz)) };
  };
  const crouch = (held) => {
    for (let frame = 0; frame < 18; frame++) {
      B.step(body, { f: 0, s: 0, jump: false, fast: false, crouch: held }, RETURN_DT);
      returnSupport(L, body, B.bodyH(body));
    }
    if (Math.abs(body.eyeH - (held ? Body.CROUCH_EYE : STAND_EYE)) > 0.002) {
      throw new Error('upper return body did not change posture at the slot');
    }
  };
  returnSupport(L, body);
  const entry = walk(route.slice(1, lowerShot + 1));
  const below = pose(lowerAim);
  observe(below);
  if (entry.stops.at(-1).storey !== lower) throw new Error('upper return did not enter the lower room');
  const atStart = plans(), belowSight = returnSight(L, below, ch, atStart);
  const lowerPixels = render(L, below, true);
  const up = walk(route.slice(lowerShot + 1));
  crouch(true);
  const above = pose(upperAim);
  const turn = Math.abs((above.yaw - body.yaw + 540) % 360 - 180);
  observe(above);
  if (up.stops.at(-1).storey !== upper || turn < 45) throw new Error('upper return walk did not reach and turn at the top');
  const atTop = plans(), aboveSight = returnSight(L, above, ch, atTop, true);
  if (!returnWallFace(atTop[1], jamb.x - ch.x, jamb.z - ch.z, jamb.y - upper * Arch.level0.STOREY_H, false)) {
    throw new Error('upper return aperture is missing its south jamb');
  }
  const jambSight = upperReturnHit(L, above, jamb);
  const upperPixels = render(L, above, true);
  crouch(false);
  const down = walk(route.slice(lowerShot, -1).reverse());
  const returned = pose(lowerAim);
  observe(returned);
  if (down.stops.at(-1).storey !== lower) throw new Error('upper return walk did not return to the lower storey');
  const atReturn = plans(), returnedSight = returnSight(L, returned, ch, atReturn);
  const exit = walk(route.slice(0, lowerShot).reverse());
  if (![up, down].every((leg) => leg.risingFrames && leg.highestGrade <= Body.WALK_GRADE + 1e-6)) {
    throw new Error('upper return did not traverse a walkable rising passage in both directions');
  }
  const proof = { below: belowSight, above: aboveSight, returned: returnedSight, jamb: jambSight };
  const planHashes = [atStart, atTop, atReturn].map((snapshot) => snapshot.map((p) => p.hash));
  fs.mkdirSync(out, { recursive: true });
  const files = ['lower', 'upper'].map((name) => path.join(out, `upper-return-${name}.png`));
  for (const [i, pixels] of [lowerPixels, upperPixels].entries()) fs.writeFileSync(files[i], png(W, H, pixels));
  console.log(JSON.stringify({ seed, chunk: idOf(cx, cz), planHashes, route,
    below, above, returned, turn, targets, slot, entry, up, down, exit, sight: proof, files }, null, 2));
}

function territorySheet(seed, out, grid) {
  const scale = 28, size = 27 * scale, rows = Math.ceil((Arch.BIOMES.length - 1) / 3);
  const img = new ImageData(size, size + 29 + 25 * rows);
  const palette = [[73,70,55], [255,64,215], [28,226,212], [151,91,255],
    [255,36,51], [58,82,255], [244,243,242], [209,255,0], [255,123,31], [68,219,65],
    [149,253,244], [255,158,174]];
  const counts = Object.fromEntries(Arch.BIOMES.slice(1).map(row => [row.id, 0])), nearest = {};
  for (let cz = -13; cz <= 13; cz++) for (let cx = -13; cx <= 13; cx++) {
    const t = grid.get(idOf(cx, cz));
    const x = (cx + .5) * CS, z = (cz + .5) * CS;
    if (t) {
      const { family } = t, prior = nearest[family];
      counts[family]++;
      if (t.level === 3 && (!prior || Math.hypot(x,z) < Math.hypot(prior.x,prior.z))) {
        nearest[family] = { family, cx, cz, x, z };
      }
    }
    const base = t ? palette[t.index] : Arch.level0.depthAt(cx,cz) < 3 ? [127,115,69] : palette[0];
    const colour = base.map(v => v * (t ? .25 + .25 * t.level : 1));
    const boundary = (dx,dz) => t && t.site !== grid.get(idOf(cx+dx,cz+dz))?.site;
    const left = boundary(-1,0), right = boundary(1,0), top = boundary(0,-1), bottom = boundary(0,1);
    const stroke = (d, n, side) => d < 7 && (t.hard & side ? 2 : d < 4 && n % 14 < 7 ? 1 : 0);
    for (let j = 0; j < scale; j++) for (let i = 0; i < scale; i++) {
      // Inset both outlines so adjacent sites never share a single stroke.
      const dx = left && i < 7 ? i : right ? scale-1-i : scale;
      const dz = top && j < 7 ? j : bottom ? scale-1-j : scale;
      const gap = dx < 2 || dz < 2;
      const border = Math.max(stroke(dx, j, i < 7 ? 1 : 2), stroke(dz, i, j < 7 ? 4 : 8));
      const rgb = gap ? [20,19,17] : border === 2 ? [255,204,42] : border ? [253,249,230] : i && j ? colour : [40,38,30];
      paint(img, (cx+13)*scale+i, (cz+13)*scale+j, ...rgb);
    }
  }
  caption(img, 0, `SEED ${seed}    GOLD HARD    DASHED SLOW    LEVELS 1-3`, size, size);
  Arch.BIOMES.slice(1).forEach((row,i) => {
    const x = (i % 3) * 252, y = size + 25 * (1 + Math.floor(i / 3));
    caption(img,x+24,`${row.id} ${counts[row.id]}`,y,228);
    for (let j = 0; j < 14; j++) for (let k = 0; k < 14; k++) paint(img,x+8+k,y+4+j,...palette[i+1]);
  });
  fs.writeFileSync(path.join(out, 'territory.png'), png(img.width, img.height, img.data));
  fs.writeFileSync(path.join(out, 'territory.json'), JSON.stringify({ seed, counts, nearest: Object.values(nearest) }, null, 2) + '\n');
  console.log(`TERRITORY ${seed}: ${JSON.stringify(counts)} in ${out}`);
}

function biomeSheet(seed, out) {
  const { L, sys } = makeScene(seed);
  const { connectorAt, STOREY_SPAN, STOREY_H } = Arch.level0;
  const counts = {}, routes = [], misses = [], grid = new Map();
  fs.mkdirSync(out, { recursive: true });
  function survey(x, z, storey) {
    const cx = x + storey * STOREY_SPAN, id = idOf(cx, z);
    const region = sys.prepare(cx, z, 0);
    if (region) sys.measure(region, 0);
    const plan = region && sys.layout(id), wing = plan?.biome;
    const family = wing?.family || region?.biome?.family || 'ordinary';
    const row = counts[`${storey}:${family}`] ??= { potential: 0, complete: 0, ordinary: 0, rejected: 0 };
    if (!storey && region?.biome) grid.set(id, region.biome);
    if (plan?.wanted) row.potential++;
    if (!wing) {
      row.ordinary++;
      if (plan?.wanted) {
        row.rejected++;
        misses.push({ id, storey, family, reason: region.wingRejection ||
          (plan.wallRepairs ? 'repair' : plan.pockets ? 'pocket' : 'no completed wing') });
      }
      return;
    }
    row.complete++;
    const points = wing.path.map(([u, v]) => ({ x: x * CS + u, z: z * CS + v, y: storey * STOREY_H }));
    const [approach, turn] = points;
    if (wing.upperRoute) {
      const [nx,nz] = wing.connector;
      for (const px of [nx,nx+STOREY_SPAN]) {
        const neighbour = sys.prepare(px,nz,0);
        if (!neighbour.measured) sys.measure(neighbour,0);
        L.invalidate(px,nz);
      }
      for (const [u,v,h] of wing.upperRoute) points.push({ x:x*CS+u, z:z*CS+v, y:storey*STOREY_H+h });
    }
    L.invalidate(cx, z);
    L.focus(approach.x, approach.z, approach.y + STAND_EYE);
    L.refresh();
    const support = points.map(p => {
      L.focus(p.x,p.z,p.y+STAND_EYE);
      const s = L.supportAt(p.x, p.z, p.y);
      return { floor: s.floorY, headroom: s.ceilY - s.floorY, storey: s.storey };
    });
    routes.push({ seed, id, family, storey, hash: plan.hash, points, approach, turn,
      return: points.slice().reverse(), support, segs: plan.segs });
  }
  for (let z = -13; z <= 13; z++) for (let x = -13; x <= 13; x++) {
    survey(x, z, 0);
    for (const s of [-1, 1]) {
      const c = connectorAt(x, z, seed);
      if (c && connectorAt(x + s * STOREY_SPAN, z, seed)?.lower === c.lower) survey(x, z, s);
    }
  }
  territorySheet(seed, out, grid);
  fs.writeFileSync(path.join(out, 'routes.json'), JSON.stringify({ seed, counts, routes, misses }));
  console.log(seed, counts);
  const shown = new Set();
  for (const r of routes) {
    if (shown.has(r.family) && !['-6,-2', '3,5', '10,11'].includes(r.id)) continue;
    shown.add(r.family);
    const img = new ImageData(W * 3, H * 2);
    const [a, b, c, d] = r.points;
    const end = r.points.at(-1), prior = r.points.at(-2);
    const reverse = end === d ? [b,a] : [end,prior];
    for (const [i, [p, q]] of [[a,b], [b,c], [c,d], [d,c], reverse, [c,b]].entries()) {
      blit(img, render(L, { x: p.x, z: p.z, ey: p.y + STAND_EYE,
        yaw: yawTo(q.x - p.x, q.z - p.z), pitch: p.y > q.y ? -31 : 0 }, true), (i % 3) * W, (i / 3 | 0) * H);
    }
    fs.writeFileSync(path.join(out, `${r.family}-${r.id}.png`), png(img.width, img.height, img.data));
    if (r.family === 'approach-hall') {
      // Keep the standard eight frames. Also show the view into the approach
      // from the other side of the light boundary, along the actual return.
      const frames = new ImageData(W*4,H);
      const [mouth,corner] = r.points.slice(4);
      const direction = yawTo(c.x-d.x,c.z-d.z);
      [corner, mouth, d, c].forEach((p,i) => {
        const yaw = i===3 ? yawTo(b.x-c.x,b.z-c.z) : direction;
        blit(frames,render(L,{x:p.x,z:p.z,ey:p.y+STAND_EYE,yaw,pitch:0},true),i*W,0);
      });
      fs.writeFileSync(path.join(out,`frames-return-hall-${seed}.png`),png(frames.width,frames.height,frames.data));
    }
  }
}

const SHEET_USAGE = 'Usage: node tools/level0/map-sheet.js [--corner | --upper-return | --biomes] [--seed N] [--out DIR]';
function main(args) {
  let seed, out = '/tmp/map-sheet', mode;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--help') { console.log(SHEET_USAGE); return; }
    if (['--corner', '--upper-return', '--biomes'].includes(flag)) {
      if (mode && mode !== flag) throw new Error('choose one sheet mode');
      mode = flag;
      continue;
    }
    if (flag !== '--seed' && flag !== '--out') throw new Error('unknown option ' + flag);
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new Error(flag + ' requires a value');
    if (flag === '--out') out = value;
    else {
      seed = Number(value);
      if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('--seed requires a 32-bit unsigned integer');
    }
  }
  if (mode === '--biomes') { biomeSheet(seed ?? SEED, out); return; }
  if (mode === '--corner') { cornerSheet(seed ?? CORNER_SEED, out); return; }
  if (mode === '--upper-return') { upperReturnSheet(seed ?? SEED, out); return; }
  seed ??= SEED;
  const s = scene(seed), { L, sys, chunks } = s;
  fs.mkdirSync(out, { recursive: true });
  const write = (name, img) => fs.writeFileSync(path.join(out, `${name}-${seed}.png`), png(img.width, img.height, img.data));
  write('topdown', topdown(L, chunks));
  fs.writeFileSync(path.join(out, `stats-${seed}.json`), JSON.stringify(chunks.map((ch) => census(ch, L)), null, 2) + '\n');
  // The grid and census record the raster at observation time. Frame subjects
  // use the final live plans, since earlier chunks may have thawed on the sweep.
  const live = chunks.filter(deep).map((ch) => ({ ...ch, plan: sys.layout(ch.id) }));
  const img = new ImageData(W * 4, H * 2);
  // Keep the entire trace window in the collapsed raster, not just the eye.
  frameSubjects(L, live.filter(insideFrameWindow), seed).forEach(({ ch, pose, subject }, i) => {
    blit(img, render(L, pose, true), (i % 4) * W, (i / 4 | 0) * H);
    console.log(`frame ${i + 1}: ${subject}, chunk ${ch.id}, depth ${ch.depth}`);
  });
  write('frames', img);
  write('return', returnPair(s, live));
  console.log(`wrote map sheet for ${seed} to ${out}`);
}

module.exports = { SEED, CS, DIRS, scene, settle, deep, idOf, largestRoom, roomState, spineRuns, png, caption, paint, FONT, returnSupport };
if (require.main === module) main(process.argv.slice(2));
