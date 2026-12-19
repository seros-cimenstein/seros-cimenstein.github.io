#!/usr/bin/env node
/* Lattice and span inspector. No browser or generated geometry needed. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { png, FONT } = require('./map-sheet.js');
const { SNAP, REGION, column, metres } = require('../../level0/world/01-base.js');
const { region, regionIndex, districtAt } = require('../../level0/world/02-regions.js');

const USAGE = `node tools/level0/world-sheet.js [--seed N] [--x M --z M --size M] [--out DIR]
  Default: lattice plan, seed 42, centre 0,0, width 1344 m. Output: /tmp/world-sheet.
  --section X0,Z0,X1,Z1   Vertical cut between two points in metres (repeatable).
  --eye X,Z,YAW[,FEET]    Yaw in degrees from +Z towards +X; feet Y defaults to 0.
                           Eye 1.7 m above feet. Repeat for more views.
  --fixture               Synthetic spans only. With no poses, writes both examples.`;

// The one geometry query for all three views: spans(qx, qz) returns the open
// intervals [{floor, ceiling, zone}, ...] of a quarter-metre column. Heights
// are metres. [] is solid. The real world has no spans in the lattice phase.
function lattice(seed) {
  return { region: (rx, rz) => region(seed, rx, rz), spans: () => [] };
}

// Synthetic two-storey gallery with a stair and posts. Not a generator output.
function fixture(qx, qz) {
  const x = metres(qx), z = metres(qz);
  if (x < -7 || x >= 7 || z < -8 || z >= 12) return [];
  if (z < -3) return [{ floor: 0, ceiling: 2.6, zone: 0 }];
  if (z < -2.5 && (x < -4 || x >= 4)) return [];
  if (z >= 6 || x >= 5) return [
    { floor: 0, ceiling: 2.9, zone: 1 }, { floor: 3.5, ceiling: 6.5, zone: 2 },
  ];
  if (x >= -4 && x < -1 && z >= -1) {
    return [{ floor: 0.25 * (1 + Math.floor((z + 1) * 2)), ceiling: 6.5, zone: 2 }];
  }
  if (x >= 2 && x < 2.75 && (z >= 0 && z < 0.75 || z >= 5 && z < 5.75)) return [];
  return [{ floor: 0, ceiling: 6.5, zone: 0 }];
}

const W = 1200, TOP = 88, EYE = 1.7;
const ink = 0x182f39, dim = 0x94bfbf, paper = 0xf5f3e7, teal = 0x007e81, red = 0xce451d;
const glyphs = { ...FONT, '.': '0000044', ',': '0000048', '/': '112448g', '+': '004v400' };

function sheet(title, detail, height) {
  const h = height + TOP, pixels = Buffer.alloc(W * h * 4);
  function pixel(x, y, color) {
    if (x >= 0 && x < W && y >= 0 && y < h) pixels.writeUInt32BE(color * 256 + 255, (y * W + x) * 4);
  }
  function rect(x, y, w, h, color) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) pixel(i, j, color);
  }
  function label(x, y, text, color, scale = 2) {
    for (const c of text.toUpperCase()) {
      const glyph = glyphs[c];
      if (glyph) for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) {
        if (parseInt(glyph[j], 32) & (16 >> i)) rect(x + i * scale, y + j * scale, scale, scale, color);
      }
      x += 6 * scale;
    }
  }
  function encode() {
    rect(0, 0, W, TOP, ink);
    label(24, 17, title, paper, 3);
    label(24, 54, detail, dim);
    return png(W, h, pixels);
  }
  return { pixel, rect, label, encode };
}

function plan(world, { seed, x, z, size }) {
  const scale = W / size, left = x - size / 2, top = z - size / 2;
  const img = sheet(`LEVEL 0 / REGION LATTICE     SEED ${seed}`,
    `CENTRE ${x},${z} M    WIDTH ${size} M    REGION ${metres(REGION)} M    GRID ${SNAP} M    +Z DOWN`, W + 68);
  const X = (q) => Math.round((metres(q) - left) * scale);
  const Z = (q) => TOP + Math.round((metres(q) - top) * scale);
  const regions = [], above = new Int32Array(W);
  const shades = [0xf5f3e7, 0xeeeddf, 0xe7eade, 0xf0efe5, 0xe3e8dd];
  for (let rz = regionIndex(column(top)); rz <= regionIndex(column(top + size)); rz++) {
    for (let rx = regionIndex(column(left)); rx <= regionIndex(column(left + size)); rx++) {
      const r = world.region(rx, rz), b = r.bounds;
      const x0 = Math.max(0, X(b.x0)), x1 = Math.min(W, X(b.x1));
      const z0 = Math.max(TOP, Z(b.z0)), z1 = Math.min(TOP + W, Z(b.z1));
      if (x0 >= x1 || z0 >= z1) continue;
      regions.push(r);
      for (let j = z0; j < z1; j++) {
        const qz = column(top + (j - TOP + 0.5) / scale);
        let prev = -1;
        for (let i = x0; i < x1; i++) {
          const qx = column(left + (i + 0.5) / scale), k = districtAt(r, qx, qz);
          const edge = i > x0 && prev !== k || j > z0 && above[i] !== k;
          const open = world.spans(qx, qz).some((s) => s.floor <= EYE && EYE < s.ceiling);
          img.pixel(i, j, open ? 0xffda82 : edge ? 0x7c958f : shades[k % shades.length]);
          above[i] = prev = k;
        }
      }
    }
  }

  function dot(u, v) { img.rect(u - 3, v - 3, 7, 7, ink); }
  function site(u, v) {
    for (let d = -10; d <= 10; d++) img.rect(u - 10 + Math.abs(d), v + d, 21 - 2 * Math.abs(d), 1, red);
    img.rect(u - 2, v - 2, 5, 5, paper);
  }
  for (const { bounds: b, axes, districts, site: p, rx, rz } of regions) {
    const left = Math.max(0, X(b.x0)), top = Math.max(TOP, Z(b.z0));
    const right = Math.min(W, X(b.x1)), bottom = Math.min(TOP + W, Z(b.z1));
    img.rect(X(b.x0), top, 2, bottom - top, ink);
    img.rect(X(b.x1) - 1, top, 1, bottom - top, ink);
    img.rect(left, Z(b.z0), right - left, 2, ink);
    img.rect(left, Z(b.z1) - 1, right - left, 1, ink);
    for (const { a, b } of axes) {
      const x0 = X(a.x), y0 = Z(a.z), dx = X(b.x) - x0, dy = Z(b.z) - y0;
      const steps = Math.max(1, Math.abs(dx), Math.abs(dy));
      for (let i = 0; i <= steps; i++) {
        img.rect(x0 + Math.round(i * dx / steps) - 1, y0 + Math.round(i * dy / steps) - 1, 3, 3, teal);
      }
    }
    for (const d of districts) dot(X(d.x), Z(d.z));
    site(X(p.x), Z(p.z));
    const id = `R ${rx},${rz}`;
    if (right - left > id.length * 12 + 24 && bottom - top > 100) {
      img.rect(left, top, 20 + id.length * 12, 31, ink);
      img.label(left + 10, top + 9, id, paper);
    }
  }
  const y = W + TOP;
  img.rect(0, y, W, 68, paper);
  img.rect(24, y + 31, 30, 3, ink); img.label(66, y + 26, 'REGION', ink);
  dot(193, y + 32); img.label(211, y + 26, 'DISTRICT SEED', ink);
  site(420, y + 32); img.label(443, y + 26, 'GREAT SITE', ink);
  img.rect(610, y + 31, 30, 3, teal); img.label(654, y + 26, 'LONG AXIS', ink);
  const bar = [2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, SNAP].find((m) => m * scale <= 230);
  const len = Math.round(bar * scale);
  img.rect(W - 26 - len, y + 30, len, 5, ink);
  for (const u of [W - 26 - len, W - 26]) img.rect(u, y + 24, 3, 17, ink);
  img.label(W - 42 - len - 12 * `${bar} M`.length, y + 26, `${bar} M`, ink);
  return img.encode();
}

function section(spans, source, [x, z, endX, endZ]) {
  const dx = endX - x, dz = endZ - z, length = Math.hypot(dx, dz);
  const cols = [], width = W - 100;
  let lo = 0, hi = 0;
  for (let i = 0; i < width; i++) {
    const t = (i + 0.5) / width, intervals = spans(column(x + dx * t), column(z + dz * t));
    for (const s of intervals) { lo = Math.min(lo, s.floor); hi = Math.max(hi, s.ceiling); }
    cols.push(intervals);
  }
  const scale = Math.min(width / length, 600 / Math.max(1, hi - lo));
  const height = Math.max(320, Math.ceil((hi - lo) * scale) + 96);
  const img = sheet(`${source} / SECTION`, `FROM ${x},${z} TO ${endX},${endZ} M    CUT ${+length.toFixed(2)} M`, height);
  img.rect(0, TOP, W, height, 0x304751);
  const Y = (m) => TOP + height - 48 - Math.round((m - lo) * scale);
  for (let y = Math.ceil(lo); y <= hi; y++) {
    img.rect(84, Y(y), width, 1, 0x48606a);
    if (y === 0 || scale > 20) img.label(20, Y(y) - 7, `${y} M`, dim);
  }
  cols.forEach((intervals, i) => {
    for (const s of intervals) {
      const y = Y(s.ceiling), h = Y(s.floor) - y;
      img.rect(84 + i, y, 1, h, paper);
      img.rect(84 + i, y + h - 3, 1, 3, 0xe09d4b);
    }
  });
  if (hi === lo) img.label(460, TOP + 130, 'NO SPANS ON THIS CUT', paper);
  return img.encode();
}

// Trace one horizontal grid walk per screen column, shared by all vertical
// rays. A ray either enters solid at a cell edge or leaves its open span
// through the floor/ceiling before reaching the next edge.
function eye(spans, source, [x, z, yaw, feet = 0]) {
  const height = 675, y = feet + EYE, angle = yaw * Math.PI / 180;
  const sx = Math.sin(angle), sz = Math.cos(angle), focal = W / 2, far = 160;
  // One solid colour per wall plane. Distance along the normal distinguishes
  // parallel faces (e.g. stair risers above the horizon) without fake lights.
  const shade = (base, depth) => base - 0x010101 * Math.min(68, Math.round(Math.abs(depth) * 5));
  const img = sheet(`${source} / EYE`, `POSITION ${x},${z} M    YAW ${yaw} DEG    FEET ${feet} M    EYE +${EYE} M`, height);
  if (!spans(column(x), column(z)).some((s) => s.floor <= y && y < s.ceiling)) {
    img.rect(0, TOP, W, height, ink);
    img.label(408, TOP + 320, 'NO OPEN SPAN AT THIS EYE POSITION', paper);
    return img.encode();
  }
  for (let i = 0; i < W; i++) {
    const u = (i + 0.5 - W / 2) / focal, dx = sx + sz * u, dz = sz - sx * u;
    let qx = column(x), qz = column(z), t = 0, wall = 0;
    const stepX = SNAP / Math.abs(dx), stepZ = SNAP / Math.abs(dz);
    let tx = dx ? (metres(qx + (dx > 0 ? 1 : 0)) - x) / dx : Infinity;
    let tz = dz ? (metres(qz + (dz > 0 ? 1 : 0)) - z) / dz : Infinity;
    const cells = [];
    while (t < far) {
      const end = Math.min(tx, tz, far), intervals = spans(qx, qz);
      if (end > t) cells.push({ t, end, intervals, wall });
      if (!intervals.length && end > t) break;
      if (tx === end) { tx += stepX; qx += Math.sign(dx); wall = shade(0xcdac77, end * dx); }
      if (tz === end) { tz += stepZ; qz += Math.sign(dz); wall = shade(0xffe7ac, end * dz); }
      t = end;
    }
    for (let j = 0; j < height; j++) {
      const slope = (height / 2 - j - 0.5) / focal;
      let color = dim;
      for (const c of cells) {
        const entry = y + c.t * slope, exit = y + c.end * slope;
        const span = c.intervals.find((s) => s.floor <= entry && entry < s.ceiling);
        if (!span) { color = c.wall; break; }
        if (exit < span.floor) { color = 0x8d7254; break; }
        if (exit >= span.ceiling) { color = paper; break; }
      }
      img.pixel(i, TOP + j, color);
    }
  }
  return img.encode();
}

function main(args) {
  const opts = { seed: 42, x: 0, z: 0, size: 3 * metres(REGION), out: '/tmp/world-sheet' };
  const sections = [], eyes = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--help') { console.log(USAGE); return; }
    if (flag === '--fixture') { opts.fixture = true; continue; }
    if (!['--seed', '--x', '--z', '--size', '--out', '--section', '--eye'].includes(flag)) throw new Error('unknown option ' + flag);
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new Error(flag + ' requires a value');
    if (flag === '--out') { opts.out = value; continue; }
    const numbers = value.split(',').map((s) => s.trim() ? Number(s) : NaN);
    if (!numbers.every(Number.isFinite)) throw new Error('invalid numbers for ' + flag);
    if (flag === '--section' && numbers.length === 4) {
      if (numbers[0] === numbers[2] && numbers[1] === numbers[3]) throw new Error('section endpoints must differ');
      sections.push(numbers);
    } else if (flag === '--eye' && [3, 4].includes(numbers.length)) eyes.push(numbers);
    else if (!['--eye', '--section'].includes(flag) && numbers.length === 1) opts[flag.slice(2)] = numbers[0];
    else throw new Error('wrong number of values for ' + flag);
  }
  const { seed, out, size } = opts;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('--seed requires a 32-bit unsigned integer');
  if (size < 2 || size > 10000) throw new Error('--size must be between 2 and 10000 metres');
  if ([opts.x, opts.z, ...sections.flat(), ...eyes.flat()].some((n) => Math.abs(n) > 0x7fffffff)) {
    throw new Error('coordinates or pose outside the supported range');
  }
  fs.mkdirSync(out, { recursive: true });
  function save(name, data) {
    const file = path.join(out, `${name}.png`);
    fs.writeFileSync(file, data);
    console.log('wrote ' + file);
  }
  const world = lattice(seed), spans = opts.fixture ? fixture : world.spans;
  const source = opts.fixture ? 'SYNTHETIC FIXTURE' : `LATTICE SEED ${seed}`;
  const id = opts.fixture ? 'fixture' : seed;
  if (!sections.length && !eyes.length) {
    if (!opts.fixture) return save(`plan-${seed}`, plan(world, opts));
    sections.push([-2.5, -8, -2.5, 12]);
    eyes.push([0, -5, 0]);
  }
  sections.forEach((line, i) => save(`section-${id}-${i + 1}`, section(spans, source, line)));
  eyes.forEach((pose, i) => save(`eye-${id}-${i + 1}`, eye(spans, source, pose)));
}

if (require.main === module) main(process.argv.slice(2));
