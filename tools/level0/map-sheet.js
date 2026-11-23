#!/usr/bin/env node
/* node tools/level0/map-sheet.js [--seed N] [--out DIR]
 * Collapse the deep raster through product views; write its floor plan, eight
 * subject frames, a same-pose recall pair, and a per-chunk census.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { isDeepStrictEqual } = require('node:util');
const { ROOT, loadRenderer, requireQuantum, requireArch } = require('../lib/engine.js');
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

function scene(seed) {
  const L = load();
  L.setSeed(seed, true);
  const sys = Q.create({ seed, edgeOf: (cx, cz, s) => L.edgeFor(cx, cz, s), far: 52 });
  L.setPlanSource((cx, cz) => sys.layout(idOf(cx, cz)));
  let dirty = false;
  function view(pose, t) {
    const res = sys.view({ ...VIEW, ...pose }, t);
    for (const { id } of res.changed) {
      const [cx, cz] = id.split(',').map(Number);
      L.invalidate(cx, cz);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) L.invalidateBake(cx + dx, cz + dz);
      dirty = true;
    }
  }
  function refresh() {
    if (dirty) { L.refresh(); dirty = false; }
  }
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
  return { L, sys, chunks, view, refresh, t };
}

function settle(L, x, z) {
  L.focus(x, z);
  for (let i = 0; i < 4000 && (L.bakeStep(1e9) & 1); i++);
  if (L.bakeStep(0) & 1) throw new Error('bake queue did not empty');
}

const deep = (ch) => ch.depth >= 3 && !ch.plan.landmark;
const largestRoom = (plan) => plan?.rooms.reduce((best, room) => !best || room.cells > best.cells ? room : best, null) ?? null;
function roomState(plan, room) {
  if (room.ids.some((i) => plan.lamp[i] === 1)) return 'on';
  return room.ids.some((i) => plan.lamp[i] === 3) ? 'dim' : 'dead';
}

// Each run starts after a non-portal seam and ends at the next non-portal seam.
function spineRuns(chunks, seed) {
  const byId = new Map(chunks.map((ch) => [ch.id, ch]));
  const spine = (ch) => ['spine', 'core'].includes(ch?.plan?.macro?.role) ? ch.plan.macro.spine : null;
  const sameCluster = (a, b) => Arch.clusterOf(a.cx, a.cz, seed).id === Arch.clusterOf(b.cx, b.cz, seed).id;
  function joins(a, b, s) {
    const next = spine(b);
    if (!next || next.alongX !== s.alongX || next.lane !== s.lane || next.width !== s.width || !sameCluster(a, b)) return false;
    const mask = a.plan.seam[s.alongX ? 'E' : 'S'], facing = b.plan.seam[s.alongX ? 'W' : 'N'];
    for (let i = s.lane - 2; i < s.lane + s.width + 2; i++) {
      const bit = +(i >= s.lane && i < s.lane + s.width);
      if (mask[i] !== bit || facing[i] !== bit) return false;
    }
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
    const spine = plan?.macro?.role === 'spine' ? plan.macro.spine : null;
    const dead = new Uint8Array(CS * CS);
    for (const room of plan?.rooms || []) if (room.light === 2) for (const i of room.ids) dead[i] = 1;
    const ox = x * scale - offset, oz = z * scale - offset;
    for (let i = 0; i < CS * CS; i++) {
      const lx = i % CS, lz = i / CS | 0, px = ox + lx * scale, pz = oz + lz * scale;
      const shade = cells.solid[i] ? 27 : Math.max(45, Math.min(148, 92 + 25 * (cells.fl?.[i] ?? 0))) - 16 * dead[i];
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

// Door records name only headed door cells, and don't carry widths. Recover the
// gaps between collinear plan walls, and identify the room on each side by cell.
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
  const intoDead = pickDark(darkShots) || pickDark(corridorDarkShots);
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
  settle(L, pose.x, pose.z);
  if (bakeWindow) {
    // settle bakes only the inner neighbours. Bake the outer ring too, then
    // copy that light into the active window before tracing the still.
    const [cx, cz] = L.windowChunk();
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
function caption(img, x, text) {
  for (let z = H; z < img.height; z++) for (let u = x; u < x + W; u++) paint(img, u, z, 21, 21, 21);
  let left = x + 8;
  for (const c of text.toUpperCase()) {
    const glyph = FONT[c];
    if (glyph) for (let j = 0; j < 7; j++) {
      const row = parseInt(glyph[j], 32);
      for (let i = 0; i < 5; i++) if (row & (16 >> i)) {
        for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) paint(img, left + i * 2 + dx, H + 4 + j * 2 + dz, 240, 240, 240);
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
  return { cx: ch.cx, cz: ch.cz, depth: ch.depth, area: plan?.area ?? (plan?.landmark ? 'common' : null),
    skeleton: plan?.skeleton ?? null, macroRole: plan?.macro?.role ?? null,
    largestRoomCells: largestRoom(plan)?.cells ?? 0, lampCounts, flNonzero: !!cells.fl?.some((y) => y !== 0) };
}
function main(args) {
  let seed = SEED, out = '/tmp/map-sheet';
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--help') { console.log('Usage: node tools/level0/map-sheet.js [--seed N] [--out DIR]'); return; }
    if (flag !== '--seed' && flag !== '--out') throw new Error('unknown option ' + flag);
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new Error(flag + ' requires a value');
    if (flag === '--out') out = value;
    else {
      seed = Number(value);
      if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('--seed requires a 32-bit unsigned integer');
    }
  }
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

module.exports = { SEED, CS, DIRS, scene, settle, deep, idOf, largestRoom, roomState, spineRuns, png, caption, paint, FONT };
if (require.main === module) main(process.argv.slice(2));
