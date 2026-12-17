#!/usr/bin/env node
/* Dependency-free ceiling-volume correctness fixtures.
 * Run: node tools/level0/ceiling-check.js [--root DIR]
 * Only the in-memory renderer source is instrumented; no runtime hooks are shipped.
 * The independent reference samples occupied volume every 0.005 metres. Depths
 * use the first occupied interval's midpoint (maximum half-step uncertainty).
 */
'use strict';

const path = require('node:path');
const { ROOT, loadRenderer: compileRenderer, requireArch } = require('../lib/engine.js');

const STEP = 0.005;
const MAX_DIST = 36;
const DEPTH_TOLERANCE = STEP / 2 + 1e-7;
const SIZE = { w: 81, h: 61, kf: 0.8 };
const CX = 40, CZ = 40, CS = 16;
const CLASSES = ['fog', 'floor', 'ceiling', 'wall'];
const POSES = [
  { name: 'forward', x: 8.37, z: 3.23, yaw: 0, pitch: 0, roll: 0 },
  { name: 'oblique', x: 5.31, z: 3.47, yaw: 31, pitch: 0, roll: 0 },
  { name: 'reverse', x: 8.37, z: 12.23, yaw: 180, pitch: 0, roll: 0 },
  { name: 'up', x: 8.37, z: 3.23, yaw: 0, pitch: 25, roll: 0 },
  { name: 'down', x: 5.31, z: 3.47, yaw: 31, pitch: -30, roll: 0 },
  { name: 'rolled', x: 8.37, z: 8.23, yaw: -44, pitch: 18, roll: 13 },
];
const FIXTURES = [
  { name: 'flat-control', ceiling: () => 2.6 },
  { name: 'low-lintel-2.05', ceiling: (x, z) => z === 7 ? 2.05 : 2.6 },
  { name: 'descending-1.95', ceiling: (x, z) => z < 5 ? 2.6 : z < 7 ? 2.35 : z < 9 ? 2.05 : 1.95 },
  { name: 'tall-room-4.5', ceiling: (x, z) => z < 5 ? 2.6 : 4.5 },
];

class ImageData {
  constructor(w, h) {
    this.width = w;
    this.height = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }
}

function loadRenderer(root) {
  let ceilEvents = 32;
  const instrumented = [];
  function instrument(source) {
    const ceilEventsMatch = source.match(/\bconst\s+CEIL_EVENTS\s*=\s*(\d+)\s*;/);
    if (ceilEventsMatch) ceilEvents = Number(ceilEventsMatch[1]);
    return source.replace(/function\s+(shade|shadeFace)\s*\(([^)]*)\)\s*\{/g, (declaration, name, args) => {
      const names = args.split(',').map((s) => s.trim());
      for (const required of ['out', 'p', 'hit', 't', 'len']) {
        if (!names.includes(required)) throw new Error(`${name} is missing parameter ${required}`);
      }
      instrumented.push(name);
      return declaration + '\n    __ceilingCapture(out, p, hit, t, len);';
    });
  }
  let active = null;
  function capture(out, p, hit, t, len) {
    if (!active || out !== active.target.px) throw new Error('Unexpected shading output target');
    if (!Number.isInteger(p) || p < 0 || p >= active.hits.length) throw new Error('Invalid shading pixel index');
    active.hits[p] = hit === 4 ? 3 : hit; // Soffit vertical faces are volume walls.
    active.depths[p] = t * len;
    active.calls[p]++;
  }
  const window = {};
  const arch = requireArch(root);
  if (arch) window.Arch = arch;
  compileRenderer(root, ['window', 'ImageData', 'performance', '__ceilingCapture'], [window, ImageData, performance, capture], undefined, instrument);
  if (!instrumented.length) throw new Error('No shade/shadeFace function entry found');
  const L = window.Level0;
  for (const method of ['chunkInfo', 'focus', 'makeTarget', 'render', 'renderPixels', 'setRotation']) {
    if (!L || typeof L[method] !== 'function') throw new Error(`Missing Level0.${method}`);
  }
  return {
    L, instrumented,
    draw(kind, eye, M) {
      const target = L.makeTarget(SIZE.w, SIZE.h);
      for (const name of ['ceCount', 'ceStart', 'ceEnd']) {
        if (!ArrayBuffer.isView(target[name]) || target[name].length !== SIZE.w) {
          throw new Error(`makeTarget.${name} must be preallocated per column`);
        }
      }
      for (const name of ['ceT', 'ceBefore', 'ceAfter', 'ceLit', 'ceSn', 'ceU', 'ceSide']) {
        if (!ArrayBuffer.isView(target[name]) || target[name].length !== SIZE.w * ceilEvents) {
          throw new Error(`makeTarget.${name} must preallocate ${ceilEvents} events per column`);
        }
      }
      const state = {
        target, hits: new Int8Array(SIZE.w * SIZE.h).fill(-1),
        depths: new Float64Array(SIZE.w * SIZE.h).fill(NaN),
        calls: new Uint16Array(SIZE.w * SIZE.h),
      };
      active = state;
      try {
        state.fast = L[kind](target, eye, M, 0, SIZE.h, SIZE.kf);
      } finally {
        active = null;
      }
      return state;
    },
  };
}

// Snapshot fixture geometry independently of the renderer's assembled window.
function installFixture(L, fixture) {
  const chunk = L.chunkInfo(CX, CZ);
  if (!chunk.ce || Object.prototype.toString.call(chunk.ce) !== '[object Float64Array]' || chunk.ce.length !== CS * CS) {
    throw new Error('chunkInfo.ce must expose a mutable Float64Array[256]');
  }
  for (const name of ['solid', 'lamp']) {
    if (!chunk[name] || chunk[name].length !== CS * CS) throw new Error(`chunkInfo.${name} must expose 256 mutable entries`);
  }
  chunk.lamp.fill(0);
  // The fixture defines its own flat floor and per-cell ceilings; a generated chunk may carry
  // a slope piece, so zero every height and gradient first.
  chunk.fl.fill(0); chunk.flGx.fill(0); chunk.flGz.fill(0); chunk.ceGx.fill(0); chunk.ceGz.fill(0);
  for (let z = 0; z < CS; z++) for (let x = 0; x < CS; x++) {
    const i = z * CS + x;
    chunk.solid[i] = x === 0 || z === 0 || x === CS - 1 || z === CS - 1 ? 1 : 0;
    chunk.ce[i] = fixture.ceiling(x, z);
  }
  // All mutations precede focus: it copies chunk data into the render window.
  const geometry = { solid: Uint8Array.from(chunk.solid), ce: Float64Array.from(chunk.ce) };
  L.focus(CX * CS + 8, CZ * CS + 8);
  return geometry;
}

function occupied(geometry, x, y, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  if (ix < 0 || iz < 0 || ix >= CS || iz >= CS) return true;
  const i = iz * CS + ix;
  return geometry.solid[i] !== 0 || y >= geometry.ce[i] || y <= 0;
}

function reference(geometry, eye, M) {
  const count = SIZE.w * SIZE.h;
  const hits = new Int8Array(count), depths = new Float64Array(count), edges = new Uint8Array(count);
  const f = SIZE.w * SIZE.kf;
  for (let py = 0, p = 0; py < SIZE.h; py++) for (let px = 0; px < SIZE.w; px++, p++) {
    const sx = px + 0.5 - SIZE.w / 2, sy = SIZE.h / 2 - py - 0.5;
    let dx = sx * M[0] + sy * M[3] + f * M[6];
    let dy = sx * M[1] + sy * M[4] + f * M[7];
    let dz = sx * M[2] + sy * M[5] + f * M[8];
    const len = Math.hypot(dx, dy, dz);
    dx /= len; dy /= len; dz /= len;
    const ex = eye[0] - CX * CS, ey = eye[1], ez = eye[2] - CZ * CS;
    if (occupied(geometry, ex, ey, ez)) throw new Error('Fixture eye starts in occupied volume');
    hits[p] = 0;
    depths[p] = MAX_DIST;
    for (let step = 1; step <= Math.ceil(MAX_DIST / STEP); step++) {
      const distance = Math.min(step * STEP, MAX_DIST);
      if (!occupied(geometry, ex + dx * distance, ey + dy * distance, ez + dz * distance)) continue;
      const previous = (step - 1) * STEP;
      depths[p] = (previous + distance) / 2;
      // Refine the occupied transition only to identify its surface normal; the
      // reported reference depth deliberately retains half-step uncertainty.
      let lo = previous, hi = distance;
      for (let i = 0; i < 28; i++) {
        const mid = (lo + hi) / 2;
        if (occupied(geometry, ex + dx * mid, ey + dy * mid, ez + dz * mid)) hi = mid;
        else lo = mid;
      }
      const before = Math.max(0, lo - 1e-8), after = hi + 1e-8;
      const bx = Math.floor(ex + dx * before), bz = Math.floor(ez + dz * before);
      const ax = Math.floor(ex + dx * after), az = Math.floor(ez + dz * after);
      const hy = ey + dy * hi;
      hits[p] = hy <= 1e-7 ? 1 : bx !== ax || bz !== az ? 3 : 2;
      // A class tie is permissible only at a real horizontal/vertical edge.
      const hx = ex + dx * hi, hz = ez + dz * hi;
      const gridEdge = Math.min(Math.abs(hx - Math.round(hx)), Math.abs(hz - Math.round(hz))) <= STEP;
      const nearPlane = Math.abs(hy) <= STEP || Math.abs(hy - geometry.ce[bz * CS + bx]) <= STEP ||
        (ax >= 0 && ax < CS && az >= 0 && az < CS && Math.abs(hy - geometry.ce[az * CS + ax]) <= STEP);
      edges[p] = gridEdge && nearPlane ? 1 : 0;
      break;
    }
  }
  return { hits, depths, edges };
}

function compareReference(actual, expected) {
  const result = { pixels: expected.hits.length, classes: [0, 0, 0, 0], missing: 0, classErrors: 0, depthErrors: 0, edgeTies: 0, maxDepthError: 0, examples: [] };
  for (let p = 0; p < expected.hits.length; p++) {
    const hit = actual.hits[p], want = expected.hits[p];
    if (hit >= 0 && hit <= 3) result.classes[hit]++;
    const error = Math.abs(actual.depths[p] - expected.depths[p]);
    const missing = actual.calls[p] === 0 || !Number.isFinite(actual.depths[p]) || hit < 0 || hit > 3;
    const depthError = !missing && error > DEPTH_TOLERANCE;
    const classError = !missing && hit !== want;
    const edgeTie = classError && !depthError && expected.edges[p] !== 0;
    if (missing) result.missing++;
    if (depthError) result.depthErrors++;
    if (edgeTie) result.edgeTies++;
    else if (classError) result.classErrors++;
    if (!missing) result.maxDepthError = Math.max(result.maxDepthError, error);
    if ((missing || depthError || (classError && !edgeTie)) && result.examples.length < 8) {
      result.examples.push({ x: p % SIZE.w, y: Math.floor(p / SIZE.w), expected: CLASSES[want], actual: CLASSES[hit] || 'missing', referenceDepth: expected.depths[p], actualDepth: Number.isFinite(actual.depths[p]) ? actual.depths[p] : null });
    }
  }
  result.edgeTieLimit = Math.max(2, Math.floor(result.pixels * 0.001));
  result.ok = result.missing === 0 && result.classErrors === 0 && result.depthErrors === 0 && result.edgeTies <= result.edgeTieLimit;
  return result;
}

function comparePaths(a, b, expected) {
  let pixelDifferences = 0, classDifferences = 0, depthDifferences = 0, maxDepthDifference = 0, edgeTies = 0;
  for (let p = 0; p < a.hits.length; p++) {
    if (a.target.px[p] !== b.target.px[p]) pixelDifferences++;
    const difference = Math.abs(a.depths[p] - b.depths[p]);
    const classMismatch = a.hits[p] !== b.hits[p];
    const depthMismatch = !Number.isFinite(difference) || difference > 1e-8;
    if ((classMismatch || depthMismatch) && expected.edges[p] && difference <= STEP + 1e-7) {
      edgeTies++;
    } else {
      if (classMismatch) classDifferences++;
      if (depthMismatch) depthDifferences++;
    }
    if (Number.isFinite(difference)) maxDepthDifference = Math.max(maxDepthDifference, difference);
  }
  const edgeTieLimit = Math.max(2, Math.floor(a.hits.length * 0.001));
  return { pixelDifferences, classDifferences, depthDifferences, maxDepthDifference, edgeTies, edgeTieLimit, ok: classDifferences === 0 && depthDifferences === 0 && edgeTies <= edgeTieLimit };
}

function main() {
  let root = ROOT;
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--root' && i + 1 < args.length) root = path.resolve(args[++i]);
    else if (args[i] === '--help' || args[i] === '-h') {
      process.stdout.write('Usage: node tools/level0/ceiling-check.js [--root DIR]\n');
      return;
    } else throw new Error(`Unknown or incomplete argument: ${args[i]}`);
  }
  const report = { ok: true, stepMetres: STEP, depthToleranceMetres: DEPTH_TOLERANCE, maxDistanceMetres: MAX_DIST, size: SIZE, eventCapacityExpected: 16, fixtures: [] };
  for (const fixture of FIXTURES) {
    const renderer = loadRenderer(root);
    const geometry = installFixture(renderer.L, fixture);
    const entry = { name: fixture.name, instrumented: renderer.instrumented, poses: [] };
    for (const pose of POSES) {
      const eye = [CX * CS + pose.x, 1.6, CZ * CS + pose.z];
      renderer.L.setRotation(pose.yaw, pose.pitch, pose.roll);
      const M = Float64Array.from(renderer.L.R);
      const expected = reference(geometry, eye, M);
      const fast = renderer.draw('render', eye, M), pixels = renderer.draw('renderPixels', eye, M);
      const render = compareReference(fast, expected), renderPixels = compareReference(pixels, expected);
      const paths = comparePaths(fast, pixels, expected);
      const expectedFast = pose.pitch === 0 && pose.roll === 0;
      const dispatchCorrect = fast.fast === expectedFast;
      const ok = render.ok && renderPixels.ok && paths.ok && dispatchCorrect;
      entry.poses.push({ name: pose.name, eye, yaw: pose.yaw, pitch: pose.pitch, roll: pose.roll, usedFastPath: fast.fast, dispatchCorrect, render, renderPixels, fastVsPixel: paths, ok });
      if (!ok) report.ok = false;
    }
    report.fixtures.push(entry);
  }
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.ok) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, error: error.stack || String(error) }, null, 2) + '\n');
  process.exitCode = 1;
}
