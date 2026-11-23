// Build cell shells, then light and furnish them using the plan, finishes, and content layers.
import { T2, DEG, SIDES, hashInt, mkRng, q, range, addOdd } from './01-util.js';
import { makeAnomalies } from './11-anomalies.js';

export function makeRooms(G) {
  const { seed, WALLF, LINTELF, plans: { area }, finishes: { roomPalette }, lightRoom, architecture, program } = G;
  const anomalies = makeAnomalies(G, frontRect, leaf);

  // ---- building -------------------------------------------------------------------------------
  function buildCell(P, B) {
    for (const rm of P.rooms) buildRoom(P, rm, mkRng(hashInt(P.uid, rm.n, 3, seed)), B);
    buildVoids(P, B);
  }

  function buildRoom(P, rm, r, B) {
    const y0 = rm.y0;   // the room's floor level: every box and lamp stands on it
    const box = (x0, ya, z0, x1, yb, z1, o = {}) => B.box(x0, ya + y0, z0, x1, yb + y0, z1, o, rm.id, !!rm.stretch);
    const pal = rm.pal = roomPalette(P, rm);
    const { x0, z0, x1, z1, H } = rm;
    const I = rm.in = { x0: x0 + T2, z0: z0 + T2, x1: x1 - T2, z1: z1 - T2 };
    rm.big = area(rm) > 70;
    const fstep = area(rm) > 60 ? 0.75 : 0.5;

    // Keep-outs in front of every opening.
    for (const s of SIDES) for (const op of rm.open[s]) rm.keep.push(frontRect(rm, s, op.a - 0.3, op.b + 0.3, 1.4));
    if (P.spawn && P.spawn.room === rm) rm.keep.push({ x0: P.spawn.x - 1.3, z0: P.spawn.z - 1.3, x1: P.spawn.x + 1.3, z1: P.spawn.z + 1.3 });

    // A shaft into the dark (structural) is decided before the ceiling is built.
    let hole = null;
    if (rm.hardAnom === 'shaft' && rm.kind === 'room' && I.x1 - I.x0 > 4 && I.z1 - I.z0 > 4) {
      const w = range(r, 1.2, 2.4), d = range(r, 1.2, 2.4), cx = range(r, I.x0 + 1 + w / 2, I.x1 - 1 - w / 2), cz = range(r, I.z0 + 1 + d / 2, I.z1 - 1 - d / 2);
      hole = { x0: q(cx - w / 2, 0.05), z0: q(cz - d / 2, 0.05), x1: q(cx + w / 2, 0.05), z1: q(cz + d / 2, 0.05) };
    }

    // ---- shell ----
    walls(rm, box, pal, B);
    box(x0, -0.1, z0, x1, 0, z1, { mat: pal.floor, kind: 'floor', faces: ['py'], phys: false, step: fstep });
    if (!hole) box(x0, H, z0, x1, H + 0.1, z1, { mat: pal.ceil, kind: 'ceil', faces: ['ny'], phys: false, step: fstep });
    else {
      const c = { mat: pal.ceil, kind: 'ceil', faces: ['ny'], phys: false, step: fstep };
      box(x0, H, z0, x1, H + 0.1, hole.z0, c); box(x0, H, hole.z1, x1, H + 0.1, z1, c);
      box(x0, H, hole.z0, hole.x0, H + 0.1, hole.z1, c); box(hole.x1, H, hole.z0, x1, H + 0.1, hole.z1, c);
      const top = H + range(r, 5, 9), sw = { mat: pal.wall, kind: 'wall', phys: false, step: 0.75 };
      box(hole.x0 - 0.1, H, hole.z0, hole.x0, top, hole.z1, { ...sw, faces: ['px'] });
      box(hole.x1, H, hole.z0, hole.x1 + 0.1, top, hole.z1, { ...sw, faces: ['nx'] });
      box(hole.x0, H, hole.z0 - 0.1, hole.x1, top, hole.z0, { ...sw, faces: ['pz'] });
      box(hole.x0, H, hole.z1, hole.x1, top, hole.z1 + 0.1, { ...sw, faces: ['nz'] });
      box(hole.x0, top, hole.z0, hole.x1, top + 0.1, hole.z1, { mat: pal.black, kind: 'ceil', faces: ['ny'], phys: false, step: 2 });
      addOdd(rm, 'shaft');
    }
    if (rm.stair) stairHall(rm, box, pal);
    if (rm.mezz) mezzanine(rm, box, pal);

    // ---- light ----
    lightRoom(P, rm, r, B, hole);

    // ---- contents ----
    if (rm.stretch || rm.stair) return;
    const ctx = { P, rm, r, B, box, pal, I };
    architecture(ctx);
    program(ctx);
    anomalies(ctx);
  }

  // Full-width treads between the spine's level (0) and the wing's datum along the finger, from
  // the portal edge; below 0 a solid landing at 0 comes first. A pale nosing marks every tread,
  // so the change of level reads from the landing.
  function stairHall(rm, box, pal) {
    const { n, d, axis, from, dir } = rm.stair, I = rm.in, y0 = rm.y0;
    const span = (t0, t1) => { const p = from + dir * t0, qq = from + dir * t1; return [Math.min(p, qq), Math.max(p, qq)]; };
    const across = (a, b, ya, yb, x0, x1, o) => (axis === 'z' ? box(x0, ya, a, x1, yb, b, o) : box(a, ya, x0, b, yb, x1, o));
    const trim = { mat: pal.trim, kind: 'trim', phys: false, occl: false, ao: false, step: 9 };
    const lo = axis === 'z' ? I.x0 : I.z0, hi = axis === 'z' ? I.x1 : I.z1;
    const seg = (t0, t1, top) => {
      const [a, b] = span(t0, t1);
      if (top - y0 > 1e-3) across(a, b, 0, top - y0, lo, hi, { mat: pal.floor, kind: 'step', step: 0.5 });
      const [na, nb] = d > 0 ? span(t0, t0 + 0.04) : span(t1 - 0.04, t1);
      across(na, nb, top - y0, top - y0 + 0.004, lo, hi, trim);
    };
    if (d < 0) seg(0, 1.2, 0);
    for (let k = 1; k <= n; k++) seg(1.2 + (k - 1) * 0.3, 1.2 + k * 0.3, d * k / n);
  }

  // The lobby's mezzanine: a 0.3 m deck slab, its landing, the treads up to it, and a solid 1 m
  // balustrade on the deck's open edge except where the landing meets it.
  function mezzanine(rm, box, pal) {
    const M = rm.mezz, y = M.yM, front = (M.front === 'pv' ? 'p' : 'n') + (M.alongX ? 'z' : 'x');
    const sides = M.alongX ? ['px', 'nx'] : ['pz', 'nz'];
    const slab = (R, faces) => {
      box(R.x0, y - 0.3, R.z0, R.x1, y, R.z1, { mat: pal.floor, kind: 'step', faces: ['py'], step: 0.75 });
      box(R.x0, y - 0.3, R.z0, R.x1, y - 0.29, R.z1, { mat: pal.ceil, kind: 'ceil', faces: ['ny'], phys: false, step: 0.75 });
      box(R.x0, y - 0.3, R.z0, R.x1, y, R.z1, { mat: pal.wall, kind: 'wall', faces, phys: false, ray: false, step: 0.5 });
    };
    slab(M.deck, [front]);
    slab(M.landing, [front, ...sides]);
    for (const R of M.rails) if (Math.min(R.x1 - R.x0, R.z1 - R.z0) > 0 && Math.max(R.x1 - R.x0, R.z1 - R.z0) > 0.05) box(R.x0, y, R.z0, R.x1, y + 1.0, R.z1, { mat: pal.wall, kind: 'wall', step: 0.5 });
    for (const t of M.treads) box(t.x0, 0, t.z0, t.x1, t.top, t.z1, { mat: pal.floor, kind: 'step', step: 0.5 });
  }

  // Rect in front of an opening span on side s, depth d into the room.
  function frontRect(rm, s, a, b, d) {
    if (s === 'N') return { x0: a, z0: rm.z0, x1: b, z1: rm.z0 + T2 + d };
    if (s === 'S') return { x0: a, z0: rm.z1 - T2 - d, x1: b, z1: rm.z1 };
    if (s === 'W') return { x0: rm.x0, z0: a, x1: rm.x0 + T2 + d, z1: b };
    return { x0: rm.x1 - T2 - d, z0: a, x1: rm.x1, z1: b };
  }

  // Half-slab walls on the room's own side, openings cut, lintels to its own height.
  function walls(rm, box, pal, B) {
    const { x0, z0, x1, z1, H } = rm;
    const wallBox = (s, a, b, y0, y1, o) => {
      if (s === 'N') return box(a, y0, z0, b, y1, z0 + T2, o);
      if (s === 'S') return box(a, y0, z1 - T2, b, y1, z1, o);
      if (s === 'W') return box(x0, y0, a, x0 + T2, y1, b, o);
      return box(x1 - T2, y0, a, x1, y1, b, o);
    };
    // Thin box proud of the interior face (trim, frames), depth dd.
    const faceBox = (s, a, b, y0, y1, dd, o) => {
      if (s === 'N') return box(a, y0, z0 + T2, b, y1, z0 + T2 + dd, o);
      if (s === 'S') return box(a, y0, z1 - T2 - dd, b, y1, z1 - T2, o);
      if (s === 'W') return box(x0 + T2, y0, a, x0 + T2 + dd, y1, b, o);
      return box(x1 - T2 - dd, y0, a, x1 - T2, y1, b, o);
    };
    rm.faceBox = faceBox; rm.wallBox = wallBox;
    const trim = { mat: pal.trim, kind: 'trim', phys: false, occl: false, ao: false, step: 9 };
    const frame = { mat: pal.frame, kind: 'trim', phys: false, occl: false, ao: false, step: 9 };
    const skirtH = pal.odd === 'carpetWalls' ? 0 : 0.08 + 0.04 * ((rm.n * 7) % 3);
    for (const s of ['N', 'S', 'W', 'E']) {
      const along = s === 'N' || s === 'S';
      const lo = along ? x0 : z0 + T2, hi = along ? x1 : z1 - T2;
      const ilo = along ? x0 + T2 : z0 + T2, ihi = along ? x1 - T2 : z1 - T2;
      // An internal merge between rooms on different levels carries its absolute top.
      const ops = rm.open[s].map((op) => ({ ...op, h: op.top !== undefined ? op.top - rm.y0 : op.h, a: Math.max(op.a, lo), b: Math.min(op.b, hi), src: op }))
        .filter((op) => op.b - op.a > 0.05).sort((p, qq) => p.a - qq.a);
      const piece = (a, b, y0, y1) => {
        if (b - a < 1e-3) return;
        const faces = y0 > 0 ? LINTELF : WALLF;
        if (pal.wain && y0 === 0 && y1 > pal.dado) {
          wallBox(s, a, b, 0, pal.dado, { mat: pal.wain, kind: 'wall', faces: WALLF });
          wallBox(s, a, b, pal.dado, y1, { mat: pal.wall, kind: 'wall', faces: WALLF });
        } else wallBox(s, a, b, y0, y1, { mat: pal.wall, kind: 'wall', faces });
        if (y0 === 0) {
          const p = Math.max(a, ilo), qq = Math.min(b, ihi);
          if (qq - p > 0.05) {
            if (skirtH) faceBox(s, p, qq, 0, skirtH, 0.012, trim);
            if (pal.wain) faceBox(s, p, qq, pal.dado - 0.02, pal.dado + 0.03, 0.016, trim);
          }
        }
      };
      let cur = lo;
      for (const op of ops) {
        if (op.a > cur) piece(cur, op.a, 0, H);
        if (op.h < H - 1e-3) piece(op.a, op.b, op.h, H);
        if (op.src.seal) {
          const tg = B.toggle(op.src.seal);
          wallBox(s, op.a, op.b, 0, op.h, { mat: pal.wall, kind: 'wall', faces: WALLF, tog: tg, occl: false });
          if (!rm.seals) rm.seals = [];
          rm.seals.push({ tg, s, a: op.a, b: op.b });
        }
        if (op.st === 'door' || op.st === 'low') {
          const fw = 0.07, h = op.h;
          if (op.a - fw >= ilo) faceBox(s, op.a - fw, op.a, 0, h + fw, 0.022, frame);
          if (op.b + fw <= ihi) faceBox(s, op.b, op.b + fw, 0, h + fw, 0.022, frame);
          if (h + fw < H) faceBox(s, Math.max(ilo, op.a - fw), Math.min(ihi, op.b + fw), h, h + fw, 0.022, frame);
        }
        if (op.src.leaf && op.src.leaf.owner === rm.id) leaf(rm, s, op.a, op.b, op.h, op.src.leaf, box, pal);
        cur = Math.max(cur, op.b);
      }
      if (hi > cur) piece(cur, hi, 0, H);
    }
  }

  // A door leaf hinged in the opening [a, b] on side s, swung `ang` degrees into the room.
  function leaf(rm, s, a, b, h, L, box, pal, o = {}) {
    const into = s === 'N' || s === 'W' ? 1 : -1, alongX = s === 'N' || s === 'S';
    const f = s === 'N' ? rm.z0 + T2 : s === 'S' ? rm.z1 - T2 : s === 'W' ? rm.x0 + T2 : rm.x1 - T2;
    const hingeA = L.hinge === 0;
    const sgn = (alongX ? -1 : 1) * into * (hingeA ? 1 : -1);
    const yaw = sgn * L.ang * DEG;
    const ph = hingeA ? a + 0.02 : b - 0.02, pn = f - into * 0.025;
    const rot = alongX ? { yaw, px: ph, pz: pn } : { yaw, px: pn, pz: ph };
    const y0 = o.y0 || 0;
    const n0 = f - into * 0.045, n1 = f - into * 0.005;
    const hx = hingeA ? b - 0.1 : a + 0.1;
    const parts = [
      [a + 0.02, b - 0.02, y0 + 0.01, y0 + h - 0.02, n0, n1, pal.door, 0.6],
      [hx - 0.03, hx + 0.03, y0 + 0.97, y0 + 1.02, n1, n1 + into * 0.07, pal.metal, 9],
      [hx - 0.03, hx + 0.03, y0 + 0.97, y0 + 1.02, n0 - into * 0.07, n0, pal.metal, 9],
    ];
    parts.forEach(([p0, p1, yy0, yy1, m0, m1, mat, step], k) => {
      const opts = { mat, kind: 'prop', rot, step, occl: k === 0, phys: k === 0 && o.phys !== false };
      if (alongX) box(p0, yy0, m0, p1, yy1, m1, opts); else box(m0, yy0, p0, m1, yy1, p1, opts);
    });
  }

  function buildVoids(P, B) {
    const { cell } = P;
    const black = B.mat({ color: [0.002, 0.002, 0.002] });
    const bl = { mat: black, kind: 'wall', step: 2, room: P.uid + ':void' };
    for (const v of P.voids) {
      const inward = v.side === 'N' || v.side === 'W' ? 1 : -1;
      const ln = v.side === 'N' ? cell.z0 : v.side === 'S' ? cell.z1 : v.side === 'W' ? cell.x0 : cell.x1;
      const along = v.side === 'N' || v.side === 'S';
      const mid = (v.a + v.b) / 2, probe = ln + inward * 0.4;
      const inside = P.rooms.some((rm) => (along ? mid > rm.x0 && mid < rm.x1 && probe > rm.z0 && probe < rm.z1 : mid > rm.z0 && mid < rm.z1 && probe > rm.x0 && probe < rm.x1));
      if (inside) continue;
      const dep = 1.6, hh = v.h + 0.3, y = v.y || 0;
      const bx = (n0, n1, a, b, y0, y1, o) => {
        const p = ln + inward * n0, qq = ln + inward * n1;
        if (along) B.box(a, y + y0, Math.min(p, qq), b, y + y1, Math.max(p, qq), { ...bl, ...o });
        else B.box(Math.min(p, qq), y + y0, a, Math.max(p, qq), y + y1, b, { ...bl, ...o });
      };
      bx(dep, dep + 0.1, v.a - 0.3, v.b + 0.3, 0, hh);
      bx(0, dep, v.a - 0.1, v.a, 0, hh);
      bx(0, dep, v.b, v.b + 0.1, 0, hh);
      bx(0, dep, v.a, v.b, -0.1, 0, { faces: ['py'], phys: false });
      bx(0, dep, v.a, v.b, hh, hh + 0.1, { faces: ['ny'], phys: false });
    }
  }

  return buildCell;
}
