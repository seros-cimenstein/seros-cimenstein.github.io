// Prop geometry and wall-backed placement; uses room materials and footprint helpers.
import { FACE_IN, onWall, quarter, claim } from './07-placement.js';

export function makeProps(G) {
  const { WALLF } = G;

  // ---- props ------------------------------------------------------------------------------
  function propMaker(ctx) {
    const { box, pal } = ctx;
    const mk = (cx, cz, yaw, flipY) => {
      const rot = Math.abs(yaw) < 1e-6 ? null : { yaw, px: cx, pz: cz };
      return (x0, y0, z0, x1, y1, z1, mat, o = {}) => {
        if (flipY) [y0, y1] = [flipY - y1, flipY - y0];
        box(cx + x0, y0, cz + z0, cx + x1, y1, cz + z1, { mat, kind: 'prop', rot, step: 9, ...o });
      };
    };
    return {
      officeChair(cx, cz, yaw, flipY) {
        const p = mk(cx, cz, yaw, flipY);
        p(-0.25, 0.44, -0.24, 0.25, 0.53, 0.24, pal.fab); p(-0.23, 0.6, 0.21, 0.23, 1.08, 0.28, pal.fab);
        p(-0.025, 0.12, -0.025, 0.025, 0.44, 0.025, pal.metal); p(-0.33, 0.06, -0.025, 0.33, 0.1, 0.025, pal.metal);
        p(-0.025, 0.06, -0.33, 0.025, 0.1, 0.33, pal.metal); p(-0.28, 0.63, -0.17, -0.245, 0.67, 0.13, pal.metal);
        p(0.245, 0.63, -0.17, 0.28, 0.67, 0.13, pal.metal); p(-0.02, 0.53, 0.2, 0.02, 0.62, 0.25, pal.metal);
      },
      waitChair(cx, cz, yaw, flipY) {
        const p = mk(cx, cz, yaw, flipY);
        p(-0.23, 0.43, -0.22, 0.23, 0.49, 0.22, pal.fab); p(-0.23, 0.55, 0.19, 0.23, 0.9, 0.24, pal.fab);
        for (const [x, z] of [[-0.21, -0.2], [0.19, -0.2], [-0.21, 0.18], [0.19, 0.18]]) p(x, 0, z, x + 0.025, 0.43, z + 0.025, pal.metal);
        p(-0.21, 0.49, 0.2, -0.19, 0.55, 0.22, pal.metal); p(0.19, 0.49, 0.2, 0.21, 0.55, 0.22, pal.metal);
      },
      table(cx, cz, yaw, w, d, h = 0.74, flipY, top = pal.lam) {
        const p = mk(cx, cz, yaw, flipY);
        p(-w / 2, h - 0.04, -d / 2, w / 2, h, d / 2, top);
        for (const [x, z] of [[-w / 2 + 0.04, -d / 2 + 0.04], [w / 2 - 0.08, -d / 2 + 0.04], [-w / 2 + 0.04, d / 2 - 0.08], [w / 2 - 0.08, d / 2 - 0.08]]) p(x, 0, z, x + 0.04, h - 0.04, z + 0.04, pal.metal);
      },
      desk(cx, cz, yaw) {
        const p = mk(cx, cz, yaw);
        p(-0.7, 0.71, -0.35, 0.7, 0.75, 0.35, pal.lam);
        p(-0.7, 0, -0.33, -0.67, 0.71, 0.33, pal.lam); p(0.67, 0, -0.33, 0.7, 0.71, 0.33, pal.lam);
        p(-0.67, 0.25, -0.33, 0.67, 0.71, -0.31, pal.lam);
        p(0.25, 0.1, -0.31, 0.67, 0.71, 0.3, pal.lam);
      },
      cabinet(cx, cz, yaw, n = 4) {
        const p = mk(cx, cz, yaw), h = n * 0.33;
        p(-0.235, 0, -0.31, 0.235, h, 0.31, pal.metal);
        for (let k = 0; k < n; k++) p(-0.06, k * 0.33 + 0.24, -0.33, 0.06, k * 0.33 + 0.26, -0.31, pal.black, { occl: false });
      },
      shelf(cx, cz, yaw, w, h, fill) {
        const p = mk(cx, cz, yaw);
        p(-w / 2, 0, -0.2, -w / 2 + 0.04, h, 0.2, pal.metal); p(w / 2 - 0.04, 0, -0.2, w / 2, h, 0.2, pal.metal);
        p(-w / 2, 0, 0.18, w / 2, h, 0.2, pal.metal, { occl: false });
        const n = Math.max(3, Math.round(h / 0.4));
        for (let k = 0; k <= n; k++) {
          const y = 0.06 + k * (h - 0.1) / n;
          p(-w / 2 + 0.04, y, -0.19, w / 2 - 0.04, y + 0.025, 0.18, pal.metal);
          if (k < n && fill()) {
            let x = -w / 2 + 0.06;
            while (x < w / 2 - 0.3) { const bw = 0.15 + fill.r() * 0.3, bh = Math.min(0.32, (h - 0.1) / n - 0.05) * (0.5 + fill.r() * 0.5); if (fill.r() < 0.7) p(x, y + 0.025, -0.16, Math.min(x + bw, w / 2 - 0.06), y + 0.025 + bh, 0.15, pal.card, { occl: false, ao: false }); x += bw + 0.03; }
          }
        }
      },
      crate(cx, cz, yaw, w, d, h, y0 = 0) {
        const p = mk(cx, cz, yaw);
        p(-w / 2, y0, -d / 2, w / 2, y0 + h, d / 2, pal.card);
        p(-w / 2 - 0.002, y0 + h * 0.48, -d / 2 - 0.002, w / 2 + 0.002, y0 + h * 0.52, d / 2 + 0.002, pal.lam, { occl: false, ao: false });
      },
      cooler(cx, cz, yaw) {
        const p = mk(cx, cz, yaw);
        p(-0.17, 0, -0.17, 0.17, 0.95, 0.17, pal.lam); p(-0.14, 0.95, -0.14, 0.14, 1.35, 0.14, pal.metal);
        p(-0.04, 0.8, -0.2, 0.04, 0.86, -0.17, pal.black, { occl: false });
      },
      sofa(cx, cz, yaw, w) {
        const p = mk(cx, cz, yaw);
        p(-w / 2, 0.1, -0.4, w / 2, 0.42, 0.4, pal.fab); p(-w / 2, 0.42, 0.2, w / 2, 0.82, 0.4, pal.fab);
        p(-w / 2, 0.42, -0.4, -w / 2 + 0.16, 0.62, 0.2, pal.fab); p(w / 2 - 0.16, 0.42, -0.4, w / 2, 0.62, 0.2, pal.fab);
        p(-w / 2 + 0.05, 0, -0.35, w / 2 - 0.05, 0.1, 0.35, pal.black);
      },
      bench(cx, cz, yaw, w) {
        const p = mk(cx, cz, yaw);
        p(-w / 2, 0.42, -0.18, w / 2, 0.46, 0.18, pal.wood);
        p(-w / 2 + 0.1, 0, -0.15, -w / 2 + 0.14, 0.42, 0.15, pal.metal); p(w / 2 - 0.14, 0, -0.15, w / 2 - 0.1, 0.42, 0.15, pal.metal);
      },
      locker(cx, cz, yaw, h) {
        const p = mk(cx, cz, yaw);
        p(-0.15, 0, -0.22, 0.15, h, 0.22, pal.metal);
        for (let k = 0; k < 4; k++) p(-0.08, h - 0.2 - k * 0.04, -0.225, 0.08, h - 0.19 - k * 0.04, -0.22, pal.black, { occl: false, ao: false });
        p(0.1, h * 0.5, -0.235, 0.12, h * 0.5 + 0.1, -0.22, pal.lam, { occl: false, ao: false });
      },
      pillar(cx, cz, s, y0, y1, mat = pal.wall) {
        box(cx - s / 2, y0, cz - s / 2, cx + s / 2, y1, cz + s / 2, { mat, kind: 'wall', faces: y0 > 0.01 ? ['px', 'nx', 'pz', 'nz', 'ny'] : WALLF, step: 0.5 });
      },
      tv(cx, cz, yaw) {
        const p = mk(cx, cz, yaw);
        p(-0.3, 0, -0.25, 0.3, 0.7, 0.25, pal.metal);
        p(-0.27, 0.7, -0.24, 0.27, 1.12, 0.22, pal.lam); p(-0.2, 0.76, -0.25, 0.2, 1.06, -0.24, pal.black, { occl: false });
      },
    };
  }
  const FOOT = { officeChair: [0.66, 0.66], waitChair: [0.5, 0.5], cabinet: [0.47, 0.62], cooler: [0.36, 0.36], tv: [0.6, 0.5] };

  // Wall-backed placement helper: put a prop of depth fd against wall s at coordinate t.
  function againstWall(ctx, s, t, fw, fd, gap = 0.02) {
    const [cx, cz] = onWall(ctx.rm, s, t, fd / 2 + gap);
    const yaw = FACE_IN[s];
    const [w, d] = quarter(yaw) ? [fd, fw] : [fw, fd];
    return claim(ctx.rm, cx, cz, w, d, 0.1) ? [cx, cz, yaw] : null;
  }

  return { propMaker, FOOT, againstWall };
}
