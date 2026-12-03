// Streaming: schedules layouts and bake jobs around the walker, and owns the timing counters.

const LIVE_IN = 28, LIVE_OUT = 44, SYNC_DIST = 4;
const FORGET = 4;               // Chebyshev cells beyond which a layout is forgotten

export function createStreaming({ gen, cells, epochs, cell, layout, ensure, now, unload, startBake, finish }) {
  function forget(C) {
    if (C.state !== 'layout') unload(C);
    cells.delete(C.key);
    epochs.set(C.key, C.epoch + 1);
  }

  // ---- streaming ---------------------------------------------------------------------------
  function rectDist(r, x, z) {
    const dx = Math.max(r.x0 - x, 0, x - r.x1), dz = Math.max(r.z0 - z, 0, z - r.z1);
    return Math.hypot(dx, dz);
  }
  let bakeMsTotal = 0;
  const streamStats = { layouts: 0, bakes: 0, forgotten: 0, syncs: 0, maxStep: 0 };
  function stream(x, z, budget) {
    const t0 = now();
    const pi = gen.ix(x), pj = gen.iz(z);
    // Forget far layouts.
    for (const C of [...cells.values()]) {
      if (Math.max(Math.abs(C.i - pi), Math.abs(C.j - pj)) > FORGET) { forget(C); streamStats.forgotten++; continue; }
      if (C.state !== 'layout' && rectDist(C.rect, x, z) > LIVE_OUT) unload(C);
    }
    // Wanted cells, nearest first.
    const want = [];
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const r = gen.cellRect(pi + a, pj + b), d = rectDist(r, x, z);
      if (d < LIVE_IN) want.push([d, pi + a, pj + b]);
    }
    want.sort((p, q) => p[0] - q[0]);
    for (const [d, i, j] of want) {
      // Layouts are a few ms each: lay out at most what fits in the budget, except the cell underfoot.
      const C = cell(i, j) || (d < SYNC_DIST || budget === Infinity || now() - t0 < budget ? layout(i, j) : null);
      if (!C || C.state === 'live') continue;
      if (d < SYNC_DIST && budget !== Infinity) { const s = now(); finish(C); streamStats.syncs++; bakeMsTotal += now() - s; continue; }
      if (budget === Infinity) { finish(C); continue; }
      if (now() - t0 > budget) continue;
      startBake(C);
    }
    // Advance jobs nearest first under the budget.
    for (const [, i, j] of want) {
      const C = cell(i, j);
      if (!C || !C.job) continue;
      const s = now();
      while (C.job && now() - t0 < budget) { const q = now(); C.job.next(); streamStats.maxStep = Math.max(streamStats.maxStep, now() - q); }
      bakeMsTotal += now() - s;
      if (C.state === 'live') streamStats.bakes++;
      if (now() - t0 >= budget) break;
    }
  }

  function prime(spawn) {
    const t0 = now();
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) ensure(a, b);
    for (const C of [...cells.values()]) if (rectDist(C.rect, spawn.x, spawn.z) < 10) finish(C);
    bakeMsTotal += now() - t0;
  }

  return { stream, prime, streamStats, get bakeMsTotal() { return bakeMsTotal; } };
}
