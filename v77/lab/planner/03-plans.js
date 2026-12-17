// Cell grammar, connectivity, and anomaly budgets; uses site geometry and the shared pace.
import { T2, EPS, SIDES, OPP, hashInt, mkRng, q, clamp, range, pick, wpick, shuffle } from './01-util.js';

const SOFT = ['outlets', 'window', 'swallowed'];
const CLASSES = {
  section: ['stairCeiling', 'stepNowhere', 'well', 'soffit', 'shaft'],
  bay: ['doorDrywall', 'doorVoid', 'highDoor', 'tinyDoor', 'doubleDoor'],
  surreal: ['hangingChairs', 'ceilingProp', 'carpetWalls', 'inverted', 'shortPillars', 'balconyVoid'],
};

export function makePlans(G) {
  const { Arch, seed, site: { cellRect, cellDoors, siteOf, wingH, gridOf } } = G;

  // ---- plans ----------------------------------------------------------------------------------
  function plan(i, j, epoch) {
    const cell = cellRect(i, j), doors = cellDoors(i, j), site = siteOf(i, j);
    const r = mkRng(hashInt(i, j, epoch * 7919 + 13, seed));
    const P = { i, j, epoch, cell, doors, site, r, rooms: [], voids: [], decks: [], links: new Set(), uid: hashInt(i, j, epoch, seed ^ 0x9e37) };
    const f = frame(P);
    if (site.role === 'core') { P.type = 'lobby'; planLobby(P, f); }
    else if (site.role === 'spine') { P.type = site.stretch ? 'stretch' : 'spine'; if (site.stretch) planStretch(P, f); else planSpine(P, f); }
    else { P.type = P.grammar = site.grammar; planWing(P, f, site.grammar); }
    assignEdges(P);
    for (const rm of P.rooms) rm.role = rm.role || (rm.kind === 'corridor' ? 'corridor' : 'room');
    planAnomalies(P);
    if (i === 0 && j === 0 && epoch === 0) {
      // The spawn: in the largest ordinary room that does not read as a corridor (short side at
      // least 3.6 m, when there is one), 1.4 m in from one end, looking down its length.
      const roomy = (rm) => Math.min(rm.x1 - rm.x0, rm.z1 - rm.z0) >= 3.6;
      const best = P.rooms.filter((rm) => rm.role === 'room' && !rm.y0).sort((a, b) => roomy(b) - roomy(a) || area(b) - area(a))[0];
      const c = best || P.rooms.find((rm) => rm.kind === 'corridor' && !rm.y0 && !rm.stair) || P.rooms[0];
      const longX = c.x1 - c.x0 >= c.z1 - c.z0, m = Math.min(1.4, ((longX ? c.x1 - c.x0 : c.z1 - c.z0) - 2 * T2) / 2);
      P.spawn = longX
        ? { x: c.x0 + T2 + m, z: (c.z0 + c.z1) / 2, yaw: -Math.PI / 2, room: c }
        : { x: (c.x0 + c.x1) / 2, z: c.z0 + T2 + m, yaw: Math.PI, room: c };
    }
    return P;
  }
  const area = (rc) => (rc.x1 - rc.x0) * (rc.z1 - rc.z0);

  function addRoom(P, rc, H, kind = 'room') {
    const rm = {
      id: P.uid + ':' + P.rooms.length, n: P.rooms.length, x0: rc.x0, z0: rc.z0, x1: rc.x1, z1: rc.z1, H, y0: 0,
      kind, open: { N: [], S: [], W: [], E: [] }, keep: [], lamps: [], cellType: P.type,
    };
    P.rooms.push(rm);
    return rm;
  }
  // A merge portal between two rooms of one cell over [a, b] on A's side sA, as tall as the lower
  // of the two ceilings (absolute `top`, since the rooms may stand on different levels).
  function link(P, A, sA, Bm, a, b) {
    const op = { a, b, h: 0, top: Math.min(A.y0 + A.H, Bm.y0 + Bm.H), st: 'merge', leaf: null };
    A.open[sA].push(op); Bm.open[OPP[sA]].push(op);
    P.links.add(A.n + ':' + Bm.n); P.links.add(Bm.n + ':' + A.n);
  }
  // Floor level a room offers on one of its sides (a stair hall meets the spine at 0).
  const levelOf = (rm, side) => (rm.edgeY && rm.edgeY[side] !== undefined ? rm.edgeY[side] : rm.y0);
  const circ = (rm) => rm.kind === 'corridor' || rm.role === 'lobby';

  function cutOk(P, rc, cutX, s) {
    const { cell, doors } = P;
    const clash = (list) => list.some((d) => s > d.a - 0.4 && s < d.b + 0.4);
    if (cutX) {
      if (Math.abs(rc.z0 - cell.z0) < EPS && clash(doors.N)) return false;
      if (Math.abs(rc.z1 - cell.z1) < EPS && clash(doors.S)) return false;
    } else {
      if (Math.abs(rc.x0 - cell.x0) < EPS && clash(doors.W)) return false;
      if (Math.abs(rc.x1 - cell.x1) < EPS && clash(doors.E)) return false;
    }
    return true;
  }
  // o.cap: { n } splits left (bounds the room count, and so the lamps, of a cell).
  function bsp(P, rc, o, depth, out) {
    const r = P.r, w = rc.x1 - rc.x0, d = rc.z1 - rc.z0;
    if (depth >= o.maxDepth || w * d < o.minArea * (0.7 + 0.6 * r()) || (o.cap && o.cap.n <= 0)) { out.push(rc); return; }
    const canX = w >= 2 * o.minW, canZ = d >= 2 * o.minW;
    if (!canX && !canZ) { out.push(rc); return; }
    const cutX = canX && (!canZ || (w > d ? r() < 0.8 : r() < 0.2));
    const lo = (cutX ? rc.x0 : rc.z0) + o.minW, hi = (cutX ? rc.x1 : rc.z1) - o.minW;
    for (let t = 0; t < 10; t++) {
      const s = q(lo + (hi - lo) * (0.1 + 0.8 * r()), 0.05);
      if (s < lo - EPS || s > hi + EPS || !cutOk(P, rc, cutX, s)) continue;
      if (o.cap) o.cap.n--;
      if (cutX) { bsp(P, { ...rc, x1: s }, o, depth + 1, out); bsp(P, { ...rc, x0: s }, o, depth + 1, out); }
      else { bsp(P, { ...rc, z1: s }, o, depth + 1, out); bsp(P, { ...rc, z0: s }, o, depth + 1, out); }
      return;
    }
    out.push(rc);
  }
  // Cuts of [a, b] into runs min..max long, nudged off the doors of `edge` (which the cut lines hit).
  function cutRun(r, a, b, min, max, edge) {
    const out = [];
    let u = a;
    while (b - u > max) {
      let s = q(u + range(r, min, max), 0.05);
      for (let t = 0; t < 8 && edge.some((d) => s > d.a - 0.4 && s < d.b + 0.4); t++) s = q(s + 0.3, 0.05);
      if (b - s < min) break;
      out.push([u, s]); u = s;
    }
    out.push([u, b]);
    return out;
  }

  // u/v frame: u along the building's spine, v across it. The spine band lies in v, a finger in u.
  function frame(P) {
    const { cell, doors } = P;
    return P.site.spine.alongX
      ? { u0: cell.x0, u1: cell.x1, v0: cell.z0, v1: cell.z1, U0: doors.W, U1: doors.E, V0: doors.N, V1: doors.S,
        sU0: 'W', sU1: 'E', sV0: 'N', sV1: 'S', R: (a, b, c, d) => ({ x0: a, z0: c, x1: b, z1: d }) }
      : { u0: cell.z0, u1: cell.z1, v0: cell.x0, v1: cell.x1, U0: doors.N, U1: doors.S, V0: doors.W, V1: doors.E,
        sU0: 'N', sU1: 'S', sV0: 'W', sV1: 'E', R: (a, b, c, d) => ({ x0: c, z0: a, x1: d, z1: b }) };
  }

  // The core: a double-height hall on the spine, flanked along its sides by rooms of the building's
  // own height (branch passages carry the finger portals through them), with a mezzanine deck
  // along one flank wall, reached by a straight stair along the deck's front that turns onto it
  // over a landing.
  function planLobby(P, f) {
    const S = P.site, r = P.r, { a: la, b: lb } = S.lanes.lobby;
    const H = q(clamp(2 * S.section.baseCeil, 5.6, 8), 0.05);
    const rm = addRoom(P, f.R(f.u0, f.u1, la, lb), H);
    rm.role = 'lobby';
    flanks(P, f, rm, la, lb);
    connect(P);
    if (lb - la < 9 || f.u1 - f.u0 < 9) return;
    const yM = q(clamp(H / 2, 2.9, 3.6), 0.05), n = Math.ceil(yM / 0.18), L = n * 0.3, SW = 1.5, DD = 3, LAND = 1.2;
    const iu0 = f.u0 + T2, iu1 = f.u1 - T2;
    const sd = r() < 0.5 ? 0 : 1;
    // Openings in the deck's wall: the hall's own, and the cell edge's when there is no flank.
    const ops = rm.open[sd ? f.sV1 : f.sV0].concat(Math.abs((sd ? f.v1 : f.v0) - (sd ? lb : la)) < EPS ? (sd ? f.V1 : f.V0) : []);
    const lo = iu0 + 1 + LAND, hi = iu1 - 1 - LAND - L;
    if (hi < lo) return;
    // Treads preferably clear of the openings under the deck; where they cannot be, the strip under
    // the deck still leads round the stair into the hall.
    let s = q(lo + r() * (hi - lo), 0.05);
    for (let t = 0; t < 16; t++) {
      const c = q(lo + r() * (hi - lo), 0.05);
      if (ops.every((d) => c + L < d.a - 0.6 || c > d.b + 0.6)) { s = c; break; }
    }
    // v ranges measured from the deck's wall: deck [0, DD], stair [DD, DD + SW].
    const V = (a, b) => (sd ? [lb - b, lb - a] : [la + a, la + b]);
    const rect = (u0, u1, a, b) => { const [p, qq] = V(a, b); return f.R(u0, u1, p, qq); };
    const deck = rect(iu0, iu1, T2, DD);
    const treads = [];
    for (let k = 1; k <= n; k++) treads.push({ ...rect(s + (k - 1) * 0.3, s + k * 0.3, DD, DD + SW), top: q(k * yM / n, 0.001) });
    rm.mezz = {
      yM, deck, treads, front: sd ? 'nv' : 'pv', alongX: S.spine.alongX,
      landing: rect(s + L, s + L + LAND, DD, DD + SW),
      rails: [rect(iu0, s + L, DD - 0.06, DD), rect(s + L + LAND, iu1, DD - 0.06, DD)],
    };
    rm.keep.push(deck, rect(s - LAND - 0.3, s + L + LAND + 0.3, DD, DD + SW + 0.3));
    P.decks.push({ ...deck, y: yM, side: sd ? f.sV1 : f.sV0 });
  }

  // A spine cell: the corridor on the building's spine lane, flanked by side rooms.
  function planSpine(P, f) {
    const S = P.site, { a: sa, b: sb } = S.lanes.spine;
    const band = addRoom(P, f.R(f.u0, f.u1, sa, sb), S.spineH, 'corridor');
    band.spine = true;
    flanks(P, f, band, sa, sb);
    connect(P);
  }
  // The strips beside a spine band [a, b] (v): side rooms 3-6 m wide, and toward each finger
  // portal a branch passage open to the band.
  function flanks(P, f, band, a, b) {
    const S = P.site, r = P.r, { a: fa, b: fb } = S.lanes.finger;
    for (const [v0, v1, edge, sd] of [[f.v0, a, f.V0, f.sV0], [b, f.v1, f.V1, f.sV1]]) {
      if (v1 - v0 < 1) continue;
      const branch = edge.some((d) => d.tier === 'finger');
      if (branch) link(P, band, sd, addRoom(P, f.R(fa, fb, v0, v1), S.fingerH, 'corridor'), fa, fb);
      for (const [u0, u1] of branch ? [[f.u0, fa], [fb, f.u1]] : [[f.u0, f.u1]]) {
        for (const [c0, c1] of cutRun(r, u0, u1, 3, 6, edge)) addRoom(P, f.R(c0, c1, v0, v1), S.roomH);
      }
    }
  }

  // A set-piece spine: the corridor alone, periodic, longer inside than out (the world hands the
  // walker back D metres each time the middle is crossed, n times).
  function planStretch(P, f) {
    const S = P.site, { a: v0, b: v1 } = S.lanes.spine, len = f.u1 - f.u0, p = 2.4;
    const band = addRoom(P, f.R(f.u0, f.u1, v0, v1), S.spineH, 'corridor');
    band.spine = true;
    band.stretch = { axis: S.spine.alongX ? 'x' : 'z', m: q((f.u0 + f.u1) / 2, 0.05), p, D: len >= 32 ? 2 * p : p, v0, v1, n: 2 + Math.floor(P.r() * 4) };
  }

  // A wing: the finger corridor edge to edge on its lane, rooms on both sides on the wing's room
  // grid (gridOf; the maze partitions itself), all on the wing's datum; the cell holding the
  // group's stair starts its finger with a stair hall (a landing at 0 by the portal, then treads
  // to the datum). Rooms against another building are service rooms, unless they run on into
  // the next cell of their own.
  function planWing(P, f, g) {
    const S = P.site, r = P.r, { a: fa, b: fb } = S.lanes.finger, d = S.datum;
    const hall = g === 'open', Hh = wingH(S), Hf = hall ? Hh : S.fingerH;
    const fingers = [];
    if (S.stairSide) {
      const n = Math.round(Math.abs(d) / 0.18), Ls = 1.2 + n * 0.3, atV0 = S.stairSide === f.sV0;
      const [s0, s1] = atV0 ? [f.v0, f.v0 + Ls] : [f.v1 - Ls, f.v1];
      const st = addRoom(P, f.R(fa, fb, s0, s1), q(Hf + Math.abs(d), 0.01), 'corridor');
      st.y0 = Math.min(0, d);
      st.edgeY = { [S.stairSide]: 0 };
      const ax = S.spine.alongX;
      st.stair = { n, d, axis: ax ? 'z' : 'x', from: atV0 ? f.v0 : f.v1, dir: atV0 ? 1 : -1 };
      const rest = addRoom(P, f.R(fa, fb, atV0 ? s1 : f.v0, atV0 ? f.v1 : s0), Hf, 'corridor');
      rest.y0 = d;
      link(P, st, atV0 ? f.sV1 : f.sV0, rest, fa, fb);
      fingers.push(rest);
    } else {
      const fr = addRoom(P, f.R(fa, fb, f.v0, f.v1), Hf, 'corridor');
      fr.y0 = d;
      fingers.push(fr);
    }
    const nb = { N: [P.i, P.j - 1], S: [P.i, P.j + 1], W: [P.i - 1, P.j], E: [P.i + 1, P.j] };
    const boundary = SIDES.filter((s) => siteOf(...nb[s]).cluster.id !== S.cluster.id);
    const LINE = { N: 'z0', S: 'z1', W: 'x0', E: 'x1' };
    const onEdge = (rc, s) => Math.abs(rc[LINE[s]] - P.cell[LINE[s]]) < EPS;
    const runsOn = (rc) => SIDES.some((s) => onEdge(rc, s) && P.doors[s].some((dd) => dd.tier === 'bay'
      && Math.min(dd.b, s === 'N' || s === 'S' ? rc.x1 : rc.z1) - Math.max(dd.a, s === 'N' || s === 'S' ? rc.x0 : rc.z0) > 0.05));
    const grid = gridOf(S);
    [[f.u0, fa, f.sU1], [fb, f.u1, f.sU0]].forEach(([a, b, toFinger], k) => {
      const rects = [];
      if (grid) for (const [r0, r1] of grid.strips[k]) for (const [b0, b1] of grid.bays) rects.push(f.R(r0, r1, b0, b1));
      else bsp(P, f.R(a, b, f.v0, f.v1), { minArea: range(r, 5, 10), maxDepth: 7, minW: 1.7, cap: { n: 39 } }, 0, rects);
      for (const rc of rects) {
        const service = !hall && boundary.some((s) => onEdge(rc, s)) && !runsOn(rc);
        const rm = addRoom(P, rc, service ? 2.2 : Hh);
        rm.y0 = d;
        if (service) rm.role = 'service';
        if (hall) {
          rm.hall = true;
          for (const fr of fingers) {
            const ax = S.spine.alongX, lo = Math.max(ax ? rm.z0 : rm.x0, ax ? fr.z0 : fr.x0), hi = Math.min(ax ? rm.z1 : rm.x1, ax ? fr.z1 : fr.x1);
            if (hi - lo > 0.5) link(P, rm, toFinger, fr, lo, hi);
          }
        }
      }
    });
    connect(P);
  }

  // Internal openings, circulation first: every room onto an adjacent corridor, then a spanning
  // tree for the rest, then extras. Never between rooms on different levels, never into a stair.
  function connect(P) {
    const r = P.r, rooms = P.rooms.filter((rm) => !rm.stair), adj = [];
    for (let a = 0; a < rooms.length; a++) for (let b = a + 1; b < rooms.length; b++) {
      const A = rooms[a], B = rooms[b];
      if (A.y0 !== B.y0 || (circ(A) && circ(B)) || P.links.has(A.n + ':' + B.n)) continue;
      for (const [p, qq] of [[A, B], [B, A]]) {
        if (Math.abs(p.x1 - qq.x0) < EPS) {
          const lo = Math.max(p.z0, qq.z0), hi = Math.min(p.z1, qq.z1);
          if (hi - lo >= 1.2) adj.push({ A: p, B: qq, sa: 'E', sb: 'W', lo, hi });
        }
        if (Math.abs(p.z1 - qq.z0) < EPS) {
          const lo = Math.max(p.x0, qq.x0), hi = Math.min(p.x1, qq.x1);
          if (hi - lo >= 1.2) adj.push({ A: p, B: qq, sa: 'S', sb: 'N', lo, hi });
        }
      }
    }
    const par = P.rooms.map((_, k) => k);
    const find = (k) => (par[k] === k ? k : (par[k] = find(par[k])));
    const join = (A, B) => { par[find(A.n)] = find(B.n); };
    for (const l of P.links) { const [a, b] = l.split(':'); join(P.rooms[a], P.rooms[b]); }
    for (const rm of rooms) {
      if (circ(rm)) continue;
      let best = null;
      for (const e of adj) if ((e.A === rm && circ(e.B)) || (e.B === rm && circ(e.A))) if (!best || e.hi - e.lo > best.hi - best.lo) best = e;
      if (best && opening(P, best, true)) { join(best.A, best.B); best.used = true; }
    }
    shuffle(r, adj);
    adj.sort((p, qq) => (qq.hi - qq.lo >= 1.7) - (p.hi - p.lo >= 1.7));
    for (const e of adj) {
      if (e.used) continue;
      const tree = find(e.A.n) !== find(e.B.n);
      if (!tree && r() > Arch.CIRCULATION.room.extra) continue;
      if (opening(P, e, tree) && tree) join(e.A, e.B);
    }
  }
  function opening(P, e, tree) {
    const r = P.r, len = e.hi - e.lo, Hmin = Math.min(e.A.H, e.B.H);
    const toCorr = circ(e.A) || circ(e.B);
    let st = toCorr ? wpick(r, [[75, 'door'], [25, 'open']]) : wpick(r, [[55, 'door'], [33, 'open'], [len > 4.5 ? 12 : 0, 'wide']]);
    let w = st === 'door' ? 0.92 : st === 'open' ? q(range(r, 1.1, Math.max(1.1, Math.min(2.2, len - 0.8))), 0.05) : q(Math.min(len - 0.8, range(r, 2.5, 5)), 0.05);
    if (len < w + 0.7) { w = q(len - 0.4, 0.05); if (w < 0.8) return false; st = w < 1.05 ? 'door' : 'open'; }
    const slack = Math.max(0, len - w - 0.7);
    const a = q(e.lo + (len - w - slack) / 2 + r() * slack, 0.05);
    const h = Math.min(st === 'door' ? 2.05 : q(range(r, 2.1, 2.5), 0.05), Hmin - 0.05);
    const shut = !tree && st === 'door' && r() < 0.3;
    const op = { a, b: a + w, h, st, leaf: st === 'door' && (shut || r() < 0.55) ? { owner: r() < 0.5 ? e.A.id : e.B.id, hinge: r() < 0.5 ? 0 : 1, ang: shut ? range(r, 1.5, 5) : range(r, 84, 100) } : null };
    if (!tree && !shut && r() < 0.35) op.seal = P.uid + ':s' + e.A.n + '-' + e.B.n;
    e.A.open[e.sa].push(op); e.B.open[e.sb].push(op);
    return true;
  }

  // Edge openings onto room sides lying on the cell boundary at the opening's level; what lands on
  // nothing is a void. Portals (merges) take the full span, so corridors run on without a wall.
  function assignEdges(P) {
    const { cell, doors, rooms } = P;
    const line = { N: cell.z0, S: cell.z1, W: cell.x0, E: cell.x1 };
    const coord = { N: 'z0', S: 'z1', W: 'x0', E: 'x1' };
    for (const side of SIDES) {
      const along = side === 'N' || side === 'S';
      const ownSide = side === 'E' || side === 'S' ? 0 : 1;
      for (const d of doors[side]) {
        const merge = d.st === 'merge', pad = merge ? 0 : 0.1, covered = [];
        for (const rm of rooms) {
          if (Math.abs(rm[coord[side]] - line[side]) > EPS || Math.abs(levelOf(rm, side) - d.lvl) > EPS) continue;
          const lo = along ? rm.x0 : rm.z0, hi = along ? rm.x1 : rm.z1;
          const a = Math.max(d.a, lo + pad), b = Math.min(d.b, hi - pad);
          if (b - a < (merge ? 0.05 : 0.55)) continue;
          const full = a === d.a && b === d.b;
          rm.open[side].push({
            a, b, h: Math.min(d.h + d.lvl - rm.y0, merge ? rm.H : rm.H - 0.05), st: d.st, edge: true, tier: d.tier,
            leaf: d.leaf && full && d.leaf.side === ownSide ? { owner: rm.id, hinge: d.leaf.hinge, ang: d.leaf.ang } : null,
            seal: d.seal && full ? d.key : null,
          });
          covered.push([a, b]);
        }
        covered.sort((p, qq) => p[0] - qq[0]);
        let cur = d.a;
        for (const [a, b] of covered) { if (a - cur > 0.05) P.voids.push({ side, a: cur, b: a, h: d.h, y: d.lvl }); cur = Math.max(cur, b); }
        if (d.b - cur > 0.05) P.voids.push({ side, a: cur, b: d.b, h: d.h, y: d.lvl });
      }
    }
  }

  // Strangeness, budgeted per cell by depth band: soft (at most 2, each room rolling), structural
  // (at most 1, from the band's classes, more likely with each epoch); none in quiet buildings.
  function planAnomalies(P) {
    const S = P.site, pace = Arch.pace(S.depth);
    const r = mkRng(hashInt(P.i, P.j, P.epoch * 131 + 17, seed ^ 0xa70));
    P.oddOk = r() < pace.rate;                       // the cell may hold odd furniture
    if (S.quiet) return;
    const cand = shuffle(r, P.rooms.filter((rm) => rm.role !== 'lobby' && !rm.stair && !rm.stretch));
    let soft = 0;
    for (const rm of cand) if (soft < 2 && r() < (pace.soft || 0.12)) { rm.softAnom = pick(r, SOFT); soft++; }
    if (pace.classes.length && cand.length && r() < Arch.structuralChance(S.depth, P.epoch)) {
      const rooms = cand.filter((rm) => rm.kind === 'room');
      pick(r, rooms.length ? rooms : cand).hardAnom = pick(r, CLASSES[pick(r, pace.classes)]);
    }
  }

  return { plan, area };
}
