// Realize planned room anomalies using shell helpers, props, and placement.
import { addOdd, shuffle, q, range, pick } from './01-util.js';
import { FACE_IN, freeSpans, fits, onWall, claim } from './07-placement.js';

export function makeAnomalies(G, frontRect, leaf) {
  const { props: { propMaker } } = G;

  // ---- anomalies ------------------------------------------------------------------------------
  // The room's share of its cell's anomaly budget (planAnomalies); the structural ones built into
  // the shell (shaft, soffit, pillars, balcony, palette swaps) are placed by buildRoom/architecture.
  // A wall-borne structural anomaly leaves rm.anomAt = { s, a, b } (its wall and span), for the
  // deep landmark's camera.
  function anomalies(ctx) {
    const { rm } = ctx, done = [];
    for (const a of [rm.softAnom, rm.hardAnom]) {
      rm.spot = null;
      if (a && ANOM[a] && ANOM[a](ctx)) { done.push(a); if (a === rm.hardAnom && rm.spot) rm.anomAt = rm.spot; }
    }
    for (const a of done) addOdd(rm, a);
  }

  // A wall span that can host something w wide, plus the claimed footprint in front of it.
  function wallSpot(ctx, w, depth = 0.6) {
    const { rm, r } = ctx;
    for (const s of shuffle(r, ['N', 'S', 'W', 'E'])) {
      for (const [a, b] of shuffle(r, freeSpans(rm, s, 0.35))) {
        if (b - a < w + 0.2) continue;
        for (let t = 0; t < 4; t++) {
          const p = q(range(r, a + 0.1, b - w - 0.1), 0.05);
          const fr = frontRect(rm, s, p, p + w, depth);
          if (!fits(rm, Math.max(fr.x0, rm.in.x0 + 0.03), Math.max(fr.z0, rm.in.z0 + 0.03), Math.min(fr.x1, rm.in.x1 - 0.03), Math.min(fr.z1, rm.in.z1 - 0.03))) continue;
          rm.keep.push(fr);
          return (rm.spot = { s, a: p, b: p + w });
        }
      }
    }
    return null;
  }
  function frameOn(ctx, s, a, b, y0, h) {
    const { rm, pal } = ctx;
    const fr = { mat: pal.frame, kind: 'trim', phys: false, occl: false, ao: false, step: 9 };
    rm.faceBox(s, a - 0.07, a, y0, y0 + h + 0.07, 0.022, fr);
    rm.faceBox(s, b, b + 0.07, y0, y0 + h + 0.07, 0.022, fr);
    rm.faceBox(s, a, b, y0 + h, y0 + h + 0.07, 0.022, fr);
  }
  const ANOM = {
    // A door whose leaf opens a few centimetres onto drywall.
    doorDrywall(ctx) {
      const sp = wallSpot(ctx, 1.06, 1.0);
      if (!sp) return false;
      const { rm, pal, box, r } = ctx, a = sp.a + 0.07, b = sp.b - 0.07;
      frameOn(ctx, sp.s, a, b, 0, 2.05);
      rm.faceBox(sp.s, a, b, 0, 2.05, 0.002, { mat: pal.drywall, kind: 'wall', phys: false, occl: false, step: 0.5 });
      leaf(rm, sp.s, a, b, 2.05, { hinge: r() < 0.5 ? 0 : 1, ang: range(r, 2.5, 6) }, (x0, y0, z0, x1, y1, z1, o) => box(x0, y0, z0, x1, y1, z1, { ...o, phys: false }), pal);
      return true;
    },
    // A door standing open onto nothing at all.
    doorVoid(ctx) {
      const sp = wallSpot(ctx, 1.06, 1.3);
      if (!sp) return false;
      const { rm, pal, box, r } = ctx, a = sp.a + 0.07, b = sp.b - 0.07;
      frameOn(ctx, sp.s, a, b, 0, 2.05);
      rm.faceBox(sp.s, a, b, 0, 2.05, 0.003, { mat: pal.black, kind: 'wall', phys: false, occl: false, step: 2 });
      leaf(rm, sp.s, a, b, 2.05, { hinge: r() < 0.5 ? 0 : 1, ang: range(r, 25, 60) }, (x0, y0, z0, x1, y1, z1, o) => box(x0, y0, z0, x1, y1, z1, { ...o, phys: false }), pal);
      // Lean-in blocker so the black can't be walked into or through the leaf.
      rm.faceBox(sp.s, a - 0.1, b + 0.1, 0, 2.05, 0.9, { render: false, occl: false, ray: false, ao: false });
      return true;
    },
    // A staircase along a wall that climbs straight into the ceiling.
    stairCeiling(ctx) {
      const { rm, pal, box, r } = ctx;
      const H = rm.H, rise = 0.18, run = 0.28, n = Math.ceil((H + 0.3) / rise), len = n * run, w = range(r, 0.9, 1.3);
      const sp = wallSpot(ctx, Math.min(len, 9) + 0.1, w + 0.9);
      if (!sp) return false;
      const along = sp.s === 'N' || sp.s === 'S', dir = r() < 0.5 ? 1 : -1;
      const start = dir > 0 ? sp.a + 0.05 : sp.b - 0.05;
      const m = r() < 0.6 ? pal.floor : pal.wall;
      for (let k = 0; k < n; k++) {
        const t0 = start + dir * k * run, t1 = t0 + dir * run, top = (k + 1) * rise;
        if (Math.abs(t1 - start) > Math.min(len, 9)) break;
        const [ax, az] = onWall(rm, sp.s, Math.min(t0, t1), 0), [bx, bz] = onWall(rm, sp.s, Math.max(t0, t1), w);
        const faces = ['py', along ? (dir > 0 ? 'nx' : 'px') : (dir > 0 ? 'nz' : 'pz'), along ? (sp.s === 'N' ? 'pz' : 'nz') : (sp.s === 'W' ? 'px' : 'nx')];
        box(Math.min(ax, bx), 0, Math.min(az, bz), Math.max(ax, bx), top, Math.max(az, bz), { mat: m, kind: top > H - 1.85 ? 'wall' : 'step', faces, step: 0.5 });
      }
      return true;
    },
    // A door frame and closed door 1-2 m up a wall.
    highDoor(ctx) {
      const sp = wallSpot(ctx, 1.06, 0.3);
      if (!sp || ctx.rm.H < 3.3) return false;
      const { rm, pal, box, r } = ctx, a = sp.a + 0.07, b = sp.b - 0.07, y0 = q(range(ctx.r, 0.9, Math.min(2.2, rm.H - 2.3)), 0.05);
      frameOn(ctx, sp.s, a, b, y0, 2.05);
      leaf(rm, sp.s, a, b, 2.05, { hinge: r() < 0.5 ? 0 : 1, ang: 0.5 }, box, pal, { y0, phys: false });
      return true;
    },
    // A door half a metre wide and a metre tall.
    tinyDoor(ctx) {
      const sp = wallSpot(ctx, 0.62, 0.5);
      if (!sp) return false;
      const { rm, pal, box, r } = ctx, a = sp.a + 0.06, b = sp.b - 0.06, h = range(r, 0.8, 1.15);
      frameOn(ctx, sp.s, a, b, 0, h);
      leaf(rm, sp.s, a, b, h, { hinge: 0, ang: r() < 0.5 ? 0.5 : 12 }, box, pal, { phys: false });
      if (r() < 0.5) rm.faceBox(sp.s, a, b, 0, h, 0.002, { mat: pal.black, kind: 'wall', phys: false, occl: false, step: 2 });
      return true;
    },
    // Furniture half inside a wall.
    swallowed(ctx) {
      const { rm, r } = ctx, pr = propMaker(ctx);
      const s = pick(r, ['N', 'S', 'W', 'E']), sp = freeSpans(rm, s, 0.5)[0];
      if (!sp || sp[1] - sp[0] < 1) return false;
      const t = range(r, sp[0] + 0.4, sp[1] - 0.4), [cx, cz] = onWall(rm, s, t, range(r, -0.12, 0.12));
      if (!fits(rm, Math.min(cx, onWall(rm, s, t, 0.6)[0]) - 0.1, Math.min(cz, onWall(rm, s, t, 0.6)[1]) - 0.1, Math.max(cx, onWall(rm, s, t, 0.6)[0]) + 0.1, Math.max(cz, onWall(rm, s, t, 0.6)[1]) + 0.1)) {
        // Fine even if not clear; this is about the wall.
      }
      const kind = pick(r, ['officeChair', 'waitChair', 'cabinet', 'table']);
      const yaw = FACE_IN[s] + range(r, -1.2, 1.2);
      if (kind === 'table') pr.table(cx, cz, yaw, 1.2, 0.7); else pr[kind](cx, cz, yaw);
      return true;
    },
    // A chair or table fixed upside-down to the ceiling.
    ceilingProp(ctx) {
      const { rm, r, I } = ctx, pr = propMaker(ctx);
      const cx = range(r, I.x0 + 0.8, I.x1 - 0.8), cz = range(r, I.z0 + 0.8, I.z1 - 0.8), yaw = r() * 6.28;
      const kind = pick(r, ['officeChair', 'waitChair', 'table']);
      const flip = rm.H + (r() < 0.5 ? 0 : range(r, 0.2, 0.45));
      if (kind === 'table') pr.table(cx, cz, yaw, 1.2, 0.7, 0.74, flip); else pr[kind](cx, cz, yaw, flip);
      return true;
    },
    // An interior window onto black.
    window(ctx) {
      const { rm, pal, r } = ctx, w = range(r, 0.9, 2.4);
      const sp = wallSpot(ctx, w, 0.4);
      if (!sp) return false;
      const y0 = range(r, 0.85, 1.1), y1 = Math.min(rm.H - 0.3, y0 + range(r, 0.8, 1.2));
      const fr = { mat: pal.frame, kind: 'trim', phys: false, occl: false, ao: false, step: 9 };
      rm.faceBox(sp.s, sp.a, sp.b, y0, y1, 0.003, { mat: pal.black, kind: 'wall', phys: false, occl: false, step: 2 });
      rm.faceBox(sp.s, sp.a - 0.06, sp.b + 0.06, y0 - 0.06, y0, 0.06, fr);
      rm.faceBox(sp.s, sp.a - 0.06, sp.b + 0.06, y1, y1 + 0.06, 0.03, fr);
      rm.faceBox(sp.s, sp.a - 0.06, sp.a, y0, y1, 0.03, fr);
      rm.faceBox(sp.s, sp.b, sp.b + 0.06, y0, y1, 0.03, fr);
      if (sp.b - sp.a > 1.5) rm.faceBox(sp.s, (sp.a + sp.b) / 2 - 0.025, (sp.a + sp.b) / 2 + 0.025, y0, y1, 0.02, fr);
      return true;
    },
    // A black square in the floor with a railing round it.
    well(ctx) {
      const { rm, r, box, pal, I } = ctx;
      const w = range(r, 1.0, 2.2), d = range(r, 1.0, 2.2);
      const cx = range(r, I.x0 + w / 2 + 0.8, I.x1 - w / 2 - 0.8), cz = range(r, I.z0 + d / 2 + 0.8, I.z1 - d / 2 - 0.8);
      if (!claim(rm, cx, cz, w + 0.3, d + 0.3, 0.3)) return false;
      const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
      box(x0, -0.1, z0, x1, 0.002, z1, { mat: pal.black, kind: 'trim', faces: ['py'], phys: false, occl: false, step: 2 });
      const rl = { mat: pal.metal, kind: 'prop', step: 9 };
      for (const [px, pz] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) box(px - 0.03, 0, pz - 0.03, px + 0.03, 1.0, pz + 0.03, rl);
      box(x0 - 0.03, 0.97, z0 - 0.03, x1 + 0.03, 1.02, z0 + 0.03, rl); box(x0 - 0.03, 0.97, z1 - 0.03, x1 + 0.03, 1.02, z1 + 0.03, rl);
      box(x0 - 0.03, 0.97, z0, x0 + 0.03, 1.02, z1, rl); box(x1 - 0.03, 0.97, z0, x1 + 0.03, 1.02, z1, rl);
      box(x0, 0, z0, x1, 1.0, z1, { render: false, occl: false, ray: false, ao: false });
      return true;
    },
    // Three steps up to a platform that ends at a blank wall.
    stepNowhere(ctx) {
      const { rm, r, box, pal } = ctx;
      const w = range(r, 1.2, 2.2), sp = wallSpot(ctx, w, 1.9);
      if (!sp) return false;
      const m = r() < 0.5 ? pal.floor : pal.wall;
      for (let k = 0; k < 3; k++) {
        const [ax, az] = onWall(rm, sp.s, sp.a, 0), [bx, bz] = onWall(rm, sp.s, sp.b, 1.0 + (2 - k) * 0.3);
        box(Math.min(ax, bx), 0, Math.min(az, bz), Math.max(ax, bx), (k + 1) * 0.17, Math.max(az, bz), { mat: m, kind: 'step', step: 0.5 });
      }
      if (r() < 0.5) {
        const a = (sp.a + sp.b) / 2 - 0.46, b = a + 0.92;
        frameOn(ctx, sp.s, a, b, 0.51, 2.05);
      }
      return true;
    },
    // Rows of outlets and switches at wrong heights.
    outlets(ctx) {
      const { rm, r, pal } = ctx;
      const s = pick(r, ['N', 'S', 'W', 'E']), sp = freeSpans(rm, s, 0.3)[0];
      if (!sp) return false;
      const y = pick(r, [0.05, 1.9, 2.1, 0.3, rm.H - 0.25]);
      const n = 3 + Math.floor(r() * 14), gap = range(r, 0.12, 0.4);
      for (let k = 0; k < n; k++) {
        const t = sp[0] + 0.2 + k * gap;
        if (t > sp[1] - 0.2) break;
        rm.faceBox(s, t, t + 0.07, y, y + 0.11, 0.01, { mat: pal.lam, kind: 'trim', phys: false, occl: false, ao: false, step: 9 });
      }
      return true;
    },
    // Chairs stacked up the wall.
    hangingChairs(ctx) {
      const { rm, r } = ctx, pr = propMaker(ctx);
      const s = pick(r, ['N', 'S', 'W', 'E']), sp = freeSpans(rm, s, 0.3)[0];
      if (!sp || sp[1] - sp[0] < 1.2) return false;
      const t = range(r, sp[0] + 0.4, sp[1] - 0.4), [cx, cz] = onWall(rm, s, t, 0.3);
      rm.spot = { s, a: t - 0.4, b: t + 0.4 };
      for (let y = 0.9; y < rm.H - 1.2; y += range(r, 0.9, 1.3)) {
        const p = propMaker({ ...ctx, box: (x0, y0, z0, x1, y1, z1, o) => ctx.box(x0, y0 + y, z0, x1, y1 + y, z1, { ...o, phys: false }) });
        p.waitChair(cx, cz, FACE_IN[s] + (r() - 0.5) * 0.2);
      }
      void pr;
      return true;
    },
    // Two doors in one frame, side by side, one hinged to the other.
    doubleDoor(ctx) {
      const sp = wallSpot(ctx, 2.0, 1.0);
      if (!sp) return false;
      const { rm, pal, box, r } = ctx, a = sp.a + 0.07, b = sp.b - 0.07, m = (a + b) / 2;
      frameOn(ctx, sp.s, a, b, 0, 2.05);
      rm.faceBox(sp.s, a, b, 0, 2.05, 0.002, { mat: r() < 0.5 ? pal.black : pal.drywall, kind: 'wall', phys: false, occl: false, step: 2 });
      leaf(rm, sp.s, a, m, 2.05, { hinge: 0, ang: range(r, 2, 8) }, box, pal, { phys: false });
      leaf(rm, sp.s, m, b, 2.05, { hinge: 1, ang: range(r, 0.5, 3) }, box, pal, { phys: false });
      return true;
    },
  };

  return anomalies;
}
