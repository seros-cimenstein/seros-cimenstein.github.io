#!/usr/bin/env node
/* Audit the live orthogonal mesh over the same 144 plans as the prototype.
 * Reports actual wall orientation, renderer slot pressure, and reachability.
 */
'use strict';

const { requireQuantum } = require('../lib/engine.js');
const Q = requireQuantum();
const { checkReachability } = require('./reachability.js');

const SEEDS = [20261109, 1, 42];
const REGIONS = [[5, 4], [8, 5], [9, 8], [12, 4], [10, 9], [-3, 5], [-5, 4], [6, 7]];

let plans = 0, len = 0, axis = 0, maxFaces = 0, sealed = 0, traps = 0, pockets = 0;
for (const seed of SEEDS) {
  const sys = Q.create({ seed });
  for (const [cx, cz] of REGIONS) {
    const r = sys.prepare(cx, cz, 0);
    for (let k = 0; k < r.K; k++) {
      r.lastK = k;
      const p = sys.layout(r.id), count = new Uint16Array(256);
      plans++;
      pockets += p.pockets;
      for (const s of p.segs) {
        for (const c of s.cells) count[c]++;
        if (s.seam || s.cap) continue;
        len += s.len;
        if (Math.abs(s.ax - s.bx) < 1e-9 || Math.abs(s.az - s.bz) < 1e-9) axis += s.len;
      }
      maxFaces = Math.max(maxFaces, ...count);
      const reach = checkReachability(p);
      sealed += reach.noStart || reach.traps > 0;
      traps += reach.traps;
    }
  }
}

const share = axis / len;
console.log(`boxiness audit: ${plans} plans (3 seeds x 8 regions x 6 layouts), LIVE quantum.js`);
console.log(`axis-aligned wall length: ${(100 * share).toFixed(1)}% (target >=95%)`);
console.log(`max faces in one cell: ${maxFaces} (SEG_SLOTS 24)`);
console.log(`sealed plans / traps: ${sealed} / ${traps} (0.1 m flood); unreachable generator nodes: ${pockets}`);
const pass = plans === 144 && share >= 0.95 && maxFaces <= 24 && sealed === 0 && traps === 0 && pockets === 0;
console.log(pass ? 'PASS: orthogonality, face budget and reachability' : 'FAIL: orthogonality, face budget or reachability');
if (!pass) process.exitCode = 1;
