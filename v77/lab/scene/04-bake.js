// Cell bake: tessellates boxes, computes lighting and installs meshes using the world materials.
import { TILE, TILE_P, MAX_LAMPS } from './layout.js';
import { CH } from './02-materials.js';
import { fbm, clamp, smooth } from './03-light-math.js';

const FACE = {   // fixed axis, side (0 min / 1 max), u axis, v axis, normal
  px: [0, 1, 2, 1, [1, 0, 0]], nx: [0, 0, 2, 1, [-1, 0, 0]],
  py: [1, 1, 0, 2, [0, 1, 0]], ny: [1, 0, 0, 2, [0, -1, 0]],
  pz: [2, 1, 0, 1, [0, 0, 1]], nz: [2, 0, 0, 1, [0, 0, -1]],
};
const FACES = Object.keys(FACE);
const AXV = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function cuts(lo, hi, step, aligned) {
  const out = [lo];
  if (aligned) {
    for (let k = Math.ceil((lo + 0.05) / step); k * step < hi - 0.05; k++) out.push(k * step);
  } else {
    const n = Math.max(1, Math.ceil((hi - lo) / step - 1e-6));
    for (let i = 1; i < n; i++) out.push(lo + (hi - lo) * i / n);
  }
  out.push(hi);
  return out;
}

function blocked(ax, ay, az, bx, by, bz, list) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const mnx = Math.min(ax, bx), mxx = Math.max(ax, bx), mny = Math.min(ay, by), mxy = Math.max(ay, by), mnz = Math.min(az, bz), mxz = Math.max(az, bz);
  for (let k = 0; k < list.length; k++) {
    const b = list[k];
    if (b.x1 < mnx || b.x0 > mxx || b.y1 < mny || b.y0 > mxy || b.z1 < mnz || b.z0 > mxz) continue;
    let t0 = 0, t1 = 1, ta, tb, sw;
    if (Math.abs(dx) < 1e-9) { if (ax < b.x0 || ax > b.x1) continue; } else {
      ta = (b.x0 - ax) / dx; tb = (b.x1 - ax) / dx; if (ta > tb) { sw = ta; ta = tb; tb = sw; }
      if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) continue;
    }
    if (Math.abs(dy) < 1e-9) { if (ay < b.y0 || ay > b.y1) continue; } else {
      ta = (b.y0 - ay) / dy; tb = (b.y1 - ay) / dy; if (ta > tb) { sw = ta; ta = tb; tb = sw; }
      if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) continue;
    }
    if (Math.abs(dz) < 1e-9) { if (az < b.z0 || az > b.z1) continue; } else {
      ta = (b.z0 - az) / dz; tb = (b.z1 - az) / dz; if (ta > tb) { sw = ta; ta = tb; tb = sw; }
      if (ta > t0) t0 = ta; if (tb < t1) t1 = tb; if (t0 > t1) continue;
    }
    if (t1 > 0.002 && t0 < 0.998) return true;
  }
  return false;
}

export function createBake({ THREE, scene, NSEED, cell, layout, roomAt, surfaces, matKey, bindSurface, panelMaterial }) {
  // ---- bake --------------------------------------------------------------------------------
  function* bakeJob(C) {
    const near = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      let N = cell(C.i + a, C.j + b);
      if (!N) { N = layout(C.i + a, C.j + b); yield; }
      near.push(N);
    }
    yield;
    const R0 = C.rect;
    // Each room's floor level (split levels sit below or above 0): wall grime rises from it.
    const floorY = new Map(C.rooms.map((rm) => [rm.id, rm.y0 || 0]));
    // Mesh buckets.
    const buckets = new Map();
    let n = 0;
    for (const b of C.boxes) {
      if (!b.render) continue;
      const tile = b.periodic ? TILE_P : TILE;
      const key = b.room + '|' + matKey(b.mat) + '|' + Math.floor((b.x0 + b.x1) / 2 / tile) + ',' + Math.floor((b.z0 + b.z1) / 2 / tile) + (b.tog ? '|' + b.tog.key : '');
      let bk = buckets.get(key);
      if (!bk) { bk = { mat: b.mat, tog: b.tog, room: b.room, pos: [], nrm: [], uv: [], col: [], idx: [], own: [], lead: [], lp: [] }; buckets.set(key, bk); }
      meshBox(b, bk);
      if (++n % 120 === 0) yield;
    }
    // AO broadphase over the neighbourhood.
    const grid = new Map(), GC = 2;
    for (const N of near) for (const b of N.occl) {
      if (!b.ao || b.x1 < R0.x0 - 1 || b.x0 > R0.x1 + 1 || b.z1 < R0.z0 - 1 || b.z0 > R0.z1 + 1) continue;
      for (let i = Math.floor(b.x0 / GC); i <= Math.floor(b.x1 / GC); i++) for (let j = Math.floor(b.z0 / GC); j <= Math.floor(b.z1 / GC); j++) {
        const k = i * 8192 + j;
        let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(b);
      }
    }
    yield;
    // A lamp reaches a room if it hangs in it or one opening away; rays only test those two rooms.
    const rooms = new Map(), occBy = new Map();
    for (const N of near) {
      for (const rm of N.rooms) rooms.set(rm.id, rm);
      for (const b of N.occl) { let a = occBy.get(b.room); if (!a) occBy.set(b.room, a = []); a.push(b); }
    }
    const reach = new Map();
    function reachOf(id) {
      let set = reach.get(id);
      if (set) return set;
      set = new Set([id]);
      const rm = rooms.get(id);
      if (rm) for (const s of ['N', 'S', 'W', 'E']) for (const op of rm.open[s]) {
        const m = (op.a + op.b) / 2;
        const [x, z] = s === 'N' ? [m, rm.z0 - 0.3] : s === 'S' ? [m, rm.z1 + 0.3] : s === 'W' ? [rm.x0 - 0.3, m] : [rm.x1 + 0.3, m];
        const o = roomAt(x, z);
        if (o) set.add(o.id);
      }
      reach.set(id, set);
      return set;
    }
    const occCache = new Map();
    const occOf = (L, b) => {
      const k = L.cell.key + ':' + L.li + '>' + b;
      let o = occCache.get(k);
      if (!o) {
        o = [];
        for (const id of L.room === b ? [b] : [L.room, b]) for (const q of occBy.get(id) || []) {
          if (Math.hypot(clamp(L.x, q.x0, q.x1) - L.x, clamp(L.y, q.y0, q.y1) - L.y, clamp(L.z, q.z0, q.z1) - L.z) < L.R) o.push(q);
        }
        occCache.set(k, o);
      }
      return o;
    };
    let aoStamp = 0, work = 0;
    const out = [];
    for (const bk of buckets.values()) {
      const nv = bk.pos.length / 3, pos = bk.pos, nrm = bk.nrm, lp = bk.lp, lead = bk.lead;
      let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity;
      for (let v = 0; v < nv; v++) { bx0 = Math.min(bx0, pos[v * 3]); bx1 = Math.max(bx1, pos[v * 3]); bz0 = Math.min(bz0, pos[v * 3 + 2]); bz1 = Math.max(bz1, pos[v * 3 + 2]); }
      const cand = [];
      if (rooms.has(bk.room)) {
        for (const id of reachOf(bk.room)) {
          const rm = rooms.get(id);
          if (rm) for (const L of rm.lamps) if (Math.hypot(clamp(L.x, bx0, bx1) - L.x, clamp(L.z, bz0, bz1) - L.z) < L.R) cand.push(L);
        }
      }
      const occs = cand.map((L) => occOf(L, bk.room));
      yield;
      const nc = cand.length, val = new Float32Array(nv * nc), ad = new Float32Array(nv * 2);
      for (let v = 0; v < nv; v++) {
        const px = lp[v * 3], py = lp[v * 3 + 1], pz = lp[v * 3 + 2];
        const ld = lead[v];
        if (ld !== v) { for (let c = 0; c < nc; c++) val[v * nc + c] = val[ld * nc + c]; ad[v * 2] = ad[ld * 2]; ad[v * 2 + 1] = ad[ld * 2 + 1]; continue; }
        const nx = nrm[v * 3], ny = nrm[v * 3 + 1], nz = nrm[v * 3 + 2];
        const own = bk.own[v];
        const ox = px + nx * 0.03, oy = py + ny * 0.03, oz = pz + nz * 0.03;
        if (ld === v) for (let c = 0; c < nc; c++) {
          const L = cand[c];
          const lx = L.x - px, ly = L.y - py, lz = L.z - pz, d2 = lx * lx + ly * ly + lz * lz;
          if (d2 >= L.R2) continue;
          const q = d2 / L.R2, win = (1 - q * q) * (1 - q * q);
          const d = Math.sqrt(d2) || 1e-3;
          let e = 0;
          const cr = (nx * lx + ny * ly + nz * lz) / d;
          // Direct visibility doubles as bounce visibility; only down-facing faces (ceilings, undersides) cast their own bounce ray.
          let vis = -1;
          if (cr > 0 && ly > 0.01) { vis = blocked(ox, oy, oz, L.x, L.y - 0.02, L.z, occs[c]) ? 0 : 1; if (vis) e += L.I * cr * (0.15 + 0.85 * ly / d) / (d2 + 0.3); }
          const bxv = L.x - px, byv = L.by - py, bzv = L.z - pz, bd2 = bxv * bxv + byv * byv + bzv * bzv;
          const bd = Math.sqrt(bd2) || 1e-3;
          const f = 0.5 + 0.5 * (nx * bxv + ny * byv + nz * bzv) / bd;
          if (f > 0.02) {
            if (vis < 0) vis = ny < -0.5 && !blocked(ox, oy, oz, L.x, L.by, L.z, occs[c]) ? 1 : 0;
            // The lit pool under a lamp widens with the drop, so a tall room's ceiling sees about
            // as much bounce as a 2.5 m room's: the vertical falloff stops at 2.5 m.
            if (vis) e += L.Ep * 0.42 * f / (1 + (bxv * bxv + Math.min(byv * byv, 6.25) + bzv * bzv) / 5);
          }
          val[v * nc + c] = e * win;
        }
        let ao = 1;
        if (own.kind !== 'trim') {
          const gi = Math.floor(px / GC), gj = Math.floor(pz / GC), stamp = ++aoStamp;
          for (let i = gi - 1; i <= gi + 1; i++) for (let j = gj - 1; j <= gj + 1; j++) {
            const list = grid.get(i * 8192 + j);
            if (!list) continue;
            for (const b of list) {
              if (b === own || b.aoStamp === stamp) continue;
              b.aoStamp = stamp;
              const qx = clamp(px, b.x0, b.x1) - px, qy = clamp(py, b.y0, b.y1) - py, qz = clamp(pz, b.z0, b.z1) - pz;
              const dd = Math.sqrt(qx * qx + qy * qy + qz * qz);
              if (dd > 0.7) continue;
              const supp = nx * (nx > 0 ? b.x1 - px : b.x0 - px) + ny * (ny > 0 ? b.y1 - py : b.y0 - py) + nz * (nz > 0 ? b.z1 - pz : b.z0 - pz);
              if (supp < 0.03) continue;
              ao *= 1 - 0.3 * Math.exp(-dd / 0.2);
            }
          }
        }
        ao = Math.max(0.32, ao);
        // Dirt in world space; periodic (stretch) boxes only vary with height so the seam holds.
        const wx = own.periodic ? 0 : px, wz = own.periodic ? 0 : pz;
        let dirt = 1;
        if (own.kind !== 'trim' && own.kind !== 'prop') {
          dirt = 0.86 + 0.2 * fbm(wx * 1.1, py * 1.1, wz * 1.1, NSEED);
          if (own.kind === 'floor' || own.kind === 'step') dirt *= 1 - 0.4 * smooth(0.56, 0.7, fbm(wx * 0.33 + 17, 0, wz * 0.33, NSEED + 1));
          else if (own.kind === 'ceil') dirt *= 1 - 0.32 * smooth(0.6, 0.72, fbm(wx * 0.4, 3, wz * 0.4, NSEED + 2));
          else {
            const hy = Math.max(0, py - (floorY.get(own.room) || 0));   // height over the room's floor
            dirt *= (1 - 0.16 * Math.exp(-hy / 0.3)) * (1 - 0.12 * smooth(0.62, 0.75, fbm(wx * 0.5, py * 0.25, wz * 0.5, NSEED + 3)));
          }
        }
        ad[v * 2] = ao; ad[v * 2 + 1] = dirt;
        if (++work >= 24) { work = 0; yield; }
      }
      const sums = cand.map((L, c) => { let s = 0; for (let v = 0; v < nv; v++) s += val[v * nc + c]; return [s, c]; })
        .filter(([s]) => s > 1e-4).sort((p, q) => q[0] - p[0]).slice(0, CH);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
      geo.setAttribute('col', new THREE.Float32BufferAttribute(bk.col, 3));
      geo.setAttribute('ad', new THREE.BufferAttribute(ad, 2));
      const ids = new Array(CH).fill(null);
      for (let a = 0; a < 6; a++) {
        const arr = new Float32Array(nv * 4);
        for (let k = 0; k < 4; k++) {
          const ch = a * 4 + k;
          if (ch >= sums.length) continue;
          const c = sums[ch][1];
          ids[ch] = cand[c];
          for (let v = 0; v < nv; v++) arr[v * 4 + k] = val[v * nc + c];
        }
        geo.setAttribute('l' + a, new THREE.BufferAttribute(arr, 4));
      }
      geo.setIndex(bk.idx);
      geo.computeBoundingSphere();
      bindSurface(C, bk, out, geo, ids);
      C.verts += nv;
      yield;
    }
    // Panels.
    let panel = null;
    if (C.lamps.length) {
      const p = [], uv = [], id = [], tint = [], idx = [];
      for (const L of C.lamps) {
        const b = p.length / 3, y = L.H - 0.004, hw = L.w / 2, hd = L.d / 2;
        p.push(L.x - hw, y, L.z - hd, L.x + hw, y, L.z - hd, L.x + hw, y, L.z + hd, L.x - hw, y, L.z + hd);
        uv.push(0, 0, 1, 0, 1, 1, 0, 1);
        id.push(L.li, L.li, L.li, L.li);
        for (let k = 0; k < 4; k++) tint.push(...L.tint);
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute('lampId', new THREE.Float32BufferAttribute(id, 1));
      geo.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 3));
      geo.setIndex(idx);
      C.uLv = new Float32Array(MAX_LAMPS);
      panel = new THREE.Mesh(geo, panelMaterial(C));
      panel.matrixAutoUpdate = false;
    }
    for (const s of out) { s.mesh.name = C.key + ':surf'; scene.add(s.mesh); }
    if (panel) { panel.name = C.key + ':panels'; scene.add(panel); }
    C.meshes = out; C.panel = panel;
    C.state = 'live';
    C.job = null;
  }

  function meshBox(b, bk) {
    const lo = [b.lx0, b.ly0, b.lz0], hi = [b.lx1, b.ly1, b.lz1];
    const c = b.rot ? Math.cos(b.rot.yaw) : 1, s = b.rot ? Math.sin(b.rot.yaw) : 0;
    const px0 = b.rot ? b.rot.px : 0, pz0 = b.rot ? b.rot.pz : 0;
    const col = b.mat.color || [1, 1, 1];
    const local = !!b.mat.uvLocal, aligned = !b.rot;
    for (const f of b.faces || FACES) {
      const [fa, side, ua, va, n] = FACE[f];
      const lu = hi[ua] - lo[ua], lv = hi[va] - lo[va];
      if (lu < 1e-5 || lv < 1e-5) continue;
      const us = cuts(lo[ua], hi[ua], b.step, aligned), vs = cuts(lo[va], hi[va], b.step, aligned);
      const nu = us.length - 1, nvv = vs.length - 1;
      const cr = AXV[ua], cv = AXV[va];
      const cross = (cr[1] * cv[2] - cr[2] * cv[1]) * n[0] + (cr[2] * cv[0] - cr[0] * cv[2]) * n[1] + (cr[0] * cv[1] - cr[1] * cv[0]) * n[2];
      const base = bk.pos.length / 3;
      const nx = c * n[0] + s * n[2], nz = -s * n[0] + c * n[2];
      const P = [0, 0, 0];
      for (let j = 0; j <= nvv; j++) for (let i = 0; i <= nu; i++) {
        P[fa] = side ? hi[fa] : lo[fa];
        P[ua] = us[i];
        P[va] = vs[j];
        const dx = P[0] - px0, dz = P[2] - pz0;
        bk.pos.push(b.rot ? px0 + c * dx + s * dz : P[0], P[1], b.rot ? pz0 - s * dx + c * dz : P[2]);
        bk.nrm.push(nx, n[1], nz);
        bk.uv.push(local ? P[ua] - lo[ua] : P[ua], local ? P[va] - lo[va] : P[va]);
        bk.col.push(col[0], col[1], col[2]);
        bk.own.push(b);
      }
      // Small single-quad faces (props, trim) are lit once at their centre.
      const small = nu === 1 && nvv === 1 && lu < 1.6 && lv < 1.6, cnt = (nu + 1) * (nvv + 1), p = bk.pos;
      let cx = 0, cy = 0, cz = 0;
      if (small) { for (let k = base; k < base + 4; k++) { cx += p[k * 3] / 4; cy += p[k * 3 + 1] / 4; cz += p[k * 3 + 2] / 4; } }
      for (let k = base; k < base + cnt; k++) {
        bk.lead.push(small ? base : k);
        if (small) bk.lp.push(cx, cy, cz); else bk.lp.push(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
      }
      for (let j = 0; j < nvv; j++) for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i, bb = a + 1, cc = a + nu + 2, d = a + nu + 1;
        if (cross > 0) bk.idx.push(a, bb, cc, a, cc, d); else bk.idx.push(a, cc, bb, a, d, cc);
      }
    }
  }

  function unload(C) {
    if (C.job) { C.job = null; }
    for (const s of C.meshes) { scene.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh.material.dispose(); }
    if (C.panel) { scene.remove(C.panel); C.panel.geometry.dispose(); C.panel.material.dispose(); }
    for (const sp of C.specs) surfaces.release(sp);
    C.meshes = []; C.panel = null; C.specs = []; C.verts = 0; C.uLv = null;
    C.state = 'layout';
  }

  function startBake(C) {
    if (C.state === 'layout') { C.state = 'baking'; C.job = bakeJob(C); }
  }
  function finish(C) {
    startBake(C);
    while (C.job) C.job.next();
  }

  return { unload, startBake, finish };
}
