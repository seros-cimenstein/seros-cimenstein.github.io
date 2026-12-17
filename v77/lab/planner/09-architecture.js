// Interior architecture; uses room geometry, props, and placement helpers.
import { addOdd, q, range, shuffle } from './01-util.js';
import { claim, onWall } from './07-placement.js';

export function makeArchitecture(G) {
  const { WALLF, props: { propMaker } } = G;

  // ---- architecture ---------------------------------------------------------------------------
  function architecture(ctx) {
    const { rm, r, box, pal, I } = ctx;
    const pr = propMaker(ctx);
    const W = I.x1 - I.x0, D = I.z1 - I.z0, H = rm.H;
    const short = rm.hardAnom === 'shortPillars' && H > 2.6 && W > 4 && D > 4;   // pillars that stop short of the floor
    // Pillars: a grid in open halls, sometimes a colonnade in big rooms; never in a corridor
    // lane, and never where a lamp hangs.
    if (rm.role !== 'lobby' && rm.kind !== 'corridor' && (rm.hall || short || (rm.big && r() < 0.35))) {
      const s = q(range(r, 0.3, 0.8), 0.05), pitch = range(r, 3.2, 6.5);
      const nx = Math.max(1, Math.round(W / pitch) - 1), nz = Math.max(1, Math.round(D / pitch) - 1);
      let n = 0;
      for (let a = 1; a <= nx; a++) for (let b = 1; b <= nz; b++) {
        const cx = I.x0 + a * W / (nx + 1), cz = I.z0 + b * D / (nz + 1);
        if (rm.lamps.some((L) => Math.abs(L.x - cx) < s / 2 + 0.7 && Math.abs(L.z - cz) < s / 2 + 0.7)) continue;
        if (!claim(rm, cx, cz, s, s, 0.6)) continue;
        pr.pillar(cx, cz, s, short ? range(r, 0.6, 1.9) : 0, H, r() < 0.5 ? pal.wall : pal.drywall);
        n++;
      }
      if (short && n) addOdd(rm, 'shortPillars');
      rm.arch = 'pillars';
    }
    // Free-standing partial walls that pretend to divide a hall.
    if (rm.hall && r() < 0.45) {
      for (let k = 0, n = 1 + Math.floor(r() * 4); k < n; k++) {
        const along = r() < 0.5, len = range(r, 2.5, 6), hh = r() < 0.5 ? Math.min(H, range(r, 2.2, 2.8)) : H;
        const cx = range(r, I.x0 + 2, I.x1 - 2), cz = range(r, I.z0 + 2, I.z1 - 2);
        const [fw, fd] = along ? [len, 0.15] : [0.15, len];
        if (!claim(rm, cx, cz, fw, fd, 0.8)) continue;
        box(cx - fw / 2, 0, cz - fd / 2, cx + fw / 2, hh, cz + fd / 2, { mat: pal.wall, kind: 'wall', faces: hh < H ? ['px', 'nx', 'pz', 'nz', 'py'] : WALLF, step: 0.5 });
      }
    }
    // Soffit (structural): a band of ceiling drops to crawl height.
    if (rm.hardAnom === 'soffit' && H > 2.4) {
      const low = q(range(r, 1.95, Math.min(2.2, H - 0.25)), 0.05), longX = W >= D;
      const f0 = range(r, 0.2, 0.6), f1 = f0 + range(r, 0.15, 0.35);
      const c = { mat: pal.ceil, kind: 'ceil', faces: ['ny'], phys: false, step: 0.5 };
      const s = { mat: pal.wall, kind: 'wall', faces: longX ? ['px', 'nx'] : ['pz', 'nz'], phys: false, step: 0.5 };
      if (longX) { const a = I.x0 + W * f0, b = I.x0 + W * Math.min(f1, 1); box(a, low, rm.z0, b, H, rm.z1, s); box(a, low - 0.001, rm.z0, b, low, rm.z1, c); }
      else { const a = I.z0 + D * f0, b = I.z0 + D * Math.min(f1, 1); box(rm.x0, low, a, rm.x1, H, b, s); box(rm.x0, low - 0.001, a, rm.x1, low, b, c); }
      addOdd(rm, 'soffit');
    }
    // Balcony nobody can reach (surreal), in a room tall enough for a door up there.
    if (rm.hardAnom === 'balconyVoid' && H - 2.2 >= 2.6 && W > 4 && D > 4) {
      const y = q(range(r, 2.6, Math.min(5, H - 2.2)), 0.05), dep = range(r, 1.2, 2);
      for (const s of shuffle(r, ['N', 'S', 'W', 'E']).slice(0, 1 + Math.floor(r() * 2))) {
        const along = s === 'N' || s === 'S';
        const a = along ? I.x0 : I.z0, b = along ? I.x1 : I.z1;
        const sl = (n0, n1, p, qq, y0, y1, o) => {
          const [x0, z0] = onWall(rm, s, p, n0), [x1, z1] = onWall(rm, s, qq, n1);
          box(Math.min(x0, x1), y0, Math.min(z0, z1), Math.max(x0, x1), y1, Math.max(z0, z1), o);
        };
        sl(0, dep, a, b, y - 0.25, y, { mat: pal.wall, kind: 'wall', step: 0.75, phys: false });
        sl(0, dep, a, b, y, y + 0.001, { mat: pal.floor, kind: 'floor', faces: ['py'], phys: false, step: 0.75 });
        sl(dep - 0.05, dep, a, b, y, y + 1.0, { mat: pal.metal, kind: 'trim', phys: false, step: 9, occl: false });
        // A door up there, ajar onto black.
        const tt = range(r, a + 1, b - 2);
        const ph = { a: tt, b: tt + 0.92 };
        sl(0, 0.022, ph.a - 0.07, ph.b + 0.07, y, y + 2.12, { mat: pal.frame, kind: 'trim', phys: false, step: 9, occl: false });
        sl(0, 0.026, ph.a, ph.b, y, y + 2.05, { mat: pal.black, kind: 'trim', phys: false, step: 9, occl: false });
      }
      addOdd(rm, 'balconyVoid');
    }
  }

  return architecture;
}
