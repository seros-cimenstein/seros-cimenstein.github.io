// Place and pace lamp circuits; uses the zone, building finishes, and prepared room geometry.
import { hashInt, clamp, range } from './01-util.js';

export function makeLights(G) {
  const { Arch, seed, finishes: { lookOf } } = G;

  // Light by group: the rooms on one side of one column (row) of a building share a condition
  // (paced by depth, halved in quiet buildings) and a circuit; lobbies, stretches, stair halls
  // and the spawn room are always lit. Lamps sit on world-aligned lines at the zone's pitch, so
  // rows and grids run on across portals: the spine hangs a row of long panels at the pitch,
  // fingers (and branches, stair halls) a sparser row of small squares at twice the pitch, rooms
  // and halls a grid.
  function lightRoom(P, rm, r, B, hole) {
    const S = P.site, Z = Arch.ZONE[S.zone], I = rm.in, W = I.x1 - I.x0, D = I.z1 - I.z0, H = rm.H, longX = W >= D;
    const pal = rm.pal, pitch = Z.light.pitch, ax = S.spine.alongX;
    const style = rm.stretch ? 'stretch' : rm.kind === 'corridor' ? 'row' : 'grid';
    const side = S.role === 'wing' ? S.side : rm.spine || rm.role === 'lobby' ? 2
      : ((ax ? rm.z0 + rm.z1 : rm.x0 + rm.x1) < S.lanes.spine.a + S.lanes.spine.b ? 0 : 1);
    const group = hashInt(S.cluster.h, S.along, side, seed);
    let cond = 'good';
    if (rm.role !== 'lobby' && !rm.stretch && !rm.stair && !(P.spawn && P.spawn.room === rm)) {
      const pace = Arch.pace(S.depth), k = S.quiet ? 0.5 : 1, g = group % 100;
      cond = g < (pace.dead + Z.deadAdd) * k ? 'dead' : g < (pace.dim + Z.dimAdd) * k ? (g & 1 ? 'dying' : 'worn') : 'good';
      if (cond === 'dead' && rm.spine) cond = 'worn';   // the building's main lane keeps a working circuit
    }
    const finger = rm.kind === 'corridor' && !rm.spine, rp = finger ? 2 * pitch : pitch;
    let [pw, pd] = finger ? [0.6, 0.6] : rm.kind === 'corridor' ? [0.6, 1.2] : lookOf(S).panel;
    if (longX) [pw, pd] = [pd, pw];
    const area0 = pw * pd;
    const baseI = (area0 >= 1.4 ? 7 : area0 >= 0.7 ? 4.2 : area0 >= 0.3 ? 2.4 : 1.6) * clamp((H / 2.5) ** 2, 0.8, 16) * range(r, 0.85, 1.15);
    const R = rm.stretch ? 6.5 : 7 + 2 * H;
    const circuit = group % 4;
    const pts = [];
    // World-aligned positions along [u0, u1] at pitch p, or the middle when none fit.
    const line = (u0, u1, p, m) => { const out = []; for (let k = Math.ceil((u0 + m) / p - 0.5); k * p + p / 2 <= u1 - m; k++) out.push(k * p + p / 2); return out; };
    const row = (u0, u1) => line(u0, u1, rp, 0.3);
    const grid = (u0, u1) => { const out = line(u0, u1, pitch, 0.45); return out.length ? out : [(u0 + u1) / 2]; };
    if (style === 'grid') {
      for (const x of grid(I.x0, I.x1)) for (const z of grid(I.z0, I.z1)) pts.push([x, z, H]);
    } else if (style === 'row') {
      const c = longX ? (I.z0 + I.z1) / 2 : (I.x0 + I.x1) / 2;
      for (const u of row(longX ? I.x0 : I.z0, longX ? I.x1 : I.z1)) pts.push(longX ? [u, c, H] : [c, u, H]);
      if (!pts.length) pts.push([(I.x0 + I.x1) / 2, (I.z0 + I.z1) / 2, H]);
    } else {
      const st = rm.stretch, sx = st.axis === 'x';
      const u0 = sx ? rm.x0 : rm.z0, u1 = sx ? rm.x1 : rm.z1, vc = (st.v0 + st.v1) / 2;
      for (let k = Math.ceil((u0 + 1.2 - st.m) / st.p - 0.5); st.m + (k + 0.5) * st.p < u1 - 1.2; k++) {
        const u = st.m + (k + 0.5) * st.p;
        pts.push(sx ? [u, vc, H] : [vc, u, H]);
      }
    }
    if (rm.mezz) {
      // A row under the deck, hung from its underside.
      const Dk = rm.mezz.deck, dx = Dk.x1 - Dk.x0 >= Dk.z1 - Dk.z0, c = dx ? (Dk.z0 + Dk.z1) / 2 : (Dk.x0 + Dk.x1) / 2;
      for (const u of row(dx ? Dk.x0 : Dk.z0, dx ? Dk.x1 : Dk.z1)) pts.push(dx ? [u, c, rm.mezz.yM - 0.3] : [c, u, rm.mezz.yM - 0.3]);
    }
    for (const [x, z, h] of pts) {
      if (hole && x > hole.x0 - 0.4 && x < hole.x1 + 0.4 && z > hole.z0 - 0.4 && z < hole.z1 + 0.4) continue;
      let mode = 'on', base = range(r, 0.88, 1);
      const u = r();
      if (cond === 'worn') { if (u < 0.1) mode = 'off'; else if (u < 0.2) { mode = 'bad'; base = 0.6; } }
      else if (cond === 'dying') { if (u < 0.3) mode = 'off'; else if (u < 0.55) { mode = 'bad'; base = 0.5; } else base = range(r, 0.55, 0.8); }
      else if (cond === 'dead') { mode = u < 0.12 ? 'bad' : 'off'; base = 0.4; }
      else if (u < 0.03) { mode = 'bad'; base = 0.7; }
      if (rm.stretch) mode = 'sensor';
      const L = B.lamp(x, z, h + rm.y0, { w: pw, d: pd, I: baseI, R, circuit, mode, base, room: rm.id, tint: pal.tint, bounceY: rm.y0 + 0.08 });
      if (L) rm.lamps.push(L);
    }
    rm.lightStyle = style; rm.cond = cond;
  }

  return lightRoom;
}
