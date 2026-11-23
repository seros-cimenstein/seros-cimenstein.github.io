#!/usr/bin/env node
/* node tools/level0/map-check.js [--quick] [--json FILE]
 * M1-M5: room size, strip walls, wing grammar, spine runs, varied floors.
 * M6-M8: circuit variety, dead rooms, baked contrast. M9-M10: pockets and sightlines.
 * M11-M12: finger runs and branches into the spine.
 * M11 counts maximal same-cluster chains along the finger axis, including
 * spine and core chunks, with at least one wing and two chunks per run.
 * Every link must be open across the whole finger band on both sides.
 * Pool layout samples across seeds, except the per-seed runs (M4/M11) and the
 * eight focused chunks for M8/M10, which both come from the first seed.
 * M10 excludes rooms touching the finger band in wings.
 */
'use strict';

const fs = require('node:fs');
const { requireArch } = require('../lib/engine.js');
const Arch = requireArch();
const { SEED, CS, DIRS, scene, settle, deep, idOf, largestRoom, roomState, spineRuns } = require('./map-sheet.js');
const SEEDS = [SEED, 42, 1];
const wing = (ch) => ch?.plan.macro?.role === 'wing';
const share = (n, d) => d ? n / d : 0;
const roomLargeEnough = (room) => room.cells >= 9;

function percentile(sorted, q) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}
const median = (values) => percentile(values.sort((a, b) => a - b), 0.5);

// Split at the strip boundaries so a wall crossing a corner counts only once,
// and walls on x/z=14 count while walls on x/z=2 do not.
function stripLength(seg) {
  const { ax, az, bx, bz } = seg, dx = bx - ax, dz = bz - az, cuts = [0, 1];
  for (const edge of [2, CS - 2]) {
    if (dx) { const t = (edge - ax) / dx; if (t > 0 && t < 1) cuts.push(t); }
    if (dz) { const t = (edge - az) / dz; if (t > 0 && t < 1) cuts.push(t); }
  }
  cuts.sort((a, b) => a - b);
  let frac = 0;
  for (let i = 1; i < cuts.length; i++) {
    const t = (cuts[i - 1] + cuts[i]) / 2, x = ax + t * dx, z = az + t * dz;
    if (x < 2 || x >= CS - 2 || z < 2 || z >= CS - 2) frac += cuts[i] - cuts[i - 1];
  }
  return frac * Math.hypot(dx, dz);
}

function fingerOpen(mask, { lane, width }) {
  for (let i = lane; i < lane + width; i++) if (mask[i] !== 1) return false;
  return true;
}

function fingerRuns(seed, chunks, byId) {
  let count = 0, longest = 0;
  for (const ch of chunks) {
    if (!ch.plan.macro) continue;
    const cluster = Arch.clusterOf(ch.cx, ch.cz, seed);
    const { alongX } = ch.plan.macro.spine;
    const finger = Arch.fingerOf(cluster, seed);
    // Along an x-spine the finger runs north/south, and vice versa.
    const dx = +!alongX, dz = +alongX;
    const back = alongX ? 'N' : 'W', forward = alongX ? 'S' : 'E';
    function neighbor(at, step, side, facing) {
      if (!fingerOpen(at.plan.seam[side], finger)) return null;
      const next = byId.get(idOf(at.cx + step * dx, at.cz + step * dz));
      return next && fingerOpen(next.plan.seam[facing], finger) &&
        Arch.clusterOf(next.cx, next.cz, seed).id === cluster.id ? next : null;
    }
    if (neighbor(ch, -1, back, forward)) continue;
    let length = 1;
    let hasWing = wing(ch);
    for (let next = ch; (next = neighbor(next, 1, forward, back));) {
      length++;
      hasWing ||= wing(next);
    }
    if (length < 2 || !hasWing) continue;
    count++;
    longest = Math.max(longest, length);
  }
  return { count, longest };
}

function fingerBranches(seed, chunks) {
  let branches = 0, joined = 0;
  for (const { cx, cz, plan } of chunks) {
    if (plan.macro?.role !== 'spine') continue;
    const { alongX, lane, width } = plan.macro.spine;
    const finger = Arch.fingerOf(Arch.clusterOf(cx, cz, seed), seed);
    const cell = (u, v) => alongX ? v * CS + u : u * CS + v;
    const corridor = cell(CS / 2, Math.floor(lane + width / 2));
    const room = plan.rooms.find((r) => r.ids.includes(corridor));
    for (const [side, row] of alongX ? [['N', 1], ['S', CS - 2]] : [['W', 1], ['E', CS - 2]]) {
      if (!fingerOpen(plan.seam[side], finger)) continue;
      branches++;
      // The seam row is marked as door cells and omitted from plan.rooms.
      const portal = cell(Math.floor(finger.lane + finger.width / 2), row);
      if (room?.ids.includes(portal)) joined++;
    }
  }
  return { branches, joined };
}

function sample(seed, chunks) {
  const byId = new Map(chunks.map((ch) => [ch.id, ch]));
  const rooms = [];
  let strips = 0, wingPairs = 0, sameGrammar = 0, floors = 0, nonDark = 0, varied = 0, circuitRooms = 0, dead = 0, pockets = 0;
  for (const { cx, cz, depth, plan } of chunks) {
    rooms.push((largestRoom(plan)?.cells ?? 0) / (CS * CS));
    let strip = 0;
    for (const seg of plan.planSegs) if (!seg.seam) strip += stripLength(seg);
    if (strip >= 3 - 1e-9) strips++;
    if (plan.macro?.role === 'wing') {
      const cluster = Arch.clusterOf(cx, cz, seed).id;
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        const next = byId.get(idOf(cx + dx, cz + dz));
        if (wing(next) && Arch.clusterOf(next.cx, next.cz, seed).id === cluster) {
          wingPairs++;
          if (plan.skeleton === next.plan.skeleton) sameGrammar++;
        }
      }
    }
    if (plan.fl.some((y) => y !== 0)) floors++;
    if (plan.area !== 'dark') {
      nonDark++;
      const states = plan.rooms.filter(roomLargeEnough).map((room) => roomState(plan, room));
      if (new Set(states).size >= 2) varied++;
      if (depth >= 4) {
        circuitRooms += states.length;
        dead += states.filter((state) => state === 'dead').length;
      }
    }
    pockets += plan.pockets;
  }
  const runs = spineRuns(chunks, seed);
  const longest = runs.reduce((n, run) => Math.max(n, run.length), 0);
  return { seed, chunks: chunks.length, rooms, strips, wingPairs, sameGrammar, runs: runs.length,
    longest, floors, nonDark, varied, circuitRooms, dead, pockets, fingerRuns: fingerRuns(seed, chunks, byId),
    ...fingerBranches(seed, chunks) };
}

function focused(s, chunks, seed) {
  const { L, sys } = s;
  const hasMacro = chunks.some((ch) => ch.plan.macro);
  // Use wings first so the same eight bakes also cover M10.
  const samples = chunks.filter(wing).concat(chunks.filter((ch) => !wing(ch))).slice(0, 8);
  const contrast = [], sightlines = [];
  for (const ch of samples) {
    const { cx, cz, x, z } = ch;
    settle(L, x + 8, z + 8);
    const { segN, dark } = L.chunkInfo(cx, cz), light = [];
    for (let i = 0; i < CS * CS; i++) if (segN[i] === 0 && !dark[i]) {
      light.push(L.lightAt(x + i % CS + 0.5, z + (i / CS | 0) + 0.5));
    }
    light.sort((a, b) => a - b);
    const p90 = percentile(light, 0.9);
    if (p90 !== null) contrast.push(p90 > 0 ? percentile(light, 0.1) / p90 : 1);
    if (hasMacro && !wing(ch)) continue;
    // Use the plan in the live render window; a raster snapshot may since have thawed.
    const plan = sys.layout(ch.id);
    const finger = wing(ch) ? Arch.fingerOf(Arch.clusterOf(cx, cz, seed), seed) : null;
    for (const room of plan.rooms) {
      if (!roomLargeEnough(room)) continue;
      if (finger && room.ids.some((i) => {
        const u = plan.macro.spine.alongX ? i % CS : (i / CS | 0);
        return u >= finger.lane && u < finger.lane + finger.width;
      })) continue;
      let longest = 0;
      // Offset from integer cell lines, where traceVolume can skip walls on axis rays.
      const rx = x + room.x + 0.013, rz = z + room.z + 0.017;
      for (const [dx, dz] of DIRS) {
        const { t } = L.probeRay(rx, 1.6, rz, dx, 0, dz);
        longest = Math.max(longest, t);
      }
      sightlines.push(longest);
    }
  }
  return { chunks: samples.map((ch) => ch.id), contrast, sightlines };
}

function main(args) {
  let seeds = SEEDS, json;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--help') { console.log('Usage: node tools/level0/map-check.js [--quick] [--json FILE]'); return; }
    if (flag === '--quick') seeds = [SEED];
    else if (flag === '--json') {
      json = args[++i];
      if (!json || json.startsWith('--')) throw new Error('--json requires a file');
    } else throw new Error('unknown option ' + flag);
  }
  let focus;
  const samples = seeds.map((seed, i) => {
    const s = scene(seed), chunks = s.chunks.filter(deep);
    if (i === 0) focus = focused(s, chunks, seed);
    return sample(seed, chunks);
  });
  const sum = (key) => samples.reduce((total, s) => total + s[key], 0);
  const display = (n) => n === null ? 'n/a' : Number.isInteger(n) ? String(n) : n.toFixed(4);
  const metrics = [];
  function check(id, name, value, test, threshold, formatted = display(value)) {
    const ok = value !== null && test(value);
    metrics.push({ id, name, value, threshold, ok });
    console.log(`${ok ? 'ok' : 'FAIL'} ${id} ${name} (${formatted} vs ${threshold})`);
  }
  check('M1', 'median largest room fraction', median(samples.flatMap((s) => s.rooms)), (v) => v <= 0.40, '<= 0.40');
  check('M2', 'chunks with 3 m of strip walls', share(sum('strips'), sum('chunks')), (v) => v >= 0.60, '>= 0.60');
  check('M3', 'same-cluster wing grammar agreement', share(sum('sameGrammar'), sum('wingPairs')), (v) => v >= 0.55, '>= 0.55');
  const longest = Math.max(...samples.map((s) => s.longest));
  const runCounts = Object.fromEntries(samples.map((s) => [s.seed, s.runs]));
  check('M4', 'spine runs', { perSeed: runCounts, longest },
    (v) => Object.values(v.perSeed).every((n) => n >= 3) && v.longest >= 3, '>= 3 per seed; longest >= 3',
    `${samples.map((s) => `${s.seed}: ${s.runs}`).join(', ')}; longest ${longest}`);
  check('M5', 'chunks with nonzero floor', share(sum('floors'), sum('chunks')), (v) => v >= 0.25, '>= 0.25');
  check('M6', 'non-dark chunks with varied circuits', share(sum('varied'), sum('nonDark')), (v) => v >= 0.40, '>= 0.40');
  check('M7', 'dead rooms', share(sum('dead'), sum('circuitRooms')), (v) => v >= 0.08 && v <= 0.35, '[0.08, 0.35]');
  check('M8', 'median baked p10/p90', median(focus.contrast.slice()), (v) => v <= 0.30, '<= 0.30');
  check('M9', 'pockets', sum('pockets'), (v) => v === 0, '= 0');
  check('M10', 'median longest wing sightline (m)', median(focus.sightlines.slice()), (v) => v < 16, '< 16');
  const fingerRunStats = Object.fromEntries(samples.map((s) => [s.seed, s.fingerRuns]));
  check('M11', 'finger runs', fingerRunStats,
    (v) => Object.values(v).every(({ count, longest }) => count >= 3 && longest >= 3),
    '>= 3 runs and longest >= 3 chunks per seed',
    samples.map(({ seed, fingerRuns: { count, longest } }) => `${seed}: ${count} runs, longest ${longest}`).join('; '));
  const joined = sum('joined'), branches = sum('branches');
  const branchShare = share(joined, branches);
  check('M12', 'finger sides sharing the spine room', branchShare, (v) => v >= 0.90, '>= 0.90',
    `${display(branchShare)}; ${joined}/${branches} sides`);
  const passed = metrics.filter((m) => m.ok).length;
  if (json) fs.writeFileSync(json, JSON.stringify({ seeds, metrics, samples, focused: focus }, null, 2) + '\n');
  console.log(passed === metrics.length ? `MAP ok: ${passed}/${metrics.length}` : 'MAP FAIL');
  if (passed !== metrics.length) process.exitCode = 1;
}

main(process.argv.slice(2));
