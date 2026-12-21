#!/usr/bin/env node
/* Level 0 pixel/light goldens and render micro-bench. Node only, no dependencies.
 *
 *   node tools/level0/golden.js --check [tour]  compare against them; exit 1 on any difference
 *   node tools/level0/golden.js --check --base DIR   the MICRO A/B against DIR (as --micro --base DIR),
 *                                              then the same check; exit 1 if either fails
 *   node tools/level0/golden.js --micro [--base DIR]  render ms, median of 21; with --base an
 *                                              interleaved A/B and the MICRO gate table
 *   --no-confirm  one block per case (no confirmation re-measurement).
 * Options:
 *   --root DIR     directory whose render.js is tested (default .)
 *   --base DIR     reference render.js, loaded as a second instance in this process. --check
 *                  renders it at failing poses for differing-pixel counts and base/diff PNGs,
 *                  and times it interleaved with --root (MICRO-FLAT), as --micro.
 *   --out DIR      PNGs of failing images (default /tmp/l0-golden)
 *   --label ID     also write tools/results/ID.json
 *
 * `tour` (immutable, v18.json): the 24 tour stops of tools/level0/poses.json at 1440×900
 * (still 693×433) and 390×844 (still 304×658), the 2 look poses at both, and the baked
 * Float32 light maps (wall and floor) of the 6 core chunks and the 14 ring chunks (depth 1). Its recorded 11×11 geometry hash is informational only: --check instead
 * compares every depth ≤ 1 chunk's solid, lamp and vari against tools/level0/golden/v18-protected.json
 * and every depth 2 chunk against that file's guard group, and requires a ceiling height field
 * of 2.6 m and no dark cells in both (the ring's 3 x 3 bakes read the guard band).
 *
 * Every image comes from a fresh render.js instance: setSeed (when not the default), focus,
 * bakeStep(1e9) until idle, then render() and renderPixels() into new targets, as world.js
 * drawStill does (eye = [x, ey, z], M = a copy of R, kf = f / canvas width). Image hashes
 * are SHA-256 of the RGBA bytes. Level poses also record how many pixels render() (the
 * column fast path) and renderPixels() differ by.
 *
 * --micro times full frames at 520×325 (desktop kf) and 228×494 (phone kf): the tour poses
 * of their viewport through render() and renderPixels(). The column cache (colKey) is
 * cleared before every sample, so each sample includes the column pass as a moving frame
 * does. One instance per side stays loaded. After a 3 s warm-up and 4 untimed samples per
 * case, each of the 21 samples renders one frame per side in 8-row strips, as drawStill
 * does, with the sides alternating strip by strip (AB, BA, ...), so both run under the same
 * clock and load. A case reports each side's median ms and, as its ratio, the median of the
 * 21 per-sample cand/base ratios. Confirmation: when that ratio is off by more than 3% in
 * either direction, the case is measured in 2 more blocks (4 untimed + 21 samples each) and
 * reports the medians of the 3 blocks (`blocks: 3`, `blockRatios`). A real regression
 * persists across blocks; noise does not. Without --base there is no ratio to confirm.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { png } = require('./png.js');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { loadRenderer: compileRenderer, requireArch } = require('../lib/engine.js');

const TOOLS = __dirname;
const Seam = require('../../level0/world/70-seam.js');
const KINDS = ['render', 'renderPixels'];
const VIEWPORTS = ['desktop', 'phone'];
const MICRO_SIZE = { desktop: { w: 520, h: 325 }, phone: { w: 228, h: 494 } };
const SAMPLES = 21;
const SLICE = 8;                          // rows per strip (world.js drawStill)
const CONFIRM_DEV = 0.03;                 // first-block |ratio − 1| that triggers confirmation
const CONFIRM_BLOCKS = 3;                 // blocks measured for a confirmed case
const GATES = { flatFast: 1.05, flatPixels: 1.10 };

/* ---------- Command line ---------- */
const USAGE = fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^#!.*\n\/\* ?/, '').replace(/^ \* ?/gm, '');
function parseArgs(argv) {
  const o = { root: '.', base: null, golden: path.join(TOOLS, 'golden', 'v18.json'), out: '/tmp/l0-golden', label: null, check: null, micro: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => { if (i + 1 >= argv.length) die(`${a} needs a value`); return argv[++i]; };
    if (a === '--help' || a === '-h') { process.stdout.write(USAGE); process.exit(0); }
    else if (a === '--check') { o.check = true; if (argv[i + 1] === 'tour') i++; }
    else if (a === '--micro') o.micro = true;
    else if (a === '--no-confirm') o.confirm = false;
    else if (a === '--root') o.root = next();
    else if (a === '--base') o.base = next();
    else if (a === '--out') o.out = path.resolve(next());
    else if (a === '--label') o.label = next();
    else die(`unknown argument ${a} (see --help)`);
  }
  if (!o.check && !o.micro) die('nothing to do: give --check or --micro (see --help)');
  if (o.label && !/^[\w.-]+$/.test(o.label)) die('--label takes letters, digits, ".", "_" and "-"');
  return o;
}
function die(msg) { console.error('golden.js: ' + msg); process.exit(2); }

/* ---------- Helpers ---------- */
const sha256 = (...parts) => { const h = crypto.createHash('sha256'); for (const p of parts) h.update(p); return h.digest('hex'); };
const bytes = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
const median = (xs) => { const s = Float64Array.from(xs).sort(); const n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const r3 = (x) => Math.round(x * 1000) / 1000;
const readSys = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return null; } };

// Machine conditions, read only (the same fields as tools/page/bench.py).
function conditions() {
  let profile = null;
  try { profile = execFileSync('powerprofilesctl', ['get'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { /* not installed */ }
  const cf = '/sys/devices/system/cpu/cpu0/cpufreq/';
  const freqs = [];
  for (const d of fs.readdirSync('/sys/devices/system/cpu').filter((n) => /^cpu\d+$/.test(n))) {
    const v = Number(readSys(`/sys/devices/system/cpu/${d}/cpufreq/scaling_cur_freq`));
    if (v) freqs.push(v);
  }
  const ac = readSys('/sys/class/power_supply/AC/online');
  return {
    t: new Date().toISOString(), profile, governor: readSys(cf + 'scaling_governor'), driver: readSys(cf + 'scaling_driver'),
    epp: readSys(cf + 'energy_performance_preference'), maxFreqKHz: Number(readSys(cf + 'scaling_max_freq')) || null,
    cpu0FreqKHz: Number(readSys(cf + 'scaling_cur_freq')) || null,
    meanFreqKHz: freqs.length ? Math.round(freqs.reduce((a, b) => a + b, 0) / freqs.length) : null,
    acOnline: ac === null ? null : Number(ac), loadavg: os.loadavg().map((x) => Math.round(x * 100) / 100),
    cpu: os.cpus()[0]?.model ?? null, node: process.version,
  };
}

/* ---------- Loading render.js ---------- */
class ImageData {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
}
// A fresh renderer instance. render.js runs as a function body in this realm (a vm context
// would route every global lookup, Math included, through an interceptor and slow the hot
// loops several times over). Map is shadowed by a subclass that remembers its instances and
// the last value stored, so the chunk records (and with them vari and the light maps, which
// the API doesn't export) can be read without changing render.js.
function loadRenderer(dir) {
  const digest = crypto.createHash('sha256');
  let file;
  const maps = [];
  let lastSet = null;
  class TrackedMap extends Map {
    constructor(it) { super(it); maps.push(this); }
    set(k, v) { lastSet = v; return super.set(k, v); }
  }
  const window = { Arch: requireArch(dir) };
  compileRenderer(dir, ['window', 'ImageData', 'performance', 'Map'], [window, ImageData, performance, TrackedMap], (src, part) => {
    file ??= part;
    digest.update(src);
    return src;
  });
  const L = window.Level0;
  if (!L || typeof L.render !== 'function') throw new Error(`${file} did not define window.Level0`);
  // The chunk record behind chunkInfo(cx, cz), creating it if needed. With a full store
  // (64 chunks) and no window around it, chunk() evicts the record it has just created
  // (render.js sets `use` after evict()), so the record stored last is checked first.
  const chunk = (cx, cz) => {
    const info = L.chunkInfo(cx, cz);
    if (lastSet && lastSet.solid === info.solid) return lastSet;
    for (const m of maps) for (const v of m.values()) if (v && v.solid === info.solid) return v;
    throw new Error('chunk record not found in ' + file);
  };
  L.setPlanSource(Seam.planSource(L.seed(), L.edgeFor));
  return { L, chunk, sha256: digest.digest('hex') };
}

function settle(inst, seed, x, z) {
  const { L } = inst;
  if (L.seed() !== seed) {
    L.setSeed(seed, true);
    L.setPlanSource(Seam.planSource(seed, L.edgeFor));
  }
  L.focus(x, z);
  for (let i = 0; i < 1000 && (L.bakeStep(1e9) & 1); i++);
  if (L.bakeStep(0) & 1) throw new Error('bake queue did not empty');
}

/* ---------- Hashes ---------- */
const lightOf = (ch) => ({ light: sha256(bytes(ch.light)), floor: sha256(bytes(ch.floor)) });
const depth = (cx, cz) => Math.max(Math.max(0, -cx, cx - 2), Math.max(0, -cz, cz - 1));

// Baked light of the 6 core and 14 ring chunks. A baked map depends only on the 3 × 3
// chunks' geometry, so the order of the focus calls doesn't matter.
function tourLight(dir, seed) {
  const inst = loadRenderer(dir);
  const want = [];
  for (let cz = -1; cz <= 2; cz++) for (let cx = -1; cx <= 3; cx++) want.push([cx, cz]);
  const out = { core: {}, ring: {} };
  const done = new Set();
  for (const [cx, cz] of want) {
    if (done.has(cx + ',' + cz)) continue;
    settle(inst, seed, cx * 16 + 8, cz * 16 + 8);
    for (const [x, z] of want) {
      const k = x + ',' + z, ch = inst.chunk(x, z);
      if (done.has(k) || !ch.baked) continue;
      done.add(k);
      out[depth(x, z) === 0 ? 'core' : 'ring'][k] = lightOf(ch);
    }
  }
  const sort = (o) => Object.fromEntries(want.map(([x, z]) => x + ',' + z).filter((k) => k in o).map((k) => [k, o[k]]));
  return { core: sort(out.core), ring: sort(out.ring) };
}

/* ---------- Rendering ---------- */
function draw(inst, pose, size, kind) {
  const { L } = inst;
  const T = L.makeTarget(size.w, size.h);
  L.setRotation(pose.yaw, pose.pitch, pose.roll);
  const M = Float64Array.from(L.R), eye = [pose.x, pose.ey, pose.z];
  if (kind === 'render') L.render(T, eye, M, 0, T.h, size.kf);
  else L.renderPixels(T, eye, M, 0, T.h, size.kf);
  return T.img.data;
}
const level = (p) => p.pitch === 0 && p.roll === 0;
function diffCount(a, b) {
  const x = new Uint32Array(a.buffer, a.byteOffset, a.length >> 2), y = new Uint32Array(b.buffer, b.byteOffset, b.length >> 2);
  let n = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) n++;
  return n;
}

// Everything recorded for one pose, rendered by a fresh instance of dir's render.js.
function measurePose(dir, pose, sizes) {
  const inst = loadRenderer(dir);
  settle(inst, pose.seed, pose.x, pose.z);
  const images = {}, pixels = {};
  for (const vp of pose.sizes) {
    images[vp] = {}; pixels[vp] = {};
    for (const kind of KINDS) {
      const px = draw(inst, pose, sizes[vp], kind);
      pixels[vp][kind] = px;
      images[vp][kind] = sha256(px);
    }
    if (level(pose)) images[vp].fastVsPixels = diffCount(pixels[vp].render, pixels[vp].renderPixels);
  }
  return { images, pixels };
}

// Equal pixels as a dim grey copy of the candidate, differing pixels in magenta.
function diffImage(a, b) {
  const out = new Uint8ClampedArray(a.length);
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) { out[i] = 255; out[i + 1] = 0; out[i + 2] = 255; }
    else out[i] = out[i + 1] = out[i + 2] = (a[i] + a[i + 1] + a[i + 2]) / 10;
    out[i + 3] = 255;
  }
  return out;
}

/* ---------- --check ---------- */
// Chunks whose light records ({light, floor} hashes per "cx,cz") differ, with the maps.
function lightDiff(want, got) {
  const bad = [];
  for (const k of new Set([...Object.keys(want), ...Object.keys(got)])) {
    const a = want[k], b = got[k];
    if (!a || !b) { bad.push(`${k} (${b ? 'baked, not in golden' : 'not baked'})`); continue; }
    const maps = ['light', 'floor'].filter((m) => a[m] !== b[m]);
    if (maps.length) bad.push(`${k} (${maps.join('+')})`);
  }
  return bad;
}
function checkGolden(o, golden) {
  const fails = [], lines = [];
  let pngs = 0, images = 0, posesChecked = 0;
  const ref = o.base ? path.resolve(o.base) : null;
  fs.mkdirSync(o.out, { recursive: true });
  const note = (s) => { lines.push(s); console.log(s); };
  const sec = golden.tour;
  if (!sec) die(`${o.golden} has no tour section`);
  const inst = loadRenderer(o.root);
  const protectedRef = JSON.parse(fs.readFileSync(path.join(TOOLS, 'golden', 'v18-protected.json'), 'utf8'));
  // Depth <= 1 (core + ring) is protected; depth 2 is the guard band the ring's 3 x 3
  // bakes read, so it must stay as it was as well.
  for (const [group, chunks] of [['protected (depth <= 1)', protectedRef.chunks], ['guard (depth 2)', protectedRef.guard]]) {
    for (const [k, expected] of Object.entries(chunks)) {
      const ch = inst.chunk(...k.split(',').map(Number));
      if (sha256(ch.solid, ch.lamp, ch.vari) !== expected ||
          (ch.ce && ch.ce.some((v) => v !== 2.6)) ||
          (ch.fl && ch.fl.some((v) => v !== 0)) ||
          (ch.segN && ch.segN.some((v) => v !== 0))) {
        fails.push(`${group} geometry ${k}`); note(`FAIL ${group} geometry ${k}`);
      }
    }
  }
  const light = tourLight(o.root, sec.light.seed);
  const bad = lightDiff({ ...sec.light.core, ...sec.light.ring }, { ...light.core, ...light.ring });
  if (bad.length) { fails.push('tour light'); note(`FAIL tour light maps (core + ring), ${bad.length} chunks differ: ${bad.join(', ')}`); }
  const fv = [];
  for (const pose of sec.poses) {
    posesChecked++;
    const { images: actual, pixels } = measurePose(o.root, pose, sec.sizes);
    for (const vp of pose.sizes) {
      const diff = actual[vp].fastVsPixels;
      if (diff === undefined) continue;
      fv.push(diff);
    }
    let refInst = null;
    for (const vp of pose.sizes) for (const kind of KINDS) {
      images++;
      if (actual[vp][kind] === pose.images[vp][kind]) continue;
      const name = `tour-${pose.id}-${vp}-${kind}`, size = sec.sizes[vp];
      fails.push(name);
      fs.writeFileSync(path.join(o.out, name + '-cand.png'), png(size.w, size.h, pixels[vp][kind])); pngs++;
      let msg = `FAIL tour ${pose.id} ${vp} ${size.w}x${size.h} ${kind}: hash differs`;
      if (ref) {
        if (!refInst) { refInst = loadRenderer(ref); settle(refInst, pose.seed, pose.x, pose.z); }
        const b = draw(refInst, pose, size, kind);
        const n = diffCount(pixels[vp][kind], b);
        fs.writeFileSync(path.join(o.out, name + '-base.png'), png(size.w, size.h, b));
        fs.writeFileSync(path.join(o.out, name + '-diff.png'), png(size.w, size.h, diffImage(pixels[vp][kind], b))); pngs += 2;
        msg += `; ${n} of ${size.w * size.h} pixels differ from --base (${(100 * n / (size.w * size.h)).toFixed(3)}%; base ${sha256(b) === pose.images[vp][kind] ? 'matches' : 'does NOT match'} the golden)`;
      } else msg += '; differing-pixel count n/a (no reference image; rerun with --base DIR)';
      note(msg + ` -> ${path.join(o.out, name)}-*.png`);
    }
  }
  console.log(`tour: ${sec.poses.length} poses checked; fast vs per-pixel at level poses: ${fv.filter((n) => n === 0).length} of ${fv.length} images with 0 differing pixels, max ${Math.max(...fv)}`);
  const ok = fails.length === 0;
  console.log(ok ? `GOLD ok: ${posesChecked} poses, ${images} images identical to ${path.relative(process.cwd(), o.golden)}` : `GOLD FAIL: ${fails.length} differences (${pngs} PNGs in ${o.out})`);
  return { ok, sections: ['tour'], poses: posesChecked, images, failures: fails, report: lines, pngDir: pngs ? o.out : null };
}

/* ---------- --micro ---------- */
function micro(o, golden) {
  const sides = [loadRenderer(o.root)];
  if (o.base) sides.push(loadRenderer(o.base));
  const tour = golden.tour.poses.filter((p) => !p.id.includes('-look-'));
  const kfs = golden.tour.sizes;
  const targets = sides.map((s) => ({ desktop: s.L.makeTarget(MICRO_SIZE.desktop.w, MICRO_SIZE.desktop.h), phone: s.L.makeTarget(MICRO_SIZE.phone.w, MICRO_SIZE.phone.h) }));
  // One sample: a full frame on every side, rendered in SLICE-row strips (as drawStill does)
  // with the sides alternating per strip, so both see the same clock and machine load.
  // Returns the summed ms per side.
  const sample = (pose, vp, kind, n) => {
    const st = sides.map((s, si) => {
      s.L.setRotation(pose.yaw, pose.pitch, pose.roll);
      targets[si][vp].colKey[0] = NaN;
      return { M: Float64Array.from(s.L.R), eye: [pose.x, pose.ey, pose.z], ms: 0 };
    });
    const H = MICRO_SIZE[vp].h, kf = kfs[vp].kf;
    for (let y = 0, k = n; y < H; y += SLICE, k++) {
      const y1 = Math.min(H, y + SLICE);
      for (let j = 0; j < sides.length; j++) {
        const si = k & 1 ? sides.length - 1 - j : j, { L } = sides[si], T = targets[si][vp], s = st[si];
        const t0 = performance.now();
        if (kind === 'render') L.render(T, s.eye, s.M, y, y1, kf); else L.renderPixels(T, s.eye, s.M, y, y1, kf);
        s.ms += performance.now() - t0;
      }
    }
    return st.map((s) => s.ms);
  };
  // Warm-up: JIT tiers on both sides and the CPU clock up (it idles at 0.7–0.8 GHz).
  for (const s of sides) settle(s, tour[0].seed, tour[0].x, tour[0].z);
  const w0 = performance.now();
  for (let n = 0; performance.now() - w0 < 3000; n++) for (const kind of KINDS) sample(tour[0], VIEWPORTS[n & 1], kind, n);
  const cases = [];
  // One block: 4 untimed samples, then SAMPLES timed ones; medians per side and the median
  // of the per-sample cand/base ratios.
  const block = (pose, vp, kind) => {
    for (let n = 0; n < 4; n++) sample(pose, vp, kind, n);
    const t = [];
    for (let n = 0; n < SAMPLES; n++) t.push(sample(pose, vp, kind, n));
    const b = { cand: median(t.map((x) => x[0])) };
    if (sides[1]) { b.base = median(t.map((x) => x[1])); b.ratio = median(t.map((x) => x[0] / x[1])); }
    return b;
  };
  const run = (pose) => {
    for (const s of sides) settle(s, pose.seed, pose.x, pose.z);
    for (const vp of pose.sizes) for (const kind of KINDS) {
      const blocks = [block(pose, vp, kind)];
      // Confirmation, symmetric in both directions: a first block off by more than
      // CONFIRM_DEV is measured again, and the case reports the median of the blocks.
      if (o.confirm !== false && sides[1] && Math.abs(blocks[0].ratio - 1) > CONFIRM_DEV) while (blocks.length < CONFIRM_BLOCKS) blocks.push(block(pose, vp, kind));
      const c = { group: 'tour', pose: pose.id, size: vp, w: MICRO_SIZE[vp].w, h: MICRO_SIZE[vp].h, path: kind, cand: r3(median(blocks.map((b) => b.cand))), blocks: blocks.length };
      if (sides[1]) {
        c.base = r3(median(blocks.map((b) => b.base)));
        c.ratio = r3(median(blocks.map((b) => b.ratio)));
        if (blocks.length > 1) c.blockRatios = blocks.map((b) => r3(b.ratio));
      }
      cases.push(c);
    }
  };
  for (const p of tour) run(p);

  // Report and gates.
  console.log(`micro: median ms of ${SAMPLES} frames, ${sides.length === 2 ? 'cand (--root) / base (--base), ratio = median of per-sample ratios' : 'cand only'}`);
  for (const vp of VIEWPORTS) {
    const ids = [...new Set(cases.filter((c) => c.size === vp).map((c) => c.pose))];
    if (!ids.length) continue;
    console.log(`  tour ${vp} ${MICRO_SIZE[vp].w}x${MICRO_SIZE[vp].h}: ${KINDS.join(' | ')}`);
    for (const id of ids) {
      const cells = KINDS.map((k) => { const c = cases.find((x) => x.size === vp && x.pose === id && x.path === k); return c.base === undefined ? `${c.cand}` : `${c.cand}/${c.base} ${c.ratio}${c.blocks > 1 ? ' (3 blocks)' : ''}`; });
      console.log(`    ${id.padEnd(24)} ${cells.join(' | ')}`);
    }
  }
  const agg = {};
  const out = { samples: SAMPLES, sizes: MICRO_SIZE, cases, aggregates: agg, renderJs: { cand: { dir: path.resolve(o.root), sha256: sides[0].sha256 } } };
  if (!sides[1]) return out;
  out.renderJs.base = { dir: path.resolve(o.base), sha256: sides[1].sha256 };
  const confirmed = cases.filter((c) => c.blocks > 1);
  out.confirmed = confirmed.length;
  console.log(`  confirmed (first block off by more than ${CONFIRM_DEV * 100}%, ${CONFIRM_BLOCKS} blocks): ${confirmed.length} cases` + confirmed.map((c) => `\n    ${c.group} ${c.pose} ${c.size} ${c.path}: blocks ${c.blockRatios.join(', ')} -> ${c.ratio}`).join(''));
  for (const k of KINDS) {
    const c = cases.filter(item => item.path === k);
    if (!c.length) continue;
    const dev = c.map((x) => Math.abs(x.ratio - 1));
    agg[`tour.${k}.ratio`] = { worst: r3(Math.max(...c.map((x) => x.ratio))), best: r3(Math.min(...c.map((x) => x.ratio))), median: r3(median(c.map((x) => x.ratio))), sum: r3(c.reduce((a, x) => a + x.cand, 0) / c.reduce((a, x) => a + x.base, 0)), maxAbsDev: r3(Math.max(...dev)), within3pct: dev.filter((d) => d <= 0.03).length, n: c.length };
  }
  const gates = [
    { gate: 'MICRO-FLAT fast (each tour pose)', value: agg['tour.render.ratio'].worst, limit: GATES.flatFast },
    { gate: 'MICRO-FLAT per-pixel (each tour pose)', value: agg['tour.renderPixels.ratio'].worst, limit: GATES.flatPixels },
  ];
  for (const g of gates) g.pass = g.value <= g.limit;
  console.log('  aggregates:');
  for (const [k, v] of Object.entries(agg)) console.log(`    ${k.padEnd(28)} ${JSON.stringify(v)}`);
  console.log('  gates (cand / base):');
  for (const g of gates) console.log(`    ${g.pass ? 'pass' : 'FAIL'}  ${g.gate.padEnd(48)} ${g.value.toFixed(3)} <= ${g.limit}`);
  out.gates = gates;
  out.ok = gates.every((g) => g.pass);
  return out;
}

/* ---------- Main ---------- */
function main() {
  const o = parseArgs(process.argv.slice(2));
  const t0 = performance.now();
  const result = { label: o.label, argv: process.argv.slice(2), tool: { file: 'tools/level0/golden.js', sha256: sha256(fs.readFileSync(__filename)) }, conditions: { before: conditions() } };
  console.log(`conditions: ${JSON.stringify(result.conditions.before)}`);
  const cand = loadRenderer(o.root);
  result.renderJs = { root: { dir: path.resolve(o.root), sha256: cand.sha256 } };
  if (o.base) result.renderJs.base = { dir: path.resolve(o.base), sha256: loadRenderer(o.base).sha256 };
  console.log(`render.js: root ${cand.sha256.slice(0, 16)}` + (o.base ? `, base ${result.renderJs.base.sha256.slice(0, 16)}` : ''));
  let ok = true;
  const runMicro = o.micro || Boolean(o.check && o.base);
  const golden = (o.check || runMicro) ? JSON.parse(fs.readFileSync(o.golden, 'utf8')) : null;
  // MICRO runs before GOLD: GOLD compiles and runs --root's render.js in ~52 fresh
  // instances, which would leave only that side warm in V8 and bias the A/B.
  if (runMicro) {
    if (o.check) console.log('order: MICRO first, then GOLD');
    const t = performance.now();
    result.micro = micro(o, golden);
    result.micro.ms = Math.round(performance.now() - t);
    if (result.micro.ok === false) ok = false;
  }
  if (o.check) {
    const t = performance.now();
    result.check = checkGolden(o, golden);
    result.check.ms = Math.round(performance.now() - t);
    ok = ok && result.check.ok;
  }
  result.conditions.after = conditions();
  result.ms = Math.round(performance.now() - t0);
  result.ok = ok;
  console.log(`conditions after: ${JSON.stringify(result.conditions.after)}`);
  console.log(`done in ${(result.ms / 1000).toFixed(1)} s, exit ${ok ? 0 : 1}`);
  if (o.label) {
    const f = path.join(TOOLS, '..', 'results', o.label + '.json');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(result, null, 1) + '\n');
    console.log(`wrote ${path.relative(process.cwd(), f)}`);
  }
  process.exit(ok ? 0 : 1);
}

main();
