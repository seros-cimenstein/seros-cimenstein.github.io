#!/usr/bin/env node
/* Isolated reservations in solid, NOT district generation. The sheet's
   region marks are registration guides. Its flat camera sees span surfaces,
   not the thin ladder or rail parts. The sections show the actual openings. */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../../level0/world/03-spans.js');
const World = require('../../level0/world/04-world.js');
const Structures = require('../../level0/world/30-structures.js');
const Joins = require('../../level0/world/40-joins.js');
const Sheet = require('./world-sheet.js');

const structures = ['stairHall', 'lowPlaza', 'shaft'];
const kinds = [...structures, 'stair', 'ladder', 'drop', 'chute'];
const usage = `node tools/level0/world-structures-demo.js [--kind ${kinds.join('|')}] [--seed N] [--seeds N] [--out DIR]`;

function demo(kind, seed, dir) {
  const api = structures.includes(kind) ? Structures : Joins;
  const rise = kind === 'drop' || kind === 'chute' ? -3500 : 3500;
  const plan = api.plan(kind, seed, { x: 0, z: 0, salt: 0 }, { rise });
  const p = plan.params, turn = p.turn || 0;
  const w = turn % 2 ? plan.d : plan.w, d = turn % 2 ? plan.w : plan.d;
  const ox = 232 - Math.floor(plan.w / 2), oz = 232 - Math.floor(plan.d / 2);
  const firstBand = plan.y0 < 0 ? -1 : 0, lastBand = kind === 'shaft' ? 1 : 0;
  // A large isolated plaza may cross a lattice edge. Give both owners the
  // same reservation; S.cut masks each to exactly its share of the block.
  const blocks = new Map();
  const world = World.create(seed, { planDistrict(seed, region, index, band) {
    if (!blocks.has(band)) {
      const b = S.build({ x0: ox, z0: oz, x1: ox + plan.w, z1: oz + plan.d });
      api.build(b, ox, oz, 0, plan, band);
      blocks.set(band, b.pack());
    }
    return blocks.get(band);
  } });
  function point(x, z) {
    if (turn === 1) [x, z] = [d - z, x];
    if (turn === 2) [x, z] = [w - x, d - z];
    if (turn === 3) [x, z] = [z, w - x];
    return [(x + ox) / 4, (z + oz) / 4];
  }
  const mid = (a, b) => (a + b) / 2;
  const title = `ISOLATED ${kind} DEMO`, source = `${title} / SEED ${seed}`;
  const save = (name, image) => fs.writeFileSync(path.join(dir, `${kind}-${seed}-${name}.png`), image);
  const cut = (name, x, z, u, v) => save(name, Sheet.section(world, source, [...point(x, z), ...point(u, v)], firstBand, lastBand));
  function eye(name, x, z, yaw, y) {
    const [u, v] = point(x, z), feet = y / 1000;
    if (world.headroom(u, feet, v) < 1.7) throw new Error(`${source} / ${name}: no standing room`);
    save(name, Sheet.eye(world, source, [u, v, yaw - turn * 90, feet]));
  }
  // Show the entry band in plan for the shaft, not the lowest of three
  // superimposed stacks. Both sections still cut all three bands.
  save('plan', Sheet.plan(world, { seed: `${seed} / ${title}`, x: 58, z: 58,
    size: Math.ceil(Math.max(w, d) / 4) + 4, firstBand: kind === 'shaft' ? 0 : firstBand, lastBand: 0 }));
  const cx = Math.floor(w / 2);
  if (kind === 'stairHall') {
    const x = p.x + p.width / 2;
    cut('section-1', x, -2, x, d + 2);
    const z = mid(...p.windows[0]);
    cut('section-2', -2, z, w + 2, z);
    eye('eye-1', x, 5, 0, 0);
    eye('eye-2', x + (p.left ? 1 : -1) * p.width / 4, p.foot + p.run + 2, p.left ? 205 : 155, p.rise);
  } else if (kind === 'lowPlaza') {
    const x = mid(p.hole.x0, p.hole.x1), z = mid(p.hole.z0, p.hole.z1);
    cut('section-1', x, -2, x, d + 2);
    cut('section-2', p.under.x0 - 8, z, p.under.x1 + 8, z);
    const lane = mid(p.lane.x0, p.lane.x1);
    eye('eye-1', lane, 5, 4, 0);
    eye('eye-2', lane, d - 6, 110, 0);
  } else if (kind === 'shaft') {
    const r = p.voids[0], z = mid(r.z0, r.z1), x = p.wells[0] + Math.floor(p.width / 2);
    cut('section-1', -2, z, w + 2, z);
    cut('section-2', x, -2, x, d + 2);
    eye('eye-1', cx, 4, 0, 0);
    eye('eye-2', 4, z, 85, p.pitch * 8);
  } else {
    cut('section-1', cx, -2, cx, d + 2);
    const z = p.apron + (p.hole || p.tunnel || p.run) / 2;
    cut('section-2', -2, z, w + 2, z);
    eye('eye-1', cx, 1.5, 0, 0);
    eye('eye-2', cx, d - 1.5, 180, rise);
  }
  console.log(`ok  ${source}  ${plan.w / 4} x ${plan.d / 4} m   bands ${firstBand}..${lastBand}   5 PNGs`);
}

function main(args) {
  let only, seed = 1, count, dir = path.join(os.homedir(), '.cache/level0/phase1/structures');
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help') return console.log(usage);
    if (arg === '--seed') seed = Number(args[++i]);
    else if (arg === '--seeds') count = Number(args[++i]);
    else if (arg === '--kind') only = args[++i];
    else if (arg === '--out') dir = args[++i];
    else throw new Error(usage);
  }
  if (!dir || !Number.isSafeInteger(seed) || only !== undefined && !kinds.includes(only)
      || count !== undefined && (!Number.isInteger(count) || count < 1)) throw new Error(usage);
  fs.mkdirSync(dir, { recursive: true });
  for (const kind of only ? [only] : kinds) {
    const n = count ?? (kind === 'stairHall' || kind === 'lowPlaza' ? 5 : 3);
    for (let i = 0; i < n; i++) demo(kind, seed + i, dir);
  }
  console.log('Isolated demo sheets:', dir);
}

if (require.main === module) main(process.argv.slice(2));
