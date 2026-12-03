// Furniture programs; uses props and placement helpers to furnish a prepared room.
import { wpick, shuffle, pick, range } from './01-util.js';
import { FACE_IN, claim, freeSpans, quarter, fits } from './07-placement.js';

export function makeProgram(G) {
  const { LINTELF, props: { propMaker, FOOT, againstWall } } = G;

  // ---- furniture programs -------------------------------------------------------------------
  function program(ctx) {
    const { rm, r, I } = ctx;
    const pr = propMaker(ctx);
    const W = I.x1 - I.x0, D = I.z1 - I.z0, A = W * D;
    let prog;
    if (rm.kind === 'corridor') prog = wpick(r, [[80, 'empty'], [12, 'single'], [8, 'waiting']]);
    else if (rm.role === 'lobby') prog = wpick(r, [[35, 'waiting'], [25, 'lounge'], [25, 'empty'], [15, 'scatter']]);
    else if (A < 12) prog = wpick(r, [[35, 'empty'], [25, 'single'], [15, 'storage'], [12, 'office'], [8, 'cabinets'], [5, 'tv']]);
    else if (A < 60) prog = wpick(r, [[22, 'empty'], [14, 'waiting'], [14, 'office'], [10, 'conference'], [8, 'lounge'], [8, 'rows'], [10, 'storage'], [5, 'lockers'], [5, 'single'], [4, 'tv']]);
    else prog = wpick(r, [[24, 'empty'], [16, 'cubicles'], [14, 'rows'], [12, 'office'], [14, 'scatter'], [8, 'storage'], [6, 'waiting'], [6, 'roomInRoom']]);
    // Odd furniture (a room inside the room, an audience) only in cells the pace lets have it.
    if (prog === 'roomInRoom' && !ctx.P.oddOk) prog = 'scatter';
    rm.prog = prog;
    const sides = shuffle(r, ['N', 'S', 'W', 'E']);
    const longX = W >= D;
    if (prog === 'single') {
      const kind = pick(r, ['officeChair', 'waitChair', 'cabinet', 'cooler', 'table', 'tv']);
      const cx = range(r, I.x0 + 0.8, I.x1 - 0.8), cz = range(r, I.z0 + 0.8, I.z1 - 0.8), yaw = r() * Math.PI * 2;
      const [fw, fd] = FOOT[kind] || [1.2, 0.7];
      if (claim(rm, cx, cz, Math.max(fw, fd), Math.max(fw, fd))) {
        if (kind === 'table') pr.table(cx, cz, yaw, 1.2, 0.7); else pr[kind](cx, cz, yaw);
      }
    } else if (prog === 'waiting') {
      for (const s of sides.slice(0, 1 + Math.floor(r() * 2))) {
        const which = r() < 0.6 ? 'waitChair' : 'officeChair', sp = which === 'waitChair' ? range(r, 0.52, 0.62) : 0.75;
        for (const [a, b] of freeSpans(rm, s, 0.4)) {
          for (let t = a + 0.35; t < b - 0.35; t += sp) {
            const at = againstWall(ctx, s, t, sp - 0.02, which === 'waitChair' ? 0.5 : 0.66, 0.06);
            if (at) pr[which](at[0], at[1], at[2] + (r() - 0.5) * 0.06);
          }
          if (b - a > 1.5 && r() < 0.6) { const at = againstWall(ctx, s, b - 0.4, 0.55, 0.55); if (at) pr.table(at[0], at[1], at[2], 0.55, 0.55, 0.5); }
        }
      }
    } else if (prog === 'office' || prog === 'cubicles') {
      const cub = prog === 'cubicles';
      const px = cub ? 2.6 : range(r, 2.1, 2.6), pz = cub ? 2.6 : range(r, 2.0, 2.6);
      const yaw = pick(r, [0, Math.PI, Math.PI / 2, -Math.PI / 2]);
      for (let x = I.x0 + 1.4; x < I.x1 - 1.2; x += px) for (let z = I.z0 + 1.4; z < I.z1 - 1.2; z += pz) {
        if (r() < (cub ? 0.08 : 0.2)) continue;
        const [w, d] = quarter(yaw) ? [0.7, 1.4] : [1.4, 0.7];
        if (!fits(rm, x - w / 2 - 0.1, z - d / 2 - 0.9, x + w / 2 + 0.1, z + d / 2 + 0.9)) continue;
        claim(rm, x, z, w, d, 0.05);
        pr.desk(x, z, yaw);
        const back = 0.75, cx = x + Math.sin(yaw) * back * -1 * -1, cz = z + Math.cos(yaw) * back;
        if (r() < 0.85) pr.officeChair(x - Math.sin(yaw) * -back, z - Math.cos(yaw) * -back, yaw + Math.PI + (r() - 0.5) * 1.2);
        if (cub) {
          const ph = 1.45;
          const pm = { mat: rm.pal.fab, kind: 'prop', step: 0.75 };
          ctx.box(x - 1.25, 0, z - 1.25, x - 1.19, ph, z + 1.1, pm);
          ctx.box(x - 1.25, 0, z + 1.1, x + 1.25, ph, z + 1.16, pm);
        }
        void cx; void cz;
      }
    } else if (prog === 'conference') {
      const len = Math.min((longX ? W : D) - 2.6, range(r, 2.4, 6)), wd = range(r, 1.0, 1.4);
      const cx = (I.x0 + I.x1) / 2, cz = (I.z0 + I.z1) / 2, yaw = longX ? 0 : Math.PI / 2;
      if (len > 1.6 && claim(rm, cx, cz, longX ? len : wd, longX ? wd : len, 0.05)) {
        pr.table(cx, cz, yaw, len, wd, 0.74, null, rm.pal.wood);
        const n = Math.floor(len / 0.8), which = r() < 0.5 ? 'officeChair' : 'waitChair';
        for (let k = 0; k < n; k++) for (const sd of [-1, 1]) {
          if (r() < 0.12) continue;
          const t = -len / 2 + (k + 0.5) * len / n, off = wd / 2 + 0.38;
          const x = longX ? cx + t : cx + sd * off, z = longX ? cz + sd * off : cz + t;
          const fy = longX ? (sd > 0 ? 0 : Math.PI) : (sd > 0 ? Math.PI / 2 : -Math.PI / 2);
          pr[which](x, z, fy + (r() - 0.5) * 0.5);
        }
      }
    } else if (prog === 'lounge') {
      for (const s of sides.slice(0, 1 + Math.floor(r() * 3))) {
        const sp = freeSpans(rm, s, 0.5).filter(([a, b]) => b - a > 2.2)[0];
        if (!sp) continue;
        const w = Math.min(sp[1] - sp[0] - 0.2, range(r, 1.6, 2.4));
        const at = againstWall(ctx, s, (sp[0] + sp[1]) / 2, w, 0.82, 0.05);
        if (at) pr.sofa(at[0], at[1], at[2], w);
      }
      const cx = (I.x0 + I.x1) / 2, cz = (I.z0 + I.z1) / 2;
      if (claim(rm, cx, cz, 1.1, 0.6)) pr.table(cx, cz, 0, 1.1, 0.6, 0.42, null, rm.pal.wood);
    } else if (prog === 'rows') {
      // Chairs in rows facing one wall: whichever wall has no door.
      const s = sides.find((x) => !rm.open[x].length) || sides[0];
      const yaw = FACE_IN[{ N: 'S', S: 'N', W: 'E', E: 'W' }[s]];
      const sx = range(r, 0.6, 0.8), sz = range(r, 0.9, 1.2);
      const which = r() < 0.7 ? 'waitChair' : 'officeChair';
      const along = s === 'N' || s === 'S';
      const [u0, u1] = along ? [I.x0 + 0.6, I.x1 - 0.6] : [I.z0 + 0.6, I.z1 - 0.6];
      const [v0, v1] = along ? [I.z0, I.z1] : [I.x0, I.x1];
      const front = s === 'N' || s === 'W';
      let count = 0;
      for (let v = front ? v0 + 1.6 : v1 - 1.6; front ? v < v1 - 1.0 : v > v0 + 1.0; v += front ? sz : -sz) {
        for (let u = u0; u < u1; u += sx) {
          const x = along ? u : v, z = along ? v : u;
          if (count >= (ctx.P.oddOk ? 64 : 30) || !claim(rm, x, z, 0.5, 0.5, 0.05)) continue;
          pr[which](x, z, yaw); count++;
        }
      }
      if (count > 30) rm.odd = rm.odd || 'audience';
    } else if (prog === 'storage') {
      const along = !longX, n = Math.floor(((along ? W : D) - 1.2) / 1.6);
      for (let k = 0; k < n; k++) {
        const t = (along ? I.x0 : I.z0) + 1.0 + k * 1.6;
        const len = (along ? D : W) - 2.8;
        for (let s = 0; s + 0.9 <= len; s += range(r, 0.95, 1.25)) {
          const u = (along ? I.z0 : I.x0) + 1.4 + s + 0.45;
          const x = along ? t : u, z = along ? u : t;
          if (!claim(rm, x, z, along ? 0.4 : 0.9, along ? 0.9 : 0.4, 0.02)) continue;
          const fill = () => r() < 0.75; fill.r = r;
          pr.shelf(x, z, along ? Math.PI / 2 : 0, 0.9, range(r, 1.6, 2.2), fill);
        }
      }
      for (let k = 0; k < 4 + r() * 8; k++) {
        const w = range(r, 0.3, 0.7), d = range(r, 0.3, 0.6), h = range(r, 0.25, 0.6);
        const cx = range(r, I.x0 + 0.5, I.x1 - 0.5), cz = range(r, I.z0 + 0.5, I.z1 - 0.5);
        if (!claim(rm, cx, cz, Math.max(w, d), Math.max(w, d), 0.02)) continue;
        const yaw = (r() - 0.5) * 0.6;
        pr.crate(cx, cz, yaw, w, d, h);
        if (r() < 0.4) pr.crate(cx, cz, yaw + (r() - 0.5) * 0.5, w * 0.8, d * 0.8, h * 0.8, h);
      }
    } else if (prog === 'cabinets') {
      const s = sides[0];
      for (const [a, b] of freeSpans(rm, s)) for (let t = a + 0.3; t < b - 0.3; t += 0.5) {
        const at = againstWall(ctx, s, t, 0.47, 0.62);
        if (at) pr.cabinet(at[0], at[1], at[2], 3 + Math.floor(r() * 2));
      }
    } else if (prog === 'lockers') {
      const h = range(r, 1.7, 1.95);
      for (const s of sides.slice(0, 2)) for (const [a, b] of freeSpans(rm, s)) for (let t = a + 0.2; t < b - 0.2; t += 0.31) {
        const at = againstWall(ctx, s, t, 0.3, 0.45, 0.01);
        if (at) pr.locker(at[0], at[1], at[2], h);
      }
      const cx = (I.x0 + I.x1) / 2, cz = (I.z0 + I.z1) / 2;
      if (claim(rm, cx, cz, longX ? 2 : 0.4, longX ? 0.4 : 2)) pr.bench(cx, cz, longX ? 0 : Math.PI / 2, 2);
    } else if (prog === 'tv') {
      const s = sides[0], sp = freeSpans(rm, s)[0];
      if (sp) {
        const at = againstWall(ctx, s, (sp[0] + sp[1]) / 2, 0.6, 0.5, 0.15);
        if (at) {
          pr.tv(at[0], at[1], at[2]);
          const back = 2.2, cx = at[0] - Math.sin(at[2]) * back, cz = at[1] - Math.cos(at[2]) * back;
          if (claim(rm, cx, cz, 0.6, 0.6)) pr.waitChair(cx, cz, at[2] + Math.PI);
        }
      }
    } else if (prog === 'scatter') {
      for (let k = 0, n = 5 + Math.floor(r() * 12); k < n; k++) {
        const kind = pick(r, ['officeChair', 'waitChair', 'waitChair', 'cabinet', 'crate', 'table']);
        const cx = range(r, I.x0 + 0.8, I.x1 - 0.8), cz = range(r, I.z0 + 0.8, I.z1 - 0.8), yaw = r() * Math.PI * 2;
        if (!claim(rm, cx, cz, 0.9, 0.9)) continue;
        if (kind === 'crate') pr.crate(cx, cz, yaw, 0.5, 0.4, 0.4);
        else if (kind === 'table') pr.table(cx, cz, yaw, 1.0, 0.6);
        else pr[kind](cx, cz, yaw);
      }
    } else if (prog === 'roomInRoom') {
      roomInRoom(ctx);
    }
  }

  // A closed box room standing inside the room, one door, dark inside.
  function roomInRoom(ctx) {
    const { rm, r, box, pal, I } = ctx;
    const w = range(r, 2.4, 3.6), d = range(r, 2.4, 3.6), h = Math.min(rm.H - 0.3, range(r, 2.3, 2.7));
    const cx = range(r, I.x0 + w / 2 + 1.3, I.x1 - w / 2 - 1.3), cz = range(r, I.z0 + d / 2 + 1.3, I.z1 - d / 2 - 1.3);
    if (!fits(rm, cx - w / 2 - 0.9, cz - d / 2 - 0.9, cx + w / 2 + 0.9, cz + d / 2 + 0.9)) return;
    rm.keep.push({ x0: cx - w / 2 - 0.9, z0: cz - d / 2 - 0.9, x1: cx + w / 2 + 0.9, z1: cz + d / 2 + 0.9 });
    const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, t = 0.1;
    const m = r() < 0.5 ? pal.drywall : pal.wall;
    const wl = { mat: m, kind: 'wall', step: 0.5 };
    const da = cx - 0.46, db = cx + 0.46;
    box(x0, 0, z0, x1, h, z0 + t, wl);
    box(x0, 0, z1 - t, da, h, z1, wl); box(db, 0, z1 - t, x1, h, z1, wl); box(da, 2.05, z1 - t, db, h, z1, { ...wl, faces: LINTELF });
    box(x0, 0, z0 + t, x0 + t, h, z1 - t, wl); box(x1 - t, 0, z0 + t, x1, h, z1 - t, wl);
    box(x0, h, z0, x1, h + 0.08, z1, { ...wl, faces: ['py', 'ny'] });
    box(da - 0.07, 0, z1, da, 2.12, z1 + 0.02, { mat: pal.frame, kind: 'trim', phys: false, occl: false, step: 9 });
    box(db, 0, z1, db + 0.07, 2.12, z1 + 0.02, { mat: pal.frame, kind: 'trim', phys: false, occl: false, step: 9 });
    box(da - 0.07, 2.05, z1, db + 0.07, 2.12, z1 + 0.02, { mat: pal.frame, kind: 'trim', phys: false, occl: false, step: 9 });
    rm.odd = rm.odd || 'roomInRoom';
  }

  return program;
}
