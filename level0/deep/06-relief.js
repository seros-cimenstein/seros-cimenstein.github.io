/* level0/deep/06-relief.js — the deep level, layer 6: relief.
 * Owns the floor and ceiling of a place (reliefOf). A module either stamps the multi-storey
 * connector its storey shares with the storeys above and below (Arch.level0.connectorAt), or
 * now and then holds one single-storey feature: a walled room (low-room, sunken-room,
 * slope-ceil, terrace) or a feature standing on the open floor (open-bulkhead, open-pit,
 * bridge-steps, opposing-slope, crouch-soffit, stairs-ceiling, enfilade), each closed by walls
 * or low walls wherever its floor leaves the open floor's level. Missing ceiling tiles open
 * patches of the dark plenum in most features and in about one module in seven. Bearing
 * columns stand on every storey of their bay that holds no connector. The relief belongs to
 * the place, not to one eigenlayout, so every layout of a region stands on the same floor.
 * Needs: 01-contract (CS, NC, CEIL, WALL_T); Arch (hash, rng, level0.connectorAt, STAIR,
 * STAIR_RISE).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { hash, rng } = S.Arch;
    const { connectorAt, structuralColumns, physCx, STAIR, STAIR_RISE, WATER } = S.Arch.level0;
    const { CS, NC, CEIL, WALL_T } = S;
    // Relief stays off the two outer rings of cells, so every seam, owned or open, meets flat
    // floor under a 2.6 m ceiling on both sides and no neighbour has to agree on anything.
    const LO = 2, HI = CS - 2;
    // Least ceiling-to-floor height at any cell corner: the body needs 1.75 m, a lamp 1.95 m.
    const HEADROOM = 2.05;
    const ROOM_KINDS = [
      'low-room', 'sunken-room', 'slope-ceil', 'terrace',
      'open-bulkhead', 'open-pit', 'bridge-steps', 'opposing-slope',
      'crouch-soffit', 'stairs-ceiling', 'enfilade',
    ];
    const RELIEF_KINDS = ['atrium', 'pitgrid', 'shaft', 'mezzanine', 'overlook', 'stairs', 'ramp', 'ladder', 'drop', 'chute'].concat(ROOM_KINDS);
    // The steepest stair plane (quantum-check allows a stair 0.6).
    const MAX_STAIR = 0.6;
    // A missing-tile patch's plenum floor: 10-raycaster draws a ceiling at CEIL + 0.45 or higher,
    // with no OPEN_UP, as the dark plenum behind the grid.
    const PLENUM_LO = 3.2, PLENUM_HI = 3.35;

    // A smooth world field about P modules across, 0..1.
    function fieldAt(cx, cz, seed, salt, P) {
      const fx = cx / P, fz = cz / P, x0 = Math.floor(fx), z0 = Math.floor(fz);
      const ease = (t) => t * t * (3 - 2 * t), tx = ease(fx - x0), tz = ease(fz - z0);
      const at = (x, z) => hash(x, z, salt, seed) / 4294967296;
      return (at(x0, z0) * (1 - tx) + at(x0 + 1, z0) * tx) * (1 - tz) +
        (at(x0, z0 + 1) * (1 - tx) + at(x0 + 1, z0 + 1) * tx) * tz;
    }

    // How much happens here, 0..1: a smooth field shades it across the maze and each building
    // leans its own way, so calm stretches give way to busy ones gradually.
    function eventfulnessOf(cx, cz, seed, cluster) {
      const field = fieldAt(cx, cz, seed, 0x7e11, 4), lean = hash(cluster.gx, cluster.gz, 0x7e12, seed) / 4294967296;
      return Math.min(1, Math.max(0, (0.6 * field + 0.4 * lean - 0.2) / 0.6));
    }

    const int = (rand, lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
    const apart = (p, q) => p.x0 >= q.x1 || q.x0 >= p.x1 || p.z0 >= q.z1 || q.z0 >= p.z1;

    // A walled rectangle [x0, x1) x [z0, z1) with doorways on its end walls: each wall run goes
    // on by half a thickness past its ends, so corners close and each jamb stands square.
    function roomWalls(box, doors) {
      const half = WALL_T / 2, out = [];
      const side = (line, at, a, b) => {
        const gaps = doors.filter((d) => d.line === line && d.at === at).sort((p, q) => p.from - q.from);
        let s = a;
        for (const g of gaps.concat([{ from: b, to: b }])) {
          if (g.from > s) {
            const lo = s - half, hi = g.from + half;
            out.push(line === 'x' ? { x0: at - half, z0: lo, x1: at + half, z1: hi } : { x0: lo, z0: at - half, x1: hi, z1: at + half });
          }
          s = g.to;
        }
      };
      side('x', box.x0, box.z0, box.z1); side('x', box.x1, box.z0, box.z1);
      side('z', box.z0, box.x0, box.x1); side('z', box.z1, box.x0, box.x1);
      return out;
    }

    // A bounded slab (low wall, parapet) along one axis of a feature, centred on line vAt.
    function boundRect(alongX, u0, u1, vAt, y0, y1, box) {
      const half = WALL_T / 2;
      if (alongX) {
        return { x0: box.x0 + u0, z0: box.z0 + vAt - half, x1: box.x0 + u1, z1: box.z0 + vAt + half, y0, y1, cap: true };
      }
      return { x0: box.x0 + vAt - half, z0: box.z0 + u0, x1: box.x0 + vAt + half, z1: box.z0 + u1, y0, y1, cap: true };
    }

    function wallRect(alongX, u0, u1, v0, v1, box) {
      if (alongX) return { x0: box.x0 + u0, z0: box.z0 + v0, x1: box.x0 + u1, z1: box.z0 + v1 };
      return { x0: box.x0 + v0, z0: box.z0 + u0, x1: box.x0 + v1, z1: box.z0 + u1 };
    }

    // Single-storey features, 6-10 m x 4-7 m (bridges 6-9 x 3-4 m), inside cells 2..13:
    //   low-room        walled; the ceiling steps down 0.22-0.30 m once or twice, with side viewing slit
    //   slope-ceil      walled; the ceiling slopes down 0.34-0.52 m, with side viewing slit
    //   sunken-room     walled; floor sinks 3-6 steps or a ramp, with side viewing slit & interior pier
    //   terrace         walled; floor steps down 2 or 3 risers, with optional low interior divider
    //   open-bulkhead   no walls; asymmetric L-stepped or 2-tier low ceiling (2.08-2.26 m) over open carpet
    //   open-pit        sunken -0.525/-0.70 m carpet basin with interior pier & mixed waist/chest parapets
    //   bridge-steps    +0.525 m raised bridge over carpet OR stairs dead-ending at a blank/eye-slit wall
    //   opposing-slope  floor dips -0.32 m while ceiling rises +0.34 m; side wall pierced with eye-slot
    //   crouch-soffit   a 0.45 m wall hanging from the ceiling to 1.28-1.42 m over a 2.5-6 m span between
    //                   full-height jambs: a free hanging screen, a pair of staggered screens, or a room
    //                   entered crouching under it with a full-height bypass doorway round the side
    //   stairs-ceiling  a walled 2-4 m stair of 8-11 risers climbing into the flat ceiling: its top tread
    //                   keeps 0.58-0.85 m under the tiles against a blank back wall (void: a dead end)
    //   enfilade        3-5 portal walls 2.2-3.4 m apart whose full-height openings narrow and drift off
    //                   axis, open-sided or between side walls, behind half-erased 0.24-0.32 m carpet curbs
    function roomFeature(rand, kind, lanes) {
      const onOpenFloor = kind === 'open-bulkhead' || kind === 'open-pit' || kind === 'bridge-steps' || kind === 'opposing-slope' ||
        kind === 'crouch-soffit' || kind === 'stairs-ceiling' || kind === 'enfilade';
      // Helper: split one full-height wall run around a horizontal eye-slot viewing window.
      const slitSideWall = (alongX, fixed, a, b, sillY0, sillY1, headY0, headY1, wallsOut, boundedOut) => {
        const half = WALL_T / 2;
        const span = b - a;
        if (span < 3.0) {
          wallsOut.push(alongX ? { x0: a - half, z0: fixed - half, x1: b + half, z1: fixed + half }
            : { x0: fixed - half, z0: a - half, x1: fixed + half, z1: b + half });
          return;
        }
        const winW = Math.min(3.0, Math.max(1.2, Math.round(span * 0.42 * 4) / 4));
        const mid = (a + b) / 2, ws = mid - winW / 2, we = mid + winW / 2;
        const rect = (p0, p1) => alongX ? { x0: p0, z0: fixed - half, x1: p1, z1: fixed + half }
          : { x0: fixed - half, z0: p0, x1: fixed + half, z1: p1 };
        wallsOut.push(rect(a - half, ws));
        wallsOut.push(rect(we, b + half));
        boundedOut.push({ ...rect(ws, we), y0: sillY0, y1: sillY1, cap: true });
        boundedOut.push({ ...rect(ws, we), y0: headY0, y1: headY1, cap: true });
      };
      const q4 = (x) => Math.floor(x * 4 + 1e-9) / 4;
      const r2 = (x) => Math.round(x * 100) / 100;
      for (let tries = 0; tries < 16; tries++) {
        let long, short, stair = null, portals = null, soffit = null;
        if (kind === 'stairs-ceiling') {
          // 8-11 risers: under the 2.6 m ceiling a twelfth would leave 0.50 m at the top tread.
          // 10-11 risers meet the ordinary ceiling; fewer meet a flat bulkhead dropped over the
          // stair's choked top, so the top tread always keeps 0.58-0.85 m.
          const risers = int(rand, 8, 11), rise = risers * STAIR_RISE, room = CEIL - rise;
          const run = Math.ceil(rise / MAX_STAIR - 1e-9) + (rand() < 0.4 ? 1 : 0);
          const gap = risers >= 10 && rand() < 0.6 ? room : Math.min(room, 0.58 + 0.27 * rand());
          stair = { rise, run, ceTop: gap >= room - 1e-9 ? CEIL : Math.min(CEIL, Math.ceil((rise + gap) * 100) / 100) };
          long = run + 1; short = int(rand, 3, 4);
        } else if (kind === 'enfilade') {
          const approach = rand() < 0.75 ? r2(2.1 + 0.9 * rand()) : 0;
          const gaps = [];
          for (let n = int(rand, 3, 5); n > 1; n--) gaps.push(Math.round((2.2 + 1.2 * rand()) * 20) / 20);
          const lenOf = () => approach + 1.5 + gaps.reduce((a, g) => a + g, 0);
          while (gaps.length > 2 && lenOf() > 12) gaps.pop();
          long = Math.ceil(lenOf()); short = int(rand, 4, 7);
          if (long > HI - LO) continue;
          portals = { approach, gaps };
        } else if (kind === 'crouch-soffit') {
          const s = rand();
          soffit = s < 0.42 ? 'screen' : s < 0.75 ? 'gate' : 'double';
          if (soffit === 'screen') { long = int(rand, 5, 9); short = int(rand, 3, 4); }
          else if (soffit === 'gate') { long = int(rand, 6, 9); short = int(rand, 4, 6); }
          else { long = int(rand, 5, 8); short = int(rand, 5, 7); }
        } else {
          const minLong = kind === 'low-room' || kind === 'terrace' ? 6 : kind === 'open-bulkhead' || kind === 'open-pit' ? 6 : 6;
          const maxLong = kind === 'bridge-steps' ? 9 : 10;
          long = int(rand, minLong, maxLong);
          short = kind === 'bridge-steps' ? int(rand, 3, 4) : int(rand, 4, 7);
        }
        const alongX = rand() < 0.5;
        const X = alongX ? long : short, Z = alongX ? short : long;
        const x0 = int(rand, LO, HI - X), z0 = int(rand, LO, HI - Z);
        const box = { x0, z0, x1: x0 + X, z1: z0 + Z };
        if (lanes.some((b) => !apart(box, b))) continue;
        const half = WALL_T / 2;

        if (onOpenFloor) {
          const R = { box, doors: [], walls: [], bounded: [], cells: [] };
          const cells = [];
          for (let z = z0; z < z0 + Z; z++) for (let x = x0; x < x0 + X; x++) {
            const a = alongX ? x - x0 : z - z0, b = alongX ? z - z0 : x - x0;
            cells.push({ i: z * CS + x, a, b });
          }
          // Pieces across the feature (along its short side v) at u: wallRect / boundRect turned.
          const across = (v0, v1, uAt) => wallRect(!alongX, v0, v1, uAt - half, uAt + half, box);
          const soffitY = () => r2(1.28 + 0.14 * rand());

          if (kind === 'crouch-soffit') {
            // A hanging run between two jambs, all 0.45 m thick on one line. Standing stops at the
            // soffit; crouching (1.15 m) walks under. Every version leaves a full-height way round
            // (a free end, or the bypass doorway), so the standing body reaches both sides and the
            // reachability proof never has to cut anything.
            const screen = (u0, ja, span, jb, vAt, y0, turned) => {
              const wall = (p0, p1) => turned ? across(p0, p1, vAt) : wallRect(alongX, p0, p1, vAt - half, vAt + half, box);
              R.walls.push(wall(u0, u0 + ja));
              R.bounded.push(boundRect(turned ? !alongX : alongX, u0 + ja, u0 + ja + span, vAt, y0, CEIL, box));
              R.walls.push(wall(u0 + ja + span, u0 + ja + span + jb));
            };
            if (soffit === 'screen') {
              // A free hanging screen down the feature, sometimes turning a blind return leg at one jamb.
              const vAt = short / 2 + (short >= 4 && rand() < 0.5 ? (rand() < 0.5 ? -0.5 : 0.5) : 0);
              let ja = q4(0.6 + 0.8 * rand()), jb = q4(0.6 + 0.8 * rand());
              if (long - 0.5 - ja - jb < 2.5) ja = jb = 0.6;
              const maxSpan = Math.min(6, long - 0.5 - ja - jb);
              if (maxSpan < 2.5) continue;
              const span = q4(2.5 + (maxSpan - 2.5) * rand()), total = ja + span + jb;
              const u0 = 0.25 + q4((long - 0.5 - total) * rand());
              screen(u0, ja, span, jb, vAt, soffitY(), false);
              if (rand() < 0.55) {
                const atStart = rand() < 0.5, side = rand() < 0.5 ? -1 : 1;
                const leg = Math.min(q4(1.0 + rand()), side < 0 ? vAt - 0.25 : short - 0.25 - vAt);
                const uR = atStart ? u0 + half : u0 + total - half;
                if (leg >= 0.9) R.walls.push(across(side < 0 ? vAt - leg : vAt - half, side < 0 ? vAt + half : vAt + leg, uR));
              }
            } else if (soffit === 'double') {
              // Two screens across the feature, 2.2-3.4 m apart and staggered to opposite sides.
              const uA = 1 + q4(rand()), uB = uA + q4(2.2 + 1.2 * rand());
              if (uB > long - 0.75) continue;
              const pieces = [];
              for (const [uAt, low] of [[uA, rand() < 0.5], [uB, null]]) {
                const ja = q4(0.6 + 0.4 * rand()), jb = q4(0.6 + 0.4 * rand());
                const maxSpan = Math.min(6, short - 0.5 - ja - jb);
                if (maxSpan < 2.5) break;
                const span = q4(2.5 + (maxSpan - 2.5) * rand()), total = ja + span + jb;
                const toLow = low === null ? !pieces[0].toLow : low;
                pieces.push({ uAt, ja, span, jb, toLow, v0: toLow ? 0.25 : short - 0.25 - total });
              }
              if (pieces.length < 2) continue;
              for (const p of pieces) screen(p.v0, p.ja, p.span, p.jb, p.uAt, soffitY(), true);
            } else {
              // A room whose long side hangs: crouch straight in, or walk round to the bypass doorway
              // in an end wall, set off toward the far side.
              const y0 = soffitY(), crouchV = rand() < 0.5 ? 0 : short, farV = short - crouchV;
              const maxSpan = Math.min(6, long - 1.6);
              const span = q4(2.5 + (maxSpan - 2.5) * rand()), a = 0.8 + q4((long - 1.6 - span) * rand());
              R.walls.push(wallRect(alongX, -half, a, crouchV - half, crouchV + half, box));
              R.bounded.push(boundRect(alongX, a, a + span, crouchV, y0, CEIL, box));
              R.walls.push(wallRect(alongX, a + span, long + half, crouchV - half, crouchV + half, box));
              if (long >= 7 && rand() < 0.35) {
                const base = alongX ? x0 : z0;
                slitSideWall(alongX, (alongX ? z0 : x0) + farV, base, base + long, 0, 1.12, 1.82, CEIL, R.walls, R.bounded);
              } else {
                R.walls.push(wallRect(alongX, -half, long + half, farV - half, farV + half, box));
              }
              const doorEnd = rand() < 0.5 ? 0 : long, d0 = crouchV === 0 ? short - 3 : 1;
              R.walls.push(across(-half, short + half, long - doorEnd));
              R.walls.push(across(-half, d0, doorEnd));
              R.walls.push(across(d0 + 2, short + half, doorEnd));
              const from = (alongX ? z0 : x0) + d0;
              R.doors.push({ line: alongX ? 'x' : 'z', at: (alongX ? x0 : z0) + doorEnd, from, to: from + 2, end: doorEnd === 0 ? 0 : 1 });
            }
            return R;
          }

          if (kind === 'stairs-ceiling') {
            // A straight carpeted stair between side walls climbs n risers to a top tread under the
            // tiles and a blank back wall. The cells too low for the standing body (under 2.05 m at a
            // corner) are a dead end, void to the reachability proof; the bulkhead, when there is
            // one, drops only over those.
            const { rise, run, ceTop } = stair, k = rise / run;
            const first = rand() < 0.5 ? 0 : 1, sgn = first === 0 ? 1 : -1;
            // One troffer over the foot lights the treads; the climb runs on into the shadow under
            // the tiles. Some sites keep it dim.
            const footLamp = rand() < 0.75 ? 1 : 3, footB = short >> 1;
            for (const c of cells) {
              const a = first === 0 ? c.a : long - 1 - c.a;
              const top = a >= run;
              const fl = top ? rise : first === 0 ? k * c.a : k * (long - c.a);
              const g = top ? 0 : k * sgn;
              const flMax = top ? rise : k * (a + 1);
              const choked = CEIL - flMax < HEADROOM;
              const ce = choked ? ceTop : CEIL;
              R.cells.push({
                i: c.i, fl, flGx: alongX ? g : 0, flGz: !alongX ? g : 0,
                ce, ceGx: 0, ceGz: 0, vari: STAIR, void: ce - flMax < HEADROOM,
                lamp: a === 0 && c.b === footB ? footLamp : undefined,
              });
            }
            // The side walls run on past the foot by a varied flank; the back wall closes the top.
            const flank = r2(0.3 + 0.45 * rand()); // wall ends keep 1.2 m off the module edge
            const [uS, uE] = first === 0 ? [-flank, long + half] : [-half, long + flank];
            R.walls.push(wallRect(alongX, uS, uE, -half, half, box));
            R.walls.push(wallRect(alongX, uS, uE, short - half, short + half, box));
            R.walls.push(across(-half, short + half, first === 0 ? long : 0));
            R.pad = 2;
            return R;
          }

          if (kind === 'enfilade') {
            // Portal walls across the feature: the openings narrow, drift off axis, or both, so the
            // depth of the run cannot be judged. Openings run to the ceiling (no headers) and keep
            // a 0.55 m jamb at each end; the narrowest still passes the body (1.15 m).
            const { approach, gaps } = portals, count = gaps.length + 1;
            const closed = rand() < 0.55, mode = rand();
            const narrowing = mode < 0.4 || mode >= 0.7, drifting = mode >= 0.4;
            const vA = closed ? 0 : r2(0.25 + 0.5 * rand()), vB = closed ? short : r2(short - 0.25 - 0.5 * rand());
            const jamb = closed ? half + 0.55 : 0.55, avail = vB - vA - 2 * jamb;
            const w0 = Math.min(avail, narrowing ? 2.4 + 1.6 * rand() : 1.6 + 0.6 * rand());
            const wN = Math.min(w0, narrowing ? 1.15 + 0.35 * rand() : w0 * (0.85 + 0.1 * rand()));
            if (wN < 1.15) continue;
            const drift = drifting ? (rand() < 0.5 ? -1 : 1) * (0.5 + 1.3 * rand()) : (rand() - 0.5) * 0.5;
            const curve = 0.6 + rand();
            const pos = [approach + 0.75];
            for (const g of gaps) pos.push(pos[pos.length - 1] + g);
            for (let n = 0; n < count; n++) {
              const t = n / (count - 1), w = Math.round(w0 * Math.pow(wN / w0, t) * 20) / 20;
              const lo = vA + jamb + w / 2, hi = vB - jamb - w / 2;
              const c = Math.min(hi, Math.max(lo, short / 2 + drift * Math.pow(t, curve)));
              const o0 = Math.round((c - w / 2) * 20) / 20, o1 = o0 + w;
              R.walls.push(across(vA, o0, pos[n]));
              R.walls.push(across(o1, vB, pos[n]));
            }
            if (closed) {
              const uS = approach, uE = pos[count - 1] + 0.75;
              R.walls.push(wallRect(alongX, uS, uE, -half, half, box));
              R.walls.push(wallRect(alongX, uS, uE, short - half, short + half, box));
            }
            // Half-erased rooms before the first portal: low carpet curbs, a bar along each side with
            // a short leg turning out, never closing a loop, easy to step over (STEP_UP 0.35 m).
            if (approach > 0) {
              for (const side of [-1, 1]) {
                if (rand() < 0.3) continue;
                const y1 = r2(0.24 + 0.08 * rand());
                const vBar = side < 0 ? r2(0.5 + 0.5 * rand()) : r2(short - 0.5 - 0.5 * rand());
                // A curb ends 0.9-1.2 m short of the side walls / first portal: no raster sliver.
                const u1 = r2(approach - 0.9 - 0.3 * rand());
                if (u1 - 0.3 < 0.9) continue;
                R.bounded.push(boundRect(alongX, 0.3, u1, vBar, 0, y1, box));
                const leg = r2(0.45 + 0.4 * rand()), uLeg = rand() < 0.5 ? 0.3 + half : u1 - half;
                const legV = side < 0 ? [Math.max(0.15, vBar - half - leg), vBar - half] : [vBar + half, Math.min(short - 0.15, vBar + half + leg)];
                if (legV[1] - legV[0] >= 0.4) R.bounded.push({ ...across(legV[0], legV[1], uLeg), y0: 0, y1, cap: true });
              }
            }
            R.pad = 2;
            return R;
          }

          if (kind === 'open-bulkhead') {
            // Compound asymmetric stepped ceiling: outer shelf (2.22-2.32 m), deep soffit chute (2.08-2.14 m),
            // optional L-shaped cutout so the ceiling fractures weirdly over bare carpet.
            const drop = 0.30 + 0.14 * rand();
            const lShape = long >= 7 && short >= 5 && rand() < 0.55;
            const doubleStep = long >= 6 && short >= 5;
            for (const c of cells) {
              if (lShape && c.a >= Math.floor(long * 0.55) && c.b >= Math.floor(short * 0.55)) continue;
              const inner = doubleStep && c.a >= 1 && c.a < long - 1 && c.b >= 1 && c.b < short - 1;
              const ce = Math.max(HEADROOM + 0.03, CEIL - (inner ? Math.min(0.52, drop + 0.16) : drop));
              R.cells.push({ i: c.i, fl: 0, flGx: 0, flGz: 0, ce, ceGx: 0, ceGz: 0 });
            }
            // Off-balance structural column under one corner + optional chest-high screen beneath the drop.
            if (rand() < 0.70) {
              const cu = rand() < 0.5 ? 0.5 : long - 0.5, cv = rand() < 0.5 ? 0.5 : short - 0.5, w = 0.62;
              R.walls.push(wallRect(alongX, cu - w / 2, cu + w / 2, cv - w / 2, cv + w / 2, box));
            }
            if (short >= 5 && rand() < 0.50) {
              const midA = Math.floor(long / 2);
              R.bounded.push(boundRect(alongX, midA - 1.25, midA + 1.25, Math.floor(short / 2), 0, rand() < 0.5 ? 0.88 : 1.26, box));
            }
            return R;
          }

          if (kind === 'open-pit') {
            // Sunken carpet basin (-0.525 m or -0.70 m, 3-4 risers) with mixed waist/chest parapets
            // and an interior chunky column or low stub sitting down inside the pit.
            const first = rand() < 0.5 ? 0 : 1;
            const risers = long >= 7 && rand() < 0.45 ? 4 : 3;
            const run = 2, depth = risers * STAIR_RISE;
            const k = depth / run, sgn = first === 0 ? 1 : -1;
            for (const c of cells) {
              const d = first === 0 ? c.a : long - 1 - c.a;
              const ramp = d < run;
              const base = first === 0 ? -k * c.a : -k * (long - c.a);
              R.cells.push({
                i: c.i, fl: ramp ? base : -depth,
                flGx: ramp && alongX ? -k * sgn : 0, flGz: ramp && !alongX ? -k * sgn : 0,
                ce: CEIL, ceGx: 0, ceGz: 0, vari: ramp ? STAIR : 0,
              });
            }
            const uStart = first === 0 ? 0.5 : -WALL_T;
            const uEnd = first === 0 ? long + WALL_T : long - 0.5;
            const rimH1 = rand() < 0.5 ? 0.58 : 1.18, rimH2 = 0.58;
            R.bounded.push(boundRect(alongX, uStart, uEnd, -half, -depth, rimH1, box));
            R.bounded.push(boundRect(alongX, uStart, uEnd, short + half, -depth, rimH2, box));
            const farU = first === 0 ? long + half : -half;
            R.bounded.push(alongX
              ? { x0: x0 + farU - half, z0: z0 - WALL_T, x1: x0 + farU + half, z1: z0 + short + WALL_T, y0: -depth, y1: 0.62, cap: true }
              : { x0: x0 - WALL_T, z0: z0 + farU - half, x1: x0 + short + WALL_T, z1: z0 + farU + half, y0: -depth, y1: 0.62, cap: true });
            // Interior chunky column down inside the sunken basin (well clear of stair & walls).
            if (long >= 7 && short >= 5) {
              const pu = first === 0 ? long - 2.0 : 2.0, pv = short / 2, w = 0.64;
              R.walls.push(wallRect(alongX, pu - w / 2, pu + w / 2, pv - w / 2, pv + w / 2, box));
            }
            return R;
          }

          if (kind === 'bridge-steps') {
            // Floor rises +0.525 m up 3 risers: 50% bridge over flat carpet, 50% stairs to nowhere
            // ending either at a blank chunky yellow wall OR an eye-level horizontal viewing slit!
            const bridge = rand() < 0.50;
            const rise = 3 * STAIR_RISE; // +0.525 m
            const run = 2, k = rise / run;
            const first = rand() < 0.5 ? 0 : 1;
            for (const c of cells) {
              const a = first === 0 ? c.a : long - 1 - c.a;
              const sgn = first === 0 ? 1 : -1;
              let fl = rise, g = 0, vari = 0;
              if (a < run) {
                fl = first === 0 ? k * c.a : k * (long - c.a);
                g = k * sgn; vari = STAIR;
              } else if (bridge && a >= long - run) {
                fl = first === 0 ? k * (long - c.a) : k * c.a;
                g = -k * sgn; vari = STAIR;
              }
              R.cells.push({
                i: c.i, fl, flGx: alongX ? g : 0, flGz: !alongX ? g : 0,
                ce: CEIL, ceGx: 0, ceGz: 0, vari,
              });
            }
            if (bridge) {
              R.bounded.push(boundRect(alongX, 0.5, long - 0.5, 0, 0, 1.02, box));
              R.bounded.push(boundRect(alongX, 0.5, long - 0.5, short, 0, 1.02, box));
            } else {
              const uStart = first === 0 ? 0.5 : -half;
              const uEnd = first === 0 ? long + half : long - 0.5;
              const farU = first === 0 ? long : 0;
              R.walls.push(wallRect(alongX, uStart, uEnd, -half, half, box));
              R.walls.push(wallRect(alongX, uStart, uEnd, short - half, short + half, box));
              // Half the stairs-to-nowhere dead-end into an eye-level slit looking out over the hall!
              if (short >= 4 && rand() < 0.55) {
                const fixed = (alongX ? x0 : z0) + farU;
                const sA = alongX ? z0 : x0, sB = sA + short;
                slitSideWall(!alongX, fixed, sA, sB, 0, 1.50, 2.30, CEIL, R.walls, R.bounded);
              } else {
                R.walls.push(wallRect(alongX, farU - half, farU + half, -half, short + half, box));
              }
            }
            return R;
          }

          // opposing-slope: floor slopes down 0.32 m as ceiling slopes up 0.34 m; the full-height
          // side wall gets an eye-level horizontal viewing window looking sideways into the room.
          const fDrop = 0.32, cDrop = 0.34, run = long - 2;
          const kf = fDrop / run, kc = cDrop / run;
          const first = rand() < 0.5 ? 0 : 1, sgn = first === 0 ? 1 : -1;
          for (const c of cells) {
            const a = first === 0 ? c.a : long - 1 - c.a;
            const fRamp = a < run;
            const fl = fRamp ? (first === 0 ? -kf * c.a : -kf * (long - c.a)) : -fDrop;
            const fg = fRamp ? -kf * sgn : 0;
            const cRamp = long - 1 - a < run;
            const ceRaw = cRamp ? (first === 0 ? CEIL - kc * (long - c.a) : CEIL - kc * c.a) : CEIL - cDrop;
            const cg = cRamp ? kc * sgn : 0;
            R.cells.push({
              i: c.i, fl, flGx: alongX ? fg : 0, flGz: !alongX ? fg : 0,
              ce: Math.max(fl + HEADROOM + 0.03, ceRaw), ceGx: alongX ? cg : 0, ceGz: !alongX ? cg : 0,
            });
          }
          const W = WALL_T, wallLow = rand() < 0.5;
          const deep = first === 0 ? [long, long + W] : [-W, 0];
          const wallV = wallLow ? [-W, 0] : [short, short + W], lowV = wallLow ? [short, short + W] : [-W, 0];
          const low = (u0, u1, v0, v1) => ({ ...wallRect(alongX, u0, u1, v0, v1, box), y0: -fDrop, y1: 0.58, cap: true });
          const wA = (alongX ? x0 : z0) + Math.min(0, deep[0]) + half;
          const wB = (alongX ? x0 : z0) + Math.max(long, deep[1]) - half;
          const wFix = (alongX ? z0 : x0) + (wallV[0] + wallV[1]) / 2;
          if (long >= 7 && rand() < 0.65) {
            slitSideWall(alongX, wFix, wA, wB, -fDrop, 1.05, 1.78, CEIL, R.walls, R.bounded);
          } else {
            R.walls.push(wallRect(alongX, Math.min(0, deep[0]), Math.max(long, deep[1]), wallV[0], wallV[1], box));
          }
          R.bounded.push(low(0, long, lowV[0], lowV[1]));
          R.bounded.push(low(deep[0], deep[1], wallLow ? 0 : -W, wallLow ? short + W : short));
          return R;
        }

        // The walled rooms: a 2 m doorway in one end wall (or both), PLUS a viewing slit cut into
        // one long side wall so passersby can peer straight into the sunken/low/sloped room!
        const both = (kind === 'low-room' || kind === 'slope-ceil') && long >= 7 && rand() < 0.5;
        const first = rand() < 0.5 ? 0 : 1;
        const ends = both ? [0, 1] : [first];
        const doors = ends.map((e) => {
          const at = int(rand, 1, short - 3);
          const line = alongX ? 'x' : 'z', pos = e === 0 ? (alongX ? x0 : z0) : (alongX ? x0 + X : z0 + Z);
          const from = (alongX ? z0 : x0) + at;
          return { line, at: pos, from, to: from + 2, end: e };
        });
        const cells = [];
        for (let z = z0; z < z0 + Z; z++) for (let x = x0; x < x0 + X; x++) {
          const a = alongX ? x - x0 : z - z0;
          const d = Math.min(...ends.map((e) => (e === 0 ? a : long - 1 - a)));
          cells.push({ i: z * CS + x, a, d });
        }
        const R = { box, doors, walls: [], bounded: [], cells: [] };
        let floorMin = 0;
        if (kind === 'low-room') {
          const drop = [0.22, 0.25, 0.27][int(rand, 0, 2)];
          const s1 = int(rand, 2, 3), steps = long - 1 - (both ? 2 * s1 : s1) >= 2 && CEIL - 2 * drop >= HEADROOM && rand() < 0.7 ? 2 : 1;
          const s2 = s1 + int(rand, 2, 3);
          for (const c of cells) {
            const n = (c.d >= s1 ? 1 : 0) + (steps === 2 && c.d >= s2 ? 1 : 0);
            R.cells.push({ i: c.i, fl: 0, flGx: 0, flGz: 0, ce: CEIL - drop * n, ceGx: 0, ceGz: 0 });
          }
        } else if (kind === 'slope-ceil') {
          const drop = 0.34 + 0.18 * rand();
          const run = Math.max(3, both ? Math.floor(long / 2) : long - 1);
          const k = drop / run;
          for (const c of cells) {
            if (both) {
              const firstHalf = c.a < run;
              const dist = firstHalf ? c.a : long - 1 - c.a;
              const sloped = dist < run;
              const sgn = firstHalf ? -1 : 1;
              const base = sloped ? CEIL - k * (firstHalf ? c.a : long - c.a) : CEIL - drop;
              R.cells.push({
                i: c.i, fl: 0, flGx: 0, flGz: 0, ce: Math.max(HEADROOM + 0.02, base),
                ceGx: sloped && alongX ? sgn * k : 0, ceGz: sloped && !alongX ? sgn * k : 0,
              });
            } else {
              const sgn = ends[0] === 0 ? -1 : 1;
              const sloped = c.d < run;
              const base = sloped ? CEIL - k * (ends[0] === 0 ? c.a : long - c.a) : CEIL - drop;
              R.cells.push({
                i: c.i, fl: 0, flGx: 0, flGz: 0, ce: Math.max(HEADROOM + 0.02, base),
                ceGx: sloped && alongX ? sgn * k : 0, ceGz: sloped && !alongX ? sgn * k : 0,
              });
            }
          }
        } else if (kind === 'terrace') {
          const sgn = ends[0] === 0 ? 1 : -1;
          const n = rand() < 0.45 ? 2 : 3, run = 1;
          const k = n * STAIR_RISE / run, g = k * sgn;
          floorMin = -k * run;
          for (const c of cells) {
            const ramp = c.d < run, base = ends[0] === 0 ? -k * c.a : -k * (long - c.a);
            R.cells.push({
              i: c.i, fl: ramp ? base : -k * run, flGx: ramp && alongX ? -g : 0, flGz: ramp && !alongX ? -g : 0,
              ce: CEIL, ceGx: 0, ceGz: 0, vari: ramp ? STAIR : 0,
            });
          }
        } else {
          const sgn = ends[0] === 0 ? 1 : -1;
          const [n, run] = rand() < 0.65 ? [[3, 1], [5, 2], [6, 2]][int(rand, 0, 2)] : [0, int(rand, 4, 5)];
          const k = (n ? n * STAIR_RISE : 1) / run, g = k * sgn;
          floorMin = -k * run;
          for (const c of cells) {
            const ramp = c.d < run, base = ends[0] === 0 ? -k * c.a : -k * (long - c.a);
            R.cells.push({
              i: c.i, fl: ramp ? base : -k * run, flGx: ramp && alongX ? -g : 0, flGz: ramp && !alongX ? -g : 0,
              ce: CEIL, ceGx: 0, ceGz: 0, vari: ramp && n ? STAIR : 0,
            });
          }
        }
        // Build outer walls, piercing one long side wall with an eye-slot window 60% of the time!
        const allWalls = roomWalls(box, doors);
        const addSlit = long >= 6 && rand() < 0.62;
        const slitSidePos = rand() < 0.5 ? (alongX ? box.z0 : box.x0) : (alongX ? box.z1 : box.x1);
        for (const w of allWalls) {
          const isTarget = addSlit && (alongX
            ? Math.abs((w.z0 + w.z1) / 2 - slitSidePos) < 0.05 && (w.x1 - w.x0) >= long
            : Math.abs((w.x0 + w.x1) / 2 - slitSidePos) < 0.05 && (w.z1 - w.z0) >= long);
          if (isTarget) {
            const a = (alongX ? box.x0 : box.z0), b = (alongX ? box.x1 : box.z1);
            slitSideWall(alongX, slitSidePos, a, b, floorMin, 1.12, 1.82, CEIL, R.walls, R.bounded);
          } else {
            R.walls.push(w);
          }
        }
        // Large walled relief chambers occasionally hold an off-center chunky column inside.
        if (long >= 7 && short >= 5 && rand() < 0.5) {
          const pu = ends[0] === 0 ? long - 2.0 : 2.0, pv = short / 2, w = 0.62;
          R.walls.push(wallRect(alongX, pu - w / 2, pu + w / 2, pv - w / 2, pv + w / 2, box));
        }
        return R;
      }
      return null;
    }

    // Which single-storey kind a module holds: a shuffle of the eleven per 4 x 4 block of modules,
    // stepped by 3 along x and 5 along z, so two modules side by side in a block never hold the
    // same kind. (The shuffle's salt was re-rolled when the list grew from eight to eleven, so the
    // sampled maze still shows every kind.)
    function roomKindPick(cx, cz, seed, cluster) {
      const N = ROOM_KINDS.length;
      const perm = ROOM_KINDS.slice();
      const pr = rng(hash(Math.floor(cx / 4), Math.floor(cz / 4), 0x7e26, seed));
      for (let i = N - 1; i > 0; i--) {
        const j = (pr() * (i + 1)) | 0, t = perm[i];
        perm[i] = perm[j]; perm[j] = t;
      }
      const slot = (((cx % 4) + 4) % 4) * 3 + (((cz % 4) + 4) % 4) * 5 + (hash(cluster.gx, cluster.gz, 0x7e20, seed) & 7);
      return perm[slot % N];
    }

    // Missing acoustic tiles: a 1x1, 1x2, 2x1 or 2x2 patch of the ceiling grid is gone, open onto
    // the dark plenum at 3.20-3.35 m. A patch stays inside cells 2..13, off every wall and slab of
    // the place, off sloped planes, stairs and openings; it holds no lamp (no troffer floats in a
    // hole) and keeps every layout's partitions out (clear), so no wall top meets the hole. Inside
    // `box` when one is given (a feature's own patch), anywhere inside otherwise.
    function punchTiles(R, rand, box, count) {
      const taken = new Uint8Array(NC);
      for (const p of R.walls.concat(R.bounded)) {
        for (let z = Math.max(0, Math.floor(p.z0 - 0.05)); z < Math.min(CS, Math.ceil(p.z1 + 0.05)); z++) {
          for (let x = Math.max(0, Math.floor(p.x0 - 0.05)); x < Math.min(CS, Math.ceil(p.x1 + 0.05)); x++) taken[z * CS + x] = 1;
        }
      }
      const ok = (i) => !taken[i] && !R.void[i] && !R.vari[i] && !R.open[i] && !R.conn[i] && R.ceil[i] < PLENUM_LO &&
        !R.flGx[i] && !R.flGz[i] && !R.ceilGx[i] && !R.ceilGz[i];
      const [xa, xb, za, zb] = box ? [Math.max(LO, box.x0), Math.min(HI, box.x1), Math.max(LO, box.z0), Math.min(HI, box.z1)] : [LO, HI, LO, HI];
      let made = 0;
      for (let tries = 0; tries < 24 && made < count; tries++) {
        const w = rand() < 0.5 ? 1 : 2, d = rand() < 0.5 ? 1 : 2;
        if (xb - xa < w || zb - za < d) continue;
        const x0 = int(rand, xa, xb - w), z0 = int(rand, za, zb - d);
        const cells = [];
        for (let z = z0; z < z0 + d; z++) for (let x = x0; x < x0 + w; x++) cells.push(z * CS + x);
        if (!cells.every(ok)) continue;
        const ce = Math.round((PLENUM_LO + (PLENUM_HI - PLENUM_LO) * rand()) * 100) / 100;
        for (const i of cells) { R.ceil[i] = ce; R.lamp[i] = 0; R.clear[i] = 1; }
        made++;
      }
      return made;
    }

    // The relief of one place: per-cell planes, opening masks (OPEN_UP / OPEN_DN / OPEN_PLENUM),
    // the place's own walls and bearing columns, bounded slabs (low walls, parapets, overlook
    // slots), fittings, and kinds.
    function reliefOf(r) {
      const { cx, cz, seed, cluster, macro } = r;
      const R = {
        fl: new Float64Array(NC), flGx: new Float32Array(NC), flGz: new Float32Array(NC),
        ceil: new Float64Array(NC).fill(CEIL), ceilGx: new Float32Array(NC), ceilGz: new Float32Array(NC),
        open: new Uint8Array(NC), clear: new Uint8Array(NC), void: new Uint8Array(NC),
        lamp: new Int8Array(NC).fill(-1), vari: new Uint8Array(NC), conn: new Uint8Array(NC),
        walls: [], bounded: [], props: [], kinds: [], connector: null,
      };
      const paint = (cells) => {
        for (const c of cells) {
          R.fl[c.i] = c.fl; R.flGx[c.i] = c.flGx; R.flGz[c.i] = c.flGz;
          R.ceil[c.i] = c.ce; R.ceilGx[c.i] = c.ceGx; R.ceilGz[c.i] = c.ceGz;
          if (c.open) R.open[c.i] = c.open;
          if (c.lamp !== undefined && c.lamp >= 0) R.lamp[c.i] = c.lamp;
          if (c.vari) R.vari[c.i] = c.vari;
          if (c.void) R.void[c.i] = 1;
        }
      };
      const con = connectorAt(cx, cz, seed);
      if (con) {
        paint(con.cells);
        R.clear.set(con.clear); R.void.set(con.void); R.conn.set(con.conn);
        R.walls.push(...con.walls);
        if (con.bounded) R.bounded.push(...con.bounded);
        R.props.push(...con.props);
        R.kinds.push(con.kind);
        R.connector = con;
        return R;
      }
      // Bearing columns come from the bay (physCx), so they stand in the same spot on every
      // storey without a connector and run unbroken from floor to floor; a room keeps off them.
      const keepOff = [];
      for (const col of structuralColumns(physCx(cx), cz, seed)) {
        R.walls.push(col);
        const x0 = Math.max(0, Math.floor(col.x0) - 1), x1 = Math.min(CS, Math.ceil(col.x1) + 1);
        const z0 = Math.max(0, Math.floor(col.z0) - 1), z1 = Math.min(CS, Math.ceil(col.z1) + 1);
        for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) R.clear[z * CS + x] = 1;
        keepOff.push({ x0, z0, x1, z1 });
      }
      const rand = rng(hash(cx, cz, 0x7e10, seed));
      const busy = eventfulnessOf(cx, cz, seed, cluster);
      let room = null;
      // About a third of modules hold relief; most stay plain open floor (quantum-check: 60-90%).
      const pool = r.biome?.level === 3 && r.biome.family === 'pool';
      if (rand() <= (pool ? 0.7 : 0.10 + 0.19 * busy)) {
        const kind = pool ? 'open-pit' : roomKindPick(cx, cz, seed, cluster);
        const { lane, width, alongX } = macro.spine;
        const lanes = macro.role === 'wing' ? []
          : [alongX ? { x0: 0, z0: lane - 1, x1: CS, z1: lane + width + 1 } : { x0: lane - 1, z0: 0, x1: lane + width + 1, z1: CS }];
        room = roomFeature(rand, kind, lanes.concat(keepOff));
        if (room) {
          paint(room.cells);
          // Keep the stair pitch for collision, including the treads below water.
          if (pool) for (const c of room.cells) if (!c.vari && c.fl < 0) R.vari[c.i] = WATER;
          R.walls.push(...room.walls);
          if (room.bounded && room.bounded.length) R.bounded.push(...room.bounded);
          const { box } = room;
          const pad = room.pad || (room.bounded && room.bounded.length ? 2 : 1);
          for (let z = Math.max(0, box.z0 - pad); z < Math.min(CS, box.z1 + pad); z++) {
            for (let x = Math.max(0, box.x0 - pad); x < Math.min(CS, box.x1 + pad); x++) R.clear[z * CS + x] = 1;
          }
          for (const d of room.doors) {
            for (let s = d.from; s < d.to; s++) for (let k = 1; k <= 2; k++) {
              const o = d.end === 0 ? d.at - k : d.at + k - 1;
              const x = d.line === 'x' ? o : s, z = d.line === 'x' ? s : o;
              if (x >= 0 && z >= 0 && x < CS && z < CS) R.clear[z * CS + x] = 1;
            }
          }
          R.kinds.push(kind);
          R.room = room;
        }
      }
      // Missing tiles: most features lose a patch or two of their own; about one module in seven
      // otherwise loses one somewhere. Kinds stay as they are, so a plain module stays plain.
      const tiles = rng(hash(cx, cz, 0x7e40, seed));
      const roll = tiles();
      if (!(room && roll < 0.62 && punchTiles(R, tiles, room.box, tiles() < 0.35 ? 2 : 1)) && roll < 0.14) {
        punchTiles(R, tiles, null, tiles() < 0.3 ? 2 : 1);
      }
      return R;
    }

    Object.assign(S, { reliefOf, RELIEF_KINDS });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['06-relief'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
