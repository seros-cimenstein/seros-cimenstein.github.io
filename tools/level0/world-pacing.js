#!/usr/bin/env node
/* Pacing is a walk on the published sequence graph, not the curiosity
   walker's sightline test. Measure the reserved first approaches separately
   on the actual spans. All walkers have the same 20-minute horizon. */
'use strict';
const assert = require('node:assert/strict');
const { parseArgs } = require('node:util');
const Gen = require('../../level0/world/20-generate.js');
const Body = require('../../level0/feel/body-world-spans.js');
const { rng } = require('../../level0/world/01-base.js');
const SPEED = 1.6, LIMIT = 1200, WALKERS = 32;
const distance = (a, b) => Math.hypot((a.x - b.x) / 4, (a.z - b.z) / 4, ((a.level || 0) - (b.level || 0)) * 3.5);
const median = values => {
  const sorted = values.slice().sort((a, b) => a - b), n = sorted.length;
  return n ? (sorted[n >> 1] + sorted[(n - 1) >> 1]) / 2 : NaN;
};

function approaches(world, home) {
  const sides = new Set(), body = Body.spans(world);
  return home.waysOut.map(({ destination, course, cost }) => {
    const face = `${destination.side}/${destination.y}`;
    assert(!sides.has(face), `two ways to ${face}`);
    sides.add(face);
    let length = 0, y = 0;
    for (let i = 1; i < course.length; i++) {
      const a = course[i - 1], b = course[i], steps = 4 * distance(a, b);
      assert(Number.isInteger(steps));
      length += steps / 4;
      for (let k = 1; k <= steps; k++) {
        const x = (a.x + (b.x - a.x) * k / steps) / 4, z = (a.z + (b.z - a.z) * k / steps) / 4;
        const s = world.support(x, y, z, 0.35);
        assert(s && y - s.floor <= 0.35 && s.ceiling - s.floor >= 1.2 - 1e-6,
          `blocked route to ${face}, section ${i} at ${x},${z},${y}`);
        y = s.floor;
        const [u, v, blocked] = body.pushOut(x, z, 0.3, y, 1.2, 0.35);
        assert(!blocked && Math.hypot(x - u, z - v) < 1e-6,
          `body collision on route to ${face}, section ${i} at ${x},${z},${y}`);
      }
    }
    assert(Math.abs(y - destination.y / 1000) < 0.001, `wrong level at ${face}`);
    assert.equal(length, cost / 4);
    assert(length >= 150 && length <= 300, `${length} m approach to ${face}`);
    return length;
  });
}

function sample(seed) {
  const world = Gen.create(seed, { maxDistricts: 24, maxTiles: 192 });
  const cache = new Map(), first = [], gaps = [];
  let second = 0;
  // A district can be two hundred metres long. Attach each doorway
  // to the closest at-grade sequence node, never a remote default hub.
  function nearest(district, gate) {
    let best, cost = Infinity;
    for (const node of district.graph.nodes) {
      if (node.level !== 0 || !['junction', 'approach', 'farRoom'].includes(node.role)) continue;
      const d = distance(gate, node);
      if (d < cost) { best = node; cost = d; }
    }
    return best;
  }
  function region(rx, rz) {
    const key = `${rx},${rz}`;
    if (!cache.has(key)) {
      const r = Gen.describe(world, rx, rz);
      const greats = r.districts.flatMap(d => d.structures).filter(s => s.kind !== 'shaft');
      assert.equal(greats.length, 1);
      assert.equal(greats[0].kind, r.site.kind);
      assert(r.axes.length === 1 || r.axes.length === 2);
      for (const { a, b } of r.axes) assert(distance(a, b) >= 150 && distance(a, b) <= 400);
      for (const [x, z] of [[rx - 1, rz], [rx + 1, rz], [rx, rz - 1], [rx, rz + 1]]) {
        assert.notEqual(world.region(x, z).site.kind, r.site.kind);
      }
      for (const district of r.districts) {
        const { graph, gates } = district;
        for (const n of graph.nodes) n.next = [];
        for (const { from, to } of graph.links) graph.nodes[from].next.push(graph.nodes[to]);
        for (const gate of gates) nearest(district, gate).next.push(gate);
      }
      cache.set(key, r);
    }
    return cache.get(key);
  }
  const origin = region(0, 0), { home, site } = origin, lengths = approaches(world, home);
  for (let id = 0; id < WALKERS; id++) {
    const draw = rng(seed, 'pacing.walk', id, 0);
    const pick = a => a[draw(0, a.length - 1)];
    const exit = pick(home.waysOut);
    const seen = new Set(), sites = new Set();
    let last, count = 0, time = 0;
    let district = origin.districts[exit.district], here = exit;
    function move(to) { time += distance(here, to) / SPEED; here = to; }
    // The first fork: stay on the through avenue or leave it for the
    // local sequence. The former has a surveyed polyline and can reach
    // an upper entrance. Use that distance, not a chord to the site.
    if (draw(0, 1)) {
      district = origin.districts[site.district];
      const approach = district.graph.nodes.find(n => n.site === site.kind);
      const level = Math.sign(exit.destination.y);
      time = exit.cost / 4 / SPEED;
      here = { ...exit.destination, level, site: site.kind, arrival: approach,
        next: level ? [district.graph.nodes[0]] : approach.next };
    } else move(nearest(district, exit));
    while (time <= LIMIT) {
      // Different entrances to a great hall are not different visits.
      const arrival = here.arrival || here;
      seen.add(arrival);
      if (here.site && !sites.has(arrival)) {
        sites.add(arrival);
        if (last !== undefined) gaps.push(time - last);
        last = time;
        if (here.site !== 'shaft' && here.site !== district.lesser?.kind) {
          if (++count === 1) first.push(time);
          else if (count === 2) second++;
        }
      }
      // Count actual gate crossings. Prefer fresh legs to immediate repeats.
      const choices = here.next;
      const fresh = choices.filter(n => !seen.has(n));
      const next = pick(fresh.length ? fresh : choices);
      if (next.next) move(next);
      else {
        seen.add(next); move(next);
        if (time > LIMIT) break;
        district = region(next.rx, next.rz).districts[next.district];
        const back = district.gates.find(g => g.x === next.x && g.z === next.z);
        seen.add(back);
        move(nearest(district, back));
      }
    }
  }
  return { lengths, first, gaps, second };
}

function report(rows) {
  const walkers = rows.length * WALKERS, gaps = rows.flatMap(r => r.gaps), first = rows.flatMap(r => r.first);
  const second = rows.reduce((sum, r) => sum + r.second, 0), lengths = rows.flatMap(r => r.lengths);
  const gap = median(gaps);
  console.log(`${lengths.length} approaches ${Math.min(...lengths)}..${Math.max(...lengths)} m; ` +
    `first great ${first.length}/${walkers}, median ${median(first).toFixed(1)} s among arrivals; ` +
    `second by 20 min ${second}/${walkers} (${(100 * second / walkers).toFixed(1)}%); ` +
    `${gaps.length} intervals, median ${gap.toFixed(1)} s`);
  return gap >= 120 && gap <= 240;
}

function main() {
  const { values } = parseArgs({ options: { seed: { type: 'string', default: '42' }, seeds: { type: 'string', default: '10' } } });
  const first = Number(values.seed), n = Number(values.seeds), rows = [];
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(n) || n < 1) throw Error('expected integer seed and positive count');
  console.log('world-pacing: sequence graphs, 32 random walks per seed, 20 min at 1.6 m/s; first visits only, including shafts in intervals.');
  for (let seed = first; seed < first + n; seed++) {
    try {
      const row = sample(seed);
      rows.push(row); process.stdout.write(`seed ${seed}: `); report([row]);
    } catch (e) { console.error(`FAIL seed ${seed}: ${e.stack}`); }
  }
  const ok = rows.length === n && report(rows);
  console.log(`world-pacing ${ok ? 'ok' : 'FAIL'}: median target 120..240 s`);
  if (!ok) process.exitCode = 1;
}
if (require.main === module) main();
