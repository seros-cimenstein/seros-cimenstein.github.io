// Queries: reads the cell store for collision, rays, rooms and site metadata.
import { createPhysics } from '../body/physics.js';
import { ckey } from './01-cell-store.js';
import { soundRoom } from './08-sound.js';

export function createQueries({ gen, cell, ensure }) {
  // ---- queries -----------------------------------------------------------------------------
  const qcells = [];
  function cellsAround(x, z, pad) {
    qcells.length = 0;
    const i0 = gen.ix(x - pad), i1 = gen.ix(x + pad), j0 = gen.iz(z - pad), j1 = gen.iz(z + pad);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const C = cell(i, j); if (C) qcells.push(C); }
    return qcells;
  }
  // Floor, collision and headroom (lab/physics.js); every query takes the feet height y.
  const { floorAt, move, headroomAt } = createPhysics(cellsAround);
  // Lays out the cells a body at (x, z) stands on, so a teleport lands on their floors (a deck,
  // a split level) rather than on the empty ground of cells streaming has not reached yet.
  function prepare(x, z) {
    const pad = 1;
    for (let i = gen.ix(x - pad); i <= gen.ix(x + pad); i++) for (let j = gen.iz(z - pad); j <= gen.iz(z + pad); j++) ensure(i, j);
  }
  function rayDistance(o, d, max) {
    let best = max;
    const pi = gen.ix(o.x), pj = gen.iz(o.z);
    for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
      const C = cell(pi + a, pj + c);
      if (!C) continue;
      for (const b of C.rays) {
        if (b.tog && !b.tog.on) continue;
        if (o.x >= b.x0 && o.x <= b.x1 && o.y >= b.y0 && o.y <= b.y1 && o.z >= b.z0 && o.z <= b.z1) continue;
        let t0 = 0, t1 = best, ok = true;
        for (let ax = 0; ax < 3; ax++) {
          const oo = ax === 0 ? o.x : ax === 1 ? o.y : o.z, dd = ax === 0 ? d.x : ax === 1 ? d.y : d.z;
          const lo = ax === 0 ? b.x0 : ax === 1 ? b.y0 : b.z0, hi = ax === 0 ? b.x1 : ax === 1 ? b.y1 : b.z1;
          if (Math.abs(dd) < 1e-9) { if (oo < lo || oo > hi) { ok = false; break; } continue; }
          let ta = (lo - oo) / dd, tb = (hi - oo) / dd;
          if (ta > tb) { const s = ta; ta = tb; tb = s; }
          if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
          if (t0 > t1) { ok = false; break; }
        }
        if (ok && t0 < best) best = t0;
      }
    }
    return best;
  }

  function roomAt(x, z) {
    const C = cell(gen.ix(x), gen.iz(z));
    if (!C) return null;
    for (const rm of C.rooms) if (x >= rm.x0 && x <= rm.x1 && z >= rm.z0 && z <= rm.z1) return rm;
    return null;
  }

  // Where (x, z) sits in the site plan: zone, building (cluster id), the cell's role in it
  // (core | spine | wing), depth, quiet, and the room's floor level y0.
  function siteInfo(i, j, rm) {
    const S = gen.siteOf(i, j);
    return { zone: S.zone, cluster: S.cluster.id, role: S.role, depth: S.depth, quiet: S.quiet, y0: rm ? rm.y0 || 0 : 0 };
  }
  function regionOf(x, z) {
    const rm = roomAt(x, z), i = gen.ix(x), j = gen.iz(z);
    return {
      room: soundRoom(rm), cell: ckey(i, j), ...siteInfo(i, j, rm),
      type: rm ? rm.cellType : 'none', id: rm ? rm.id : null, kind: rm ? rm.kind : null, roomRole: rm ? rm.role || null : null,
      prog: rm ? rm.prog || null : null, odd: rm ? rm.odd || null : null, light: rm ? rm.lightStyle + '/' + rm.cond : null,
      rect: rm ? [rm.x0, rm.z0, rm.x1, rm.z1, rm.H] : null,
    };
  }

  return { floorAt, move, headroomAt, prepare, rayDistance, roomAt, siteInfo, regionOf };
}
