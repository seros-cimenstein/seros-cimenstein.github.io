#!/usr/bin/env node
/* Lattice and span inspector. All geometry, including the hand-built fixture,
   goes through the same packed world and spatial queries. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { png, FONT } = require('./map-sheet.js');
const { SNAP, REGION, TILE, BAND, column, snap, metres } = require('../../level0/world/01-base.js');
const { regionIndex, districtAt } = require('../../level0/world/02-regions.js');
const S = require('../../level0/world/03-spans.js');
const World = require('../../level0/world/04-world.js');

const USAGE = `node tools/level0/world-sheet.js [--seed N] [--x M --z M --size M] [--out DIR]
  Default: generated plan, seed 42, centre 0,0, width 1344 m. Output: /tmp/world-sheet.
  --lattice               Inspect just the region lattice without generating spans.
  --labels                Label generated districts and the regional lean.
  --parts                 Overlay solid fittings, ladders, glass and rails.
  --contact [--seeds N]   Home plans + GL eye sheets, one walk per district (default 10 seeds).
  --section X0,Z0,X1,Z1   Vertical cut between two points in metres (repeatable).
  --eye X,Z,YAW[,FEET]    Yaw in degrees from +Z towards +X; feet Y defaults to 0.
                           Eye 1.7 m above feet. Repeat for more views.
  --fixture               Check a hand-built synthetic district at 64,64 m, feet 26 m.
                           With no poses, write a plan, two sections and an eye view.`;

// Deliberately hand-built, never a generator result. Both 64 m tile edges
// and the 28 m band edge run through the hall. All heights below are mm.
function fixture(seed = 42) {
  function planDistrict(seed, region, index) {
    if (region.rx || region.rz || index !== 10) return S.build().pack();
    const rect = (x0, z0, x1, z1) => ({ x0: snap(x0), z0: snap(z0), x1: snap(x1), z1: snap(z1) });
    const bounds = rect(52, 50, 76, 78), b = S.build(bounds);
    const entry = b.zone({ datum: 26000, room: 1, circuit: 1 });
    const hall = b.zone({ datum: 26000, room: 2, circuit: 2, volume: 1885 });
    const upper = b.zone({ datum: 29500, room: 3, circuit: 3, wall: 4 });
    b.carve(bounds, 26000, 28600, entry);
    b.carve(rect(52, 57.5, 76, 78), 29500, 32500, upper);
    b.carve(rect(52, 57.5, 72, 72), 26000, 32500, hall); // Cut through the slab.
    b.solid(rect(52, 57, 76, 57.5));
    b.carve(rect(58, 57, 69, 57.5), 26000, 28600, entry);
    b.solid(rect(52, 50, 59, 54), 27200, 28600);
    b.solid(rect(52, 60, 58, 72), 26000, S.plane(snap(52), snap(60), 26000, 0, 3500, snap(12)));
    b.stairs(rect(59, 62, 63, 72), { floor: 26000, rise: 3500, going: 2, ceiling: 32500, zone: hall });
    for (const z of [63, 70]) b.solid(rect(66.5, z, 67.5, z + 1));
    b.finish(rect(72, 60, 76, 64), { floor: 7 }, upper);
    b.part(S.Part.LADDER, { x0: 52000, y0: 26000, z0: 58000, x1: 52100, y1: 29500, z1: 58750 });
    return b.pack();
  }
  return World.create(seed, { planDistrict });
}

function checkFixture(world) {
  const assert = require('node:assert/strict');
  const { createHash } = require('node:crypto'), { serialize } = require('node:v8');
  const keys = [];
  for (const x of [1, 2]) for (const z of [1, 2]) for (const b of [0, 1]) keys.push([x, z, b]);
  const bytes = keys.map((key) => serialize(world.tile(...key)));
  world.clear();
  for (let i = keys.length - 1; i >= 0; i--) {
    assert.deepEqual(serialize(world.tile(...keys[i])), bytes[i]);
    console.log(`fixture tile ${keys[i]} forward = reverse sha256 ${createHash('sha256').update(bytes[i]).digest('hex')}`);
  }
  const r = world.region(0, 0), volume = world.district(r, 10);
  const start = performance.now();
  S.cut(r, (d) => d === 10 ? volume : world.district(r, d), 1, 2);
  console.log(`fixture cut from prepared district: ${(performance.now() - start).toFixed(2)} ms`);

  for (const x of [63.875, 64.125]) for (const z of [63.875, 64.125]) for (const b of [0, 1]) {
    const spans = world.spans(column(x), column(z), b);
    assert.equal(spans.length, 1);
    assert.deepEqual([spans[0].floor, spans[0].ceiling], [26, 32.5]);
  }
  const vertical = world.ray(64, 26, 64, 0, 1, 0, 10);
  assert.equal(vertical.kind, 'ceiling'); assert.equal(vertical.distance, 6.5);
  const slope = world.ray(55, 30, 66, 0, -3, 0, 10);
  assert.equal(slope.kind, 'floor'); assert.equal(slope.distance, 2.25);
  assert.equal(world.headroom(53, 26, 51).toFixed(1), '1.2');
  console.log('fixture continuous at X/Z 64 m and Y 28 m: open 26 to 32.5 m');
  for (const [x, expected, label] of [[64, 24, 'through opening to far wall'], [70, 3, 'into wall']]) {
    const h = world.ray(x, 27.7, 54, 0, 0, 1, 32);
    assert.equal(h.kind, 'wall'); assert.equal(h.distance, expected);
    console.log(`fixture ray ${label}: expected ${expected} m, actual ${h.distance} m`);
  }
  const ramp = [], stair = [];
  for (let i = 0; i < 9; i++) {
    const z = 63.5 + i / 8;
    const f = world.support(55, 30, z).floor, t = world.support(61, 30, z).floor;
    assert.ok(Math.abs(f - (26 + (z - 60) * 3.5 / 12)) < 1e-10);
    assert.equal(t, (26000 + (1 + Math.floor((z - 62) * 2)) * 175) / 1000);
    ramp.push(+f.toFixed(5)); stair.push(t);
  }
  console.log('fixture z 63.5 to 64.5 m every 0.125 m / ramp:', ramp.join(', '), '/ stair:', stair.join(', '));
  const faces = [];
  world.faces(column(58), column(61), -1, 0, 0, (t, i, u, v, a, b, c, d) => faces.push([a, b, c, d]));
  assert.deepEqual(faces, [[26, 26, world.support(55, 30, 61).floor, world.support(55, 30, 61.25).floor]]);
  const s = world.support(73, 30, 61);
  assert.deepEqual(S.finish(s.tile, s.index), { floor: 7, wall: 4, ceiling: 0 });
  const parts = [];
  world.partsIn({ x0: 51, y0: 25, z0: 57, x1: 53, y1: 30, z1: 59 }, (t, i) => parts.push(S.part(t, i).kind));
  assert.deepEqual(parts, [S.Part.LADDER]);
}

// Spans crossing bands are complete in both. Keep only the first copy and
// sample the actual cut point, not the centre of the column on a slope.
function intervals(world, x, z, firstBand, lastBand) {
  const result = [], range = {}, zone = {}, h = metres(BAND);
  for (let b = firstBand; b <= lastBand; b++) {
    const { tile, start, end } = world.range(column(x), column(z), b, range);
    for (let i = start; i < end; i++) {
      const floor = S.floor(tile, i, x, z), ceiling = S.ceiling(tile, i, x, z);
      if (ceiling <= b * h || floor >= (b + 1) * h || (b > firstBand && floor < b * h)) continue;
      const datum = S.zone(tile, tile.zone[i], zone).datum;
      result.push({ floor, ceiling, datum });
    }
  }
  return result;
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

const bands = [0xd7784d, 0xf1d28f, 0xa6dabc, 0x66b9c0, 0x7393c3];
function tint(base, other, weight) {
  const channel = (shift) => Math.round(((base >> shift) & 255) * (1 - weight) + ((other >> shift) & 255) * weight);
  return channel(16) << 16 | channel(8) << 8 | channel(0);
}

function planColor(spans) {
  if (!spans.length) return 0x192b34;
  const { floor, ceiling, datum } = spans[0], h = ceiling - floor;
  const base = bands[h < 1.7 ? 0 : h < 3 ? 1 : h < 5 ? 2 : h < 10 ? 3 : 4];
  return tint(base, floor < datum ? 0x274b95 : 0x99374c, Math.min(0.85, Math.abs(floor - datum) / 4));
}

const names = { openField: 'OPEN', splitLevel: 'SPLIT', pillarGrid: 'PILLARS' };
const titleCase = s => (names[s] || s.replace(/([a-z])([A-Z])/g, '$1 $2')).toUpperCase();
const districtLabel = d => `${d.index} ${titleCase(d.typology)} C${d.crowding}`;
const purple = 0x893783, blue = 0x147abb;
function overlayParts(img, world, regions, X, Z) {
  const handrail = require('../../level0/world/45-parts.js').KIND.HANDRAIL;
  for (const r of regions) for (const d of r.districts) {
    const t = world.district(r, d.index, 0);
    for (let i = 0; i < t.parts.length; i += 7) {
      const [kind,x0,y0,z0,x1,y1,z1] = t.parts.subarray(i, i + 7);
      if (y1 <= 0 || y0 >= 28000) continue;
      const x = X(x0 / 250), z = Z(z0 / 250);
      const guard = kind === S.Part.RAIL || kind === handrail;
      const size = guard ? 2 : 4;
      img.rect(x - 1, z - 1, Math.max(size, X(x1 / 250) - x), Math.max(size, Z(z1 / 250) - z),
        guard ? purple : kind === S.Part.LADDER ? red : blue);
    }
  }
}

function overlayLabels(img, world, regions, X, Z) {
  const Gen = require('../../level0/world/20-generate.js');
  for (const r of regions) {
    const { districts, lean } = Gen.describe(world, r.rx, r.rz);
    const left = Math.max(0, X(r.bounds.x0)), top = Math.max(TOP, Z(r.bounds.z0));
    const right = Math.min(W, X(r.bounds.x1)), bottom = Math.min(TOP + W, Z(r.bounds.z1));
    const line = 'LEAN  ' + (lean || []).map(titleCase).join(' / ');
    if (lean && right - left > 120 + 12 * line.length && bottom - top > 100) {
      img.rect(left + 90, top, 12 * line.length + 20, 31, ink);
      img.label(left + 100, top + 9, line, dim);
    }
    for (const d of districts) {
      const core = r.districts[d.index].core, text = districtLabel(d);
      const x0 = Math.max(left, X(core.x0)), x1 = Math.min(right, X(core.x1));
      const z0 = Math.max(top, Z(core.z0)), z1 = Math.min(bottom, Z(core.z1));
      const scale = x1 - x0 >= text.length * 12 + 20 ? 2 : 1;
      const width = text.length * 6 * scale + 12, height = 7 * scale + 10;
      if (x1 - x0 < width || z1 - z0 < height + 60) continue;
      const x = Math.round((x0 + x1 - width) / 2), z = z1 - height - 12;
      img.rect(x, z, width, height, ink);
      img.label(x + 6, z + 5, text, paper, scale);
    }
  }
}

function plan(world, opts) {
  const { seed = world.seed, x, z, size, firstBand = 0, lastBand = firstBand, lattice, fixture } = opts;
  const scale = W / size, left = x - size / 2, top = z - size / 2;
  const name = fixture ? 'SYNTHETIC FIXTURE / PLAN' : lattice ? 'LEVEL 0 / REGION LATTICE' : 'LEVEL 0 / PLAN';
  const tiles = !lattice && metres(TILE) * scale >= 120;
  const grid = tiles ? `DASHED TILES ${metres(TILE)} M` : `REGION ${metres(REGION)} M`;
  const img = sheet(`${name}     SEED ${seed}`,
    `CENTRE ${x},${z} M    WIDTH ${size} M    ${grid}    GRID ${SNAP} M    +Z DOWN`, W + (lattice ? 68 : 118));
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
        let prev = -1, previousX, color, stacked;
        for (let i = x0; i < x1; i++) {
          const qx = column(left + (i + 0.5) / scale), k = districtAt(r, qx, qz);
          const edge = i > x0 && prev !== k || j > z0 && above[i] !== k;
          if (lattice) color = shades[k % shades.length];
          else if (previousX !== qx) {
            const spans = intervals(world, metres(qx + 0.5), metres(qz + 0.5), firstBand, lastBand);
            color = planColor(spans); stacked = spans.length > 1;
            previousX = qx;
          }
          const hatch = stacked && (i + j) % 13 < 3;
          img.pixel(i, j, edge ? 0x7c958f : hatch ? tint(color, ink, 0.43) : color);
          above[i] = prev = k;
        }
      }
    }
  }

  if (tiles) {
    for (let q = (Math.floor(left / metres(TILE)) + 1) * TILE; X(q) < W; q += TILE) {
      for (let j = 0; j < W; j += 16) img.rect(X(q), TOP + j, 1, 7, paper);
    }
    for (let q = (Math.floor(top / metres(TILE)) + 1) * TILE; Z(q) < TOP + W; q += TILE) {
      for (let i = 0; i < W; i += 16) img.rect(i, Z(q), 7, 1, paper);
    }
  }

  function dot(u, v) { img.rect(u - 3, v - 3, 7, 7, ink); }
  function site(u, v) {
    for (let d = -10; d <= 10; d++) img.rect(u - 10 + Math.abs(d), v + d, 21 - 2 * Math.abs(d), 1, red);
    img.rect(u - 2, v - 2, 5, 5, paper);
  }
  if (!lattice && !fixture && opts.parts) overlayParts(img, world, regions, X, Z);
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
  if (!lattice && !fixture && opts.labels) overlayLabels(img, world, regions, X, Z);
  const y = W + TOP;
  img.rect(0, y, W, lattice ? 68 : 118, paper);
  if (!lattice) {
    img.label(24, y + 78, 'CLEAR M', ink);
    const legend = ['LOW', '1.7-3', '3-5', '5-10', '10+'];
    for (let i = 0; i < bands.length; i++) {
      img.rect(126 + i * 106, y + 74, 23, 22, bands[i]);
      img.label(157 + i * 106, y + 78, legend[i], ink);
    }
    img.label(665, y + 78, 'HATCH STACKED', ink);
    img.label(851, y + 78, 'RED ABOVE', 0x99374c);
    img.label(985, y + 78, 'BLUE BELOW DATUM', 0x274b95);
  }
  img.rect(24, y + 31, 30, 3, ink); img.label(66, y + 26, 'REGION', ink);
  dot(193, y + 32); img.label(211, y + 26, 'DISTRICT SEED', ink);
  site(420, y + 32); img.label(443, y + 26, 'GREAT SITE', ink);
  img.rect(610, y + 31, 30, 3, teal); img.label(654, y + 26, 'LONG AXIS', ink);
  const bar = [2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, SNAP].find((m) => m * scale <= 230);
  const len = Math.round(bar * scale);
  img.rect(W - 26 - len, y + 30, len, 5, ink);
  for (const u of [W - 26 - len, W - 26]) img.rect(u, y + 24, 3, 17, ink);
  img.label(W - 42 - len - 12 * `${bar} M`.length, y + 26, `${bar} M`, ink);
  if (!lattice && !fixture && (opts.labels || opts.parts)) {
    img.rect(0, y + 47, W, 20, paper);
    if (opts.labels) img.label(24, y + 50, 'C CROWDING 0-100', ink);
    if (opts.parts) {
      img.label(320, y + 50, 'RAILS', purple);
      img.label(430, y + 50, 'LADDERS', red);
      img.label(566, y + 50, 'FITTINGS AND GLASS', blue);
    }
  }
  return img.encode();
}

function section(world, source, [x, z, endX, endZ], firstBand = 0, lastBand = firstBand) {
  const dx = endX - x, dz = endZ - z, length = Math.hypot(dx, dz);
  const cols = [], width = W - 100;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < width; i++) {
    const t = (i + 0.5) / width, spans = intervals(world, x + dx * t, z + dz * t, firstBand, lastBand);
    for (const s of spans) {
      if (!Number.isFinite(s.floor)) { s.floor = firstBand * metres(BAND); s.bottomless = true; }
      if (!Number.isFinite(s.ceiling)) s.ceiling = (lastBand + 1) * metres(BAND);
      lo = Math.min(lo, s.floor); hi = Math.max(hi, s.ceiling);
    }
    cols.push(spans);
  }
  if (hi < lo) lo = hi = 0;
  const scale = Math.min(width / length, 600 / Math.max(1, hi - lo));
  const height = Math.max(320, Math.ceil((hi - lo) * scale) + 96);
  const img = sheet(`${source} / SECTION`,
    `FROM ${x},${z} TO ${endX},${endZ} M    CUT ${+length.toFixed(2)} M    DASHED BANDS ${metres(BAND)} M`, height);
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
      if (!s.bottomless) img.rect(84 + i, y + h - 3, 1, 3, 0xe09d4b);
    }
  });
  for (let b = Math.floor(lo / metres(BAND)) + 1; b * metres(BAND) < hi; b++) {
    for (let i = 84; i < 84 + width; i += 14) img.rect(i, Y(b * metres(BAND)), 7, 1, teal);
  }
  if (hi === lo) img.label(460, TOP + 130, 'NO SPANS ON THIS CUT', paper);
  return img.encode();
}

// Flat colours by face orientation and height; no fixture-specific geometry,
// lights, or hidden lines. Use the same first-hit query as the walker.
function eye(world, source, [x, z, yaw, feet = 0]) {
  const height = 675, y = feet + EYE, angle = yaw * Math.PI / 180;
  const sx = Math.sin(angle), sz = Math.cos(angle), focal = W / 2, far = 160;
  const img = sheet(`${source} / EYE`, `POSITION ${x},${z} M    YAW ${yaw} DEG    FEET ${feet} M    EYE +${EYE} M`, height);
  if (!world.headroom(x, y, z)) {
    img.rect(0, TOP, W, height, ink);
    img.label(408, TOP + 320, 'NO OPEN SPAN AT THIS EYE POSITION', paper);
    return img.encode();
  }
  const hit = {};
  for (let i = 0; i < W; i++) {
    const u = (i + 0.5 - W / 2) / focal, dx = sx + sz * u, dz = sz - sx * u;
    for (let j = 0; j < height; j++) {
      const dy = (height / 2 - j - 0.5) / focal;
      world.ray(x, y, z, dx, dy, dz, far, hit);
      const depth = hit.distance / Math.sqrt(dx * dx + dy * dy + dz * dz);
      let color = dim;
      if (hit.kind === 'wall') {
        const plane = Math.abs(depth * (hit.nx ? dx : dz));
        color = (hit.nx ? 0xc4a471 : 0xffe5aa) - 0x010101 * Math.min(80, Math.round(plane * 4));
      } else if (hit.kind === 'floor') {
        color = 0x8d7254 + 0x010101 * Math.round(Math.min(40, Math.max(-40, (EYE + depth * dy) * 10)));
      } else if (hit.kind === 'ceiling') {
        color = paper - 0x010101 * Math.round(Math.min(48, Math.abs(depth * dy) * 7));
      }
      img.pixel(i, TOP + j, color);
    }
  }
  return img.encode();
}

// Use an actual walker pose from the middle of the district's distribution
// of visible floor, without choosing a special feature or a lit patch.
function contactPose(world, region, d) {
  const { samples } = require('./world-variety.js'), { map } = require('./world-reveal.js');
  const poses = [];
  let start;
  for (const p of samples(world, region, d)) {
    if (p.distance === 0) start = p;
    if (p.distance !== 1 || p.mode !== 'walk') continue;
    const eye = p.crouched ? 1 : 1.6;
    const yaw = Math.atan2(p.x - start.x, p.z - start.z) * 180 / Math.PI;
    poses.push({ eye: [p.x, p.feet + eye, p.z], yaw, area: map(world, p, eye, false).area });
  }
  if (!poses.length) throw Error(`no eye in district ${d.index}`);
  return poses.sort((a, b) => a.area - b.area)[poses.length >> 1];
}

// A board has 160 unrelated cameras. Instead of prefetching whole walking
// spheres, bound each pixel ray through its first span hit. Request all
// tiles within each bound, including thin fittings in front of that hit.
function visibleTiles(world, { eye: [x,y,z], yaw }, w, h) {
  const a = yaw * Math.PI / 180, sx = Math.sin(a), sz = Math.cos(a);
  const tiles = new Map(), hit = {};
  for (let i = 0; i < w; i++) {
    const u = (2*i + 1 - w) / w, dx = sx + sz * u, dz = sz - sx * u;
    for (let j = 0; j < h; j++) {
      const dy = (h - 2*j - 1) / w, length = Math.hypot(dx, dy, dz);
      const r = world.ray(x,y,z,dx,dy,dz,160*length,hit).distance / length + 0.02;
      const bx = x + r * dx, by = y + r * dy, bz = z + r * dz;
      for (let tx = Math.floor(Math.min(x,bx)/32); tx <= Math.floor(Math.max(x,bx)/32); tx++) {
        for (let tz = Math.floor(Math.min(z,bz)/32); tz <= Math.floor(Math.max(z,bz)/32); tz++) {
          for (let b = Math.floor(Math.min(y,by)/28); b <= Math.floor(Math.max(y,by)/28); b++) {
            tiles.set(`${tx},${tz},${b}`, [tx,tz,b]);
          }
        }
      }
    }
  }
  return [...tiles.values()];
}

// Runs in the same headless preview and worker as look-scenes. Transfer
// raw rows into the board instead of saving 160 temporary screenshots.
async function capture(pose, tiles, w, h) {
  canvas.width = w; canvas.height = h;
  const keys = tiles.map(a => WorldTiles.request(...a));
  for (const key of keys) WorldTiles.requestLight(key);
  while (keys.some(k => !WorldTiles.light(k))) {
    if (error) throw Error(error.message);
    await new Promise(requestAnimationFrame);
  }
  Level0GL.frame({ ...pose, vhs: false, time: 0, haze: 'thin' });
  const gl = canvas.getContext('webgl2'), data = new Uint8Array(w*h*4);
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
  const stats = Level0GL.stats();
  if (gl.getError() || !stats.lit || stats.lit !== stats.drawn) throw Error(`GL capture failed ${JSON.stringify(stats)}`);
  for (const key of keys) WorldTiles.release(key);
  let raw = '';
  for (let i = 0; i < data.length; i += 8192) raw += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(raw);
}

async function contacts(opts, save) {
  const { launch } = require('./headless.js'), Gen = require('../../level0/world/20-generate.js');
  const w = 288, h = 162, row = h + 44;
  const page = await launch({ timeout: 120000 });
  try {
    for (let i = 0; i < (opts.seeds ?? 10); i++) {
      const seed = opts.seed + i, world = Gen.create(seed, { maxDistricts: 24, maxTiles: 224 });
      const region = world.region(0, 0), { districts } = Gen.describe(world);
      save(`plan-${seed}`, plan(world, { x: 0, z: 0, size: metres(REGION), labels: true, parts: true }));
      await page.open(`/level0/gl/preview.html?test&seed=${seed}`);
      await page.evaluate('window.ready');
      const img = sheet(`LEVEL 0 / DISTRICT EYES     SEED ${seed}`,
        'WEBGL2   THIN HAZE   MEDIAN WALKER VIEW BY AREA   C CROWDING 0-100   SAME ORDER AS PLAN', row * 4);
      img.rect(0, TOP, W, row * 4, ink);
      for (const d of districts) {
        const pose = contactPose(world, region, d), tiles = visibleTiles(world, pose, w, h);
        const raw = await page.evaluate(`(${capture})(...${JSON.stringify([pose,tiles,w,h])})`);
        const data = Buffer.from(raw, 'base64');
        const x = d.index % 4 * 300 + 6, y = TOP + (d.index >> 2) * row;
        img.label(x, y + h + 9, districtLabel(d), paper);
        for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) {
          img.pixel(x + k, y + h - 1 - j, data.readUIntBE(4*(j*w + k), 3));
        }
      }
      if (page.errors.length) throw Error(page.errors.join('\n'));
      save(`eyes-${seed}`, img.encode());
    }
  } finally { await page.close(); }
}

function main(args) {
  const opts = { seed: 42, out: '/tmp/world-sheet' };
  const sections = [], eyes = [];
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--help') { console.log(USAGE); return; }
    if (flag === '--fixture') { opts.fixture = true; continue; }
    if (flag === '--lattice') { opts.lattice = true; continue; }
    if (['--labels', '--parts', '--contact'].includes(flag)) { opts[flag.slice(2)] = true; continue; }
    if (flag === '--seeds') {
      opts.seeds = Number(args[++i]);
      if (!Number.isSafeInteger(opts.seeds) || opts.seeds < 1) throw Error('--seeds requires a positive integer');
      continue;
    }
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
  opts.x ??= opts.fixture ? 64 : 0;
  opts.z ??= opts.fixture ? 64 : 0;
  opts.size ??= opts.fixture ? 32 : 3 * metres(REGION);
  if (opts.fixture && opts.lattice) throw new Error('choose either --fixture or --lattice');
  opts.lastBand = opts.fixture ? 1 : 0;
  const { seed, out, size } = opts;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('--seed requires a 32-bit unsigned integer');
  if (size < 2 || size > 10000) throw new Error('--size must be between 2 and 10000 metres');
  if ([opts.x, opts.z, ...sections.flat(), ...eyes.flat()].some((n) => Math.abs(n) > 0x7fffffff)) {
    throw new Error('coordinates or pose outside the supported range');
  }
  if (opts.seeds && !opts.contact) throw Error('--seeds requires --contact');
  if (opts.contact && (opts.fixture || opts.lattice || sections.length || eyes.length)) throw Error('choose --contact or individual views');
  fs.mkdirSync(out, { recursive: true });
  function save(name, data) {
    const file = path.join(out, `${name}.png`);
    fs.writeFileSync(file, data);
    console.log('wrote ' + file);
  }
  if (opts.contact) return contacts(opts, save).catch(e => { console.error(e); process.exitCode = 1; });
  const generator = path.join(__dirname, '../../level0/world/20-generate.js');
  if (!opts.fixture && !opts.lattice && !fs.existsSync(generator)) throw new Error(`missing world generator: ${generator}`);
  const world = opts.fixture ? fixture(seed) : opts.lattice ? World.create(seed) : require(generator).create(seed);
  const source = opts.fixture ? 'SYNTHETIC FIXTURE' : `${opts.lattice ? 'LATTICE' : 'GENERATED'} SEED ${seed}`;
  const id = opts.fixture ? 'fixture' : seed;
  if (opts.fixture) checkFixture(world);
  if (!sections.length && !eyes.length) {
    save(`plan-${id}`, plan(world, opts));
    if (!opts.fixture) return;
    sections.push([61, 49, 61, 79], [55, 49, 55, 79]);
    eyes.push([64, 56, 0, 26]);
  }
  sections.forEach((line, i) => save(`section-${id}-${i + 1}`, section(world, source, line, 0, opts.lastBand)));
  eyes.forEach((pose, i) => save(`eye-${id}-${i + 1}`, eye(world, source, pose)));
}

module.exports = { plan, section, eye, fixture };
if (require.main === module) main(process.argv.slice(2));
