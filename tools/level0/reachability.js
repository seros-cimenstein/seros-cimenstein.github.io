'use strict';

// Independent 0.1 m / 0.30 m body raster; no dependency on the generator's repair.
const STEP = 0.1, RADIUS = 0.3, SIDE = 161, SIZE = SIDE * SIDE;
const index = (x, z) => Math.round(z / STEP) * SIDE + Math.round(x / STEP);
const clampCell = (v) => Math.min(15, Math.floor(v + 1e-9));
const visitRect = (x0, z0, x1, z1, visit) => {
  const lo = Math.max(0, Math.floor((x0 - RADIUS) / STEP)), hi = Math.min(SIDE - 1, Math.ceil((x1 + RADIUS) / STEP));
  for (let j = Math.max(0, Math.floor((z0 - RADIUS) / STEP)); j <= Math.min(SIDE - 1, Math.ceil((z1 + RADIUS) / STEP)); j++) {
    for (let i = lo; i <= hi; i++) visit(j * SIDE + i, i * STEP, j * STEP);
  }
};

function checkReachability(plan, props = []) {
  const free = new Uint8Array(SIZE), floor = new Float64Array(SIZE);
  const { fl, flGx, flGz, ceil, ceilGx, ceilGz } = plan;
  for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
    const x = i * STEP, z = j * STEP, xx = clampCell(x), zz = clampCell(z), c = zz * 16 + xx, n = j * SIDE + i;
    const f = fl[c] + flGx[c] * (x - xx) + flGz[c] * (z - zz);
    floor[n] = f;
    free[n] = +(ceil[c] + ceilGx[c] * (x - xx) + ceilGz[c] * (z - zz) - f >= 1.75 &&
      Math.hypot(flGx[c], flGz[c]) <= 0.6);
  }
  const r2 = RADIUS ** 2 - 1e-9;
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) if (plan.solid[z * 16 + x]) {
    visitRect(x, z, x + 1, z + 1, (n, xx, zz) => {
      if (Math.max(0, x - xx, xx - x - 1) ** 2 + Math.max(0, z - zz, zz - z - 1) ** 2 < r2) free[n] = 0;
    });
  }
  for (const s of plan.segs) {
    const bounded = s.y0 !== undefined && s.y0 !== -1;
    if (bounded && s.y0 === s.y1) continue; // Horizontal trim is not a standing-body wall.
    const height = bounded ? s.y1 - s.y0 : 0, sx = (s.kx || 0) * height, sz = (s.kz || 0) * height;
    const ex = s.bx - s.ax, ez = s.bz - s.az, d2 = ex * ex + ez * ez;
    visitRect(Math.min(s.ax, s.bx) + Math.min(0, sx), Math.min(s.az, s.bz) + Math.min(0, sz),
      Math.max(s.ax, s.bx) + Math.max(0, sx), Math.max(s.az, s.bz) + Math.max(0, sz), (n, x, z) => {
        if (!free[n]) return;
        const f = floor[n];
        if (bounded && (s.y1 <= f + 0.05 || s.y0 >= f + 1.75)) return;
        const y = bounded ? Math.max(s.y0, Math.min(s.y1, f + 0.9)) - s.y0 : 0;
        const dx = x - s.ax - (s.kx || 0) * y, dz = z - s.az - (s.kz || 0) * y;
        const t = d2 ? Math.min(1, Math.max(0, (dx * ex + dz * ez) / d2)) : 0;
        if ((dx - t * ex) ** 2 + (dz - t * ez) ** 2 < r2) free[n] = 0;
      });
  }
  for (const p of props) {
    const ca = Math.cos(p.yaw), sa = Math.sin(p.yaw);
    for (const b of p.boxes) {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const y of [b.y0, b.y1]) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const x = b.lx - b.kx * y + sx * b.hx, z = b.lz - b.kz * y + sz * b.hz;
        const wx = p.x + ca * x - sa * z, wz = p.z + sa * x + ca * z;
        x0 = Math.min(x0, wx); z0 = Math.min(z0, wz); x1 = Math.max(x1, wx); z1 = Math.max(z1, wz);
      }
      visitRect(x0, z0, x1, z1, (n, x, z) => {
        const f = floor[n];
        if (!free[n] || b.y1 <= f + 0.12 || b.y0 >= f + 1.72) return;
        const y = Math.max(b.y0, Math.min(b.y1, f + 0.9)), rx = x - p.x, rz = z - p.z;
        const dx = Math.max(0, Math.abs(ca * rx + sa * rz + b.kx * y - b.lx) - b.hx);
        const dz = Math.max(0, Math.abs(-sa * rx + ca * rz + b.kz * y - b.lz) - b.hz);
        if (dx * dx + dz * dz < r2) free[n] = 0;
      });
    }
  }
  const q = new Int32Array(SIZE);
  function flood(seen, start) {
    let tail = 0;
    const visit = (n, from) => {
      if (free[n] && !seen[n] && Math.abs(floor[n] - floor[from]) <= 0.350001) { seen[n] = 1; q[tail++] = n; }
    };
    visit(start, start);
    for (let h = 0; h < tail; h++) {
      const i = q[h], x = i % SIDE;
      if (x > 0) visit(i - 1, i);
      if (x < SIDE - 1) visit(i + 1, i);
      if (i >= SIDE) visit(i - SIDE, i);
      if (i < SIZE - SIDE) visit(i + SIDE, i);
    }
    return tail;
  }
  let start = -1;
  for (let i = 1; i < 15 && start < 0; i++) for (const [side, x, z] of [
    ['W', 1.5, i + 0.5], ['E', 14.5, i + 0.5], ['N', i + 0.5, 1.5], ['S', i + 0.5, 14.5],
  ]) if (plan.seam[side][i] && free[index(x, z)]) { start = index(x, z); break; }
  if (start < 0) return { noStart: true, traps: 0, worst: 0, returnBad: 0, seen: new Uint8Array(SIZE) };
  const seen = new Uint8Array(SIZE), back = new Uint8Array(SIZE);
  const count = flood(seen, start), last = q[count - 1], returnCount = flood(back, last);
  const returnBad = returnCount !== count || seen.some((v, i) => v !== back[i]);
  const mark = seen.slice();
  let traps = 0, worst = 0;
  for (let i = 0; i < SIZE; i++) if (free[i] && !mark[i]) {
    const area = flood(mark, i) * STEP * STEP;
    worst = Math.max(worst, area);
    if (area + 1e-9 >= 0.75) traps++;
  }
  return { noStart: false, traps, worst, returnBad, seen };
}

module.exports = { checkReachability, index };
