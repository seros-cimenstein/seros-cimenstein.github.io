/* level0/deep/05-skeleton.js — the deep level, layer 5: skeleton.
 * Owns the building skeleton per grammar (buildSkeleton): the open floor (buildOpenFloor) and its
 * crowding field (densityOf), nested chambers, baffles, twin lanes, a column thicket and the
 * pillared nave — each with asymmetric, non-repeating sub-archetypes, interior viewing slits
 * (eye-slot, floor-slot, clerestory, chest-high screens, crouch holes), false-doorway decoy
 * alcoves, massive square piers and jagged connected wall clusters; A24 corners (blind corner
 * with pony wall, corner crouch hole, body-width slip), phantom-plan carpet curbs, the entangled
 * twin motif, place-level plan flips that a shifted plan inverts, and recall-loss revisit
 * mutations (closing slits, a central crouch or pony statement).
 * Needs: 01-contract (CS, WALL_T, CEIL); Arch (hash, rng, level0.physCx).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { hash, rng } = S.Arch;
    const { CS, WALL_T, CEIL } = S;
    const T = WALL_T / 2;
    // Partitions keep this far off the spine lane, the building's main route.
    const LANE_CLEAR = 1.2;
    const quarter = (x) => Math.round(x * 4) / 4;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const bounds = (parts) => ({
      u0: Math.min(...parts.map((p) => p.u0)), v0: Math.min(...parts.map((p) => p.v0)),
      u1: Math.max(...parts.map((p) => p.u1)), v1: Math.max(...parts.map((p) => p.v1)),
    });
    const SLIT_MODES = ['eye-slot', 'floor-slot', 'clerestory', 'chest', 'crouch'];
    const r2 = (x) => Math.round(x * 100) / 100;
    const runBox = (alongU, at, a, b) => alongU ? { u0: a, v0: at - T, u1: b, v1: at + T } : { u0: at - T, v0: a, u1: at + T, v1: b };
    // The open floor's reveal room (buildOpenFloor), in metres. depths: screen centreline in from
    // the doorway edge; gaps: screen turn end to side-wall centreline; closedOverhang /
    // peekInset: screen past / short of the doorway's closed end; bay: side wall's run past the
    // screen; viewR: body radius (feel/body.js BODY_R); flankBehind: how far past the screen's
    // back face the threshold may sight the side wall, which sets the turn-side overhang.
    const REVEAL = {
      depths: [2.75, 3.25], gaps: [2.0, 2.5], closedOverhang: 0.75, peekInset: 0.25, peekChance: 0.12,
      bay: [8, 11], viewR: 0.3, flankBehind: 1.0,
    };

    // How crowded a stretch of open floor is: 0 is bare carpet with a wall or two far apart, 1 a
    // dense field of partitions. It belongs to the place, not to one eigenlayout: each building
    // leans one way, and a smooth field about three modules across shades it, so the crowd
    // changes gradually across the maze. Stacked storeys share it.
    function densityOf(cx, cz, seed, cluster) {
      const pcx = S.Arch.level0.physCx(cx);
      const P = 3, fx = pcx / P, fz = cz / P, x0 = Math.floor(fx), z0 = Math.floor(fz);
      const ease = (t) => t * t * (3 - 2 * t), tx = ease(fx - x0), tz = ease(fz - z0);
      const at = (x, z) => hash(x, z, 0xde75, seed) / 4294967296;
      const field = (at(x0, z0) * (1 - tx) + at(x0 + 1, z0) * tx) * (1 - tz) +
        (at(x0, z0 + 1) * (1 - tx) + at(x0 + 1, z0 + 1) * tx) * tz;
      const lean = hash(cluster.gx, cluster.gz, 0xde76, seed) / 4294967296;
      return Math.min(1, Math.max(0, (0.5 * field + 0.5 * lean - 0.22) / 0.56));
    }

    // A piece's footprint box fits when it keeps the margin, the spine lane's clearance, the
    // place's own clear cells and a gap from every piece already placed.
    function boxFits(p, g, placed, gap) {
      const { margin, lane, free } = g;
      return p.u0 >= margin.u0 && p.u1 <= CS - margin.u1 && p.v0 >= margin.v0 && p.v1 <= CS - margin.v1 &&
        !(lane && p.v0 < lane[1] + LANE_CLEAR && p.v1 > lane[0] - LANE_CLEAR) && free(p.u0, p.v0, p.u1, p.v1) &&
        placed.every((q) => p.u0 >= q.u1 + gap || q.u0 >= p.u1 + gap || p.v0 >= q.v1 + gap || q.v0 >= p.v1 + gap);
    }

    // Emit a solid chunky wall run, optionally pierced with a non-walkable viewing slit
    // (eye-slot, floor-slot, clerestory, chest-high) anchored cleanly by full-height jambs.
    function emitSlitWall(g, alongU, fixed, a, b, mode) {
      const span = b - a;
      // Recall loss closes a secondary slit: from the first loss a plan's second slit wall stands
      // solid, from the third its first as well.
      if (mode && span >= 2.4 && g.recallLoss >= 1) {
        g.slits = (g.slits || 0) + 1;
        if (g.slits === 2 || (g.recallLoss >= 3 && g.slits === 1)) mode = null;
      }
      if (!mode || span < 2.4) {
        if (alongU) g.h(a, b, fixed); else g.v(a, b, fixed);
        return;
      }
      const winLen = quarter(clamp(span * 0.48, 1.0, Math.min(3.5, span - 1.3)));
      const mid = (a + b) / 2;
      const ws = quarter(mid - winLen / 2), we = quarter(mid + winLen / 2);
      if (mode === 'crouch') {
        // An undersized crouch hole, its hanging wall 1.25-1.42 m over the carpet (per wall line).
        const y0 = 1.25 + 0.01 * (hash(Math.round(fixed * 4), Math.round(a * 4) * 97 + Math.round(b * 4), 0x5c60, g.r.seed) % 18);
        if (!emitCrouchWall(g, alongU, fixed, a, b, ws, we, y0)) {
          if (alongU) g.h(a, b, fixed); else g.v(a, b, fixed);
        }
        return;
      }
      g.windowWall(alongU, fixed, a, b, ws, we, mode);
    }

    // A hanging wall on line `fixed`: full-height jambs [a, gs] and [ge, b], and between them a
    // 0.45 m wall hanging from the ceiling down to y0 (1.25-1.42 m above the carpet). Standing
    // (1.70 m) is stopped; crouching (1.15 m) walks under and the body stays crouched until clear
    // (overheadBlocked). It is a deep soffit, never a doorway lintel: it stands free or is one more
    // non-walkable cut in a wall, so the standing proof always has another way round. Atomic.
    function emitCrouchWall(g, alongU, fixed, a, b, gs, ge, y0) {
      if (gs - a < 0.55 || b - ge < 0.55 || ge - gs < 0.95) return false;
      const run = (p0, p1) => alongU ? g.h(p0, p1, fixed) : g.v(p0, p1, fixed);
      return g.batch(() => run(a, gs) && run(ge, b) &&
        (alongU ? g.stub(gs, fixed - T, ge, fixed + T, y0, CEIL) : g.stub(fixed - T, gs, fixed + T, ge, y0, CEIL)));
    }

    // A choice the place makes once for all its layouts (stacked storeys share it); a shifted plan
    // takes the other branch, so a return to it differs from the clear plan at a glance.
    function placeFlip(g, salt, p = 0.5) {
      const bit = hash(S.Arch.level0.physCx(g.r.cx), g.r.cz, salt, g.r.seed) / 4294967296 < p;
      return g.recallTier === 'shifted-plan' ? !bit : bit;
    }

    // A24 corners on the open floor, each standing free so the standing body always has a way round:
    //   #30 a blind L corner (half the time a 0.9 m pier at its knee) whose leg runs on as a
    //       0.90-1.05 m pony wall: the bay beyond shows over it while its depth hides behind the corner
    //   #33 an L whose leg opens beside the corner in an undersized 1.0-1.4 m crouch hole
    //       (hanging wall 1.25-1.38 m over the carpet)
    //   #37 two offset walls overlapping 1.0-1.75 m with a tight 0.85-0.95 m slip between them
    function stampCorners(g, placed, d) {
      const { rand, lines, h, v, stub, mass, batch } = g;
      if (!lines.u.length || !lines.v.length) return;
      const pick = (list) => list[(rand() * list.length) | 0];
      const span = (p, q) => [Math.min(p, q), Math.max(p, q)];
      const wall = (p) => p.u1 - p.u0 > p.v1 - p.v0 ? h(p.u0, p.u1, (p.v0 + p.v1) / 2) : v(p.v0, p.v1, (p.u0 + p.u1) / 2);
      const corner = () => {
        const su = rand() < 0.5 ? 1 : -1, sv = rand() < 0.5 ? 1 : -1;
        return { su, sv, U: pick(lines.u), V: Math.floor(pick(lines.v)) + (sv > 0 ? 0.25 : 0.75) };
      };
      const tryPlace = (make) => {
        for (let tries = 0; tries < 10; tries++) {
          const plan = make();
          if (!plan) continue;
          const box = bounds(plan.walls.concat(plan.lows.map((l) => l[0]), plan.masses || []));
          if (!boxFits(box, g, placed, 1.05)) continue;
          if (batch(() => plan.walls.every(wall) && (plan.masses || []).every((p) => mass(p.u0, p.v0, p.u1, p.v1)) &&
            plan.lows.every(([p, y0, y1]) => stub(p.u0, p.v0, p.u1, p.v1, y0, y1)))) {
            placed.push(box);
            return true;
          }
        }
        return false;
      };
      if (placeFlip(g, 0x5c51, 0.25 + 0.4 * d)) {
        tryPlace(() => {
          const { su, sv, U, V } = corner();
          const lv = quarter(1.75 + rand() * 1.5), lu = quarter(1.5 + rand() * 1.25), lp = quarter(1.75 + rand() * 1.5);
          const walls = [runBox(false, U, ...span(V - sv * T, V + sv * lv)), runBox(true, V, ...span(U + su * T, U + su * lu))];
          const masses = rand() < 0.5 ? [{ u0: U - 0.45, v0: V - 0.45, u1: U + 0.45, v1: V + 0.45 }] : [];
          return { walls, masses, lows: [[runBox(true, V, ...span(U + su * lu, U + su * (lu + lp))), 0, r2(0.90 + 0.15 * rand())]] };
        });
      }
      if (rand() < 0.28 + 0.25 * d) {
        tryPlace(() => {
          const { su, sv, U, V } = corner();
          const gap = Math.round((1.0 + 0.4 * rand()) * 20) / 20;
          const lv = quarter(1.75 + rand() * 1.5), lu = quarter(T + gap + 1.0 + rand() * 1.5);
          const walls = [runBox(false, U, ...span(V - sv * T, V + sv * lv)), runBox(true, V, ...span(U + su * (T + gap), U + su * lu))];
          return { walls, lows: [[runBox(true, V, ...span(U + su * T, U + su * (T + gap))), r2(1.25 + 0.13 * rand()), CEIL]] };
        });
      }
      if (rand() < 0.3 + 0.25 * d) {
        tryPlace(() => {
          const alongU = rand() < 0.5, sv = rand() < 0.5 ? 1 : -1, at = pick(alongU ? lines.v : lines.u);
          if (at === undefined) return null;
          const slip = r2(0.85 + 0.1 * rand()), at2 = at + sv * (WALL_T + slip);
          const la = quarter(2.25 + rand() * 1.75), lb = quarter(2.25 + rand() * 1.75), ov = quarter(1.0 + rand() * 0.75);
          const a0 = quarter(2 + rand() * Math.max(0.5, CS - 4 - la - lb + ov));
          return { walls: [runBox(alongU, at, a0, a0 + la), runBox(alongU, at2, a0 + la - ov, a0 + la - ov + lb)], lows: [] };
        });
      }
    }

    // Phantom plan: low 0.24-0.32 m carpet curbs trace half-erased rooms on bare carpet: a bar, an
    // L, or a broken run with a gap, never a closed loop. The body steps over them (STEP_UP 0.35 m)
    // or jumps. Sparse floors hold them more often; a shifted plan adds or removes them.
    function stampCurbs(g, placed, d) {
      const { rand, stub, batch } = g;
      if (!placeFlip(g, 0x5c52, 0.6 - 0.35 * d)) return;
      const span = (p, q) => [Math.min(p, q), Math.max(p, q)];
      const n = rand() < 0.4 ? 2 : 1;
      for (let m = 0; m < n; m++) {
        for (let tries = 0; tries < 12; tries++) {
          const alongU = rand() < 0.5, y1 = r2(0.24 + 0.08 * rand()), s = rand() < 0.5 ? 1 : -1;
          const cu = quarter(3.5 + rand() * 9), cv = quarter(3.5 + rand() * 9);
          const fixed = alongU ? cv : cu, mid = alongU ? cu : cv, la = quarter(1.75 + rand() * 2.25);
          const a = quarter(mid - la / 2), b = a + la, shape = rand();
          let parts;
          if (shape < 0.4) parts = [runBox(alongU, fixed, a, b)];
          else if (shape < 0.75) {
            const lb = quarter(1.0 + rand() * 1.5);
            parts = [runBox(alongU, fixed, a, b), runBox(!alongU, b - T, ...span(fixed + s * T, fixed + s * lb))];
          } else {
            const gap = quarter(0.9 + rand() * 0.5), lb = quarter(1.0 + rand() * 1.25);
            parts = [runBox(alongU, fixed, a, b), runBox(alongU, fixed, b + gap, b + gap + lb)];
          }
          const box = bounds(parts);
          if (!boxFits(box, g, placed, 1.15)) continue;
          if (batch(() => parts.every((p) => stub(p.u0, p.v0, p.u1, p.v1, 0, y1)))) { placed.push(box); break; }
        }
      }
    }

    // A statement piece near the middle of the module, where a returning glance lands: a free crouch
    // screen (jambs and a wall hanging to 1.28-1.42 m over a 2.5-4.5 m span), a 0.90-1.05 m pony
    // wall, or an eye-slot wall.
    function stampStatement(g, placed, rr, style) {
      for (let tries = 0; tries < 26; tries++) {
        const spread = 2.5 + tries * 0.35;
        const cu = quarter(clamp(8 + (rr() - 0.5) * spread, 3.5, 12.5)), cv = quarter(clamp(8 + (rr() - 0.5) * spread, 3.5, 12.5));
        const alongU = rr() < 0.5, fixed = alongU ? cv : cu, mid = alongU ? cu : cv;
        if (style === 'crouch') {
          const ja = quarter(0.6 + rr() * 0.6), jb = quarter(0.6 + rr() * 0.6), span = quarter(2.5 + rr() * 2.0);
          const a = quarter(mid - (ja + span + jb) / 2), b = a + ja + span + jb, box = runBox(alongU, fixed, a, b);
          if (!boxFits(box, g, placed, 1.05)) continue;
          if (emitCrouchWall(g, alongU, fixed, a, b, a + ja, a + ja + span, r2(1.28 + 0.14 * rr()))) { placed.push(box); return true; }
        } else if (style === 'pony') {
          const len = quarter(2.5 + rr() * 2.0), a = quarter(mid - len / 2), box = runBox(alongU, fixed, a, a + len);
          if (!boxFits(box, g, placed, 1.05)) continue;
          if (g.stub(box.u0, box.v0, box.u1, box.v1, 0, r2(0.90 + 0.15 * rr()))) { placed.push(box); return true; }
        } else {
          const len = quarter(3.0 + rr() * 1.5), a = quarter(mid - len / 2), box = runBox(alongU, fixed, a, a + len);
          if (!boxFits(box, g, placed, 1.05)) continue;
          const win = quarter(len * 0.45);
          if (g.windowWall(alongU, fixed, a, a + len, quarter(mid - win / 2), quarter(mid + win / 2), 'eye-slot')) { placed.push(box); return true; }
        }
      }
      return false;
    }

    // A shifted plan returns with one more statement near the middle: a crouch screen, a pony wall
    // or an eye-slot wall where the clear plan had open carpet.
    function stampShiftFlip(g, placed) {
      if (g.recallTier !== 'shifted-plan') return;
      const rr = rng(hash(g.r.cx, g.r.cz, 0x5f17 + g.k * 7, g.r.seed)), roll = rr();
      stampStatement(g, placed, rr, roll < 0.5 ? 'crouch' : roll < 0.8 ? 'pony' : 'eye');
    }

    // A sealed square U-closet / decoy doorway alcove protruding from wall line `fixed` toward
    // `dir` (-1 or +1). Interior clear width >= 1.25 m, depth 1.25-1.50 m so the body can walk
    // straight into the fake doorway and hit a blank wall with zero traps.
    function emitDecoyAlcove(g, alongU, fixed, center, dir, width, depth, placed) {
      const hw = width / 2;
      const far = fixed + dir * depth;
      const box = alongU
        ? { u0: center - hw - T, v0: Math.min(fixed, far) - T, u1: center + hw + T, v1: Math.max(fixed, far) + T }
        : { u0: Math.min(fixed, far) - T, v0: center - hw - T, u1: Math.max(fixed, far) + T, v1: center + hw + T };
      if (!boxFits(box, g, placed, 0.95)) return false;
      placed.push(box);
      const lo = Math.min(fixed, far), hi = Math.max(fixed, far);
      if (alongU) {
        g.v(lo - T, hi + T, center - hw);
        g.v(lo - T, hi + T, center + hw);
        g.h(center - hw - T, center + hw + T, far);
      } else {
        g.h(lo - T, hi + T, center - hw);
        g.h(lo - T, hi + T, center + hw);
        g.v(center - hw - T, center + hw + T, far);
      }
      return true;
    }

    // The two halves of an entangled pair stamp the same distinctive architectural signature
    // (from a shared seed) whenever they collapse to the same mode, creating unmistakable deja vu.
    function stampTwinMotif(g, placed) {
      const { twinSeed, h, v, pillar, stub, windowWall } = g;
      if (!twinSeed) return;
      const tr = rng(twinSeed);
      const kind = (twinSeed >>> 4) % 5;
      const cu = quarter(4.5 + tr() * 7.0), cv = quarter(4.5 + tr() * 7.0);
      const box = { u0: cu - 2.1, v0: cv - 2.1, u1: cu + 2.1, v1: cv + 2.1 };
      if (!boxFits(box, g, placed, 1.05)) return;
      placed.push(box);
      if (kind === 0) {
        // Two square columns 0.18 m apart (doubled construction mistake) facing a short wall.
        pillar(cu - 0.37, cv - 0.85, 0.56);
        pillar(cu + 0.37, cv - 0.85, 0.56);
        h(cu - 1.6, cu + 1.6, cv + 0.95);
      } else if (kind === 1) {
        // A short L with a chest-high sightline wall beside it.
        v(cv - 1.3 - T, cv + 1.3, cu - 1.1);
        h(cu - 1.1 + T, cu + 1.3, cv - 1.3);
        stub(cu - 0.3, cv + 0.85 - T, cu + 1.6, cv + 0.85 + T, 0, 1.26);
      } else if (kind === 2) {
        // A low wall between two columns set off its axis.
        stub(cu - 1.5, cv - T, cu + 1.5, cv + T, 0, 0.62);
        pillar(cu - 1.25, cv - 1.3, 0.58);
        pillar(cu + 1.25, cv + 1.3, 0.58);
      } else if (kind === 3) {
        // An eye-slot viewing wall with a lone chunky pier standing 1.1 m behind the window.
        windowWall(true, cv - 0.75, cu - 1.9, cu + 1.9, cu - 0.75, cu + 0.75, 'eye-slot');
        pillar(cu, cv + 0.95, 0.88);
      } else {
        // A massive 1.10 m monolith flanked by a tight waist-high curb.
        pillar(cu - 0.75, cv, 1.10);
        stub(cu + 0.85 - T, cv - 1.5, cu + 0.85 + T, cv + 1.5, 0, 0.86);
      }
    }

    // Recall loss: a place observed again after being left behind returns with unexplained new
    // structure where there was open carpet: from the first loss a statement near the middle (a
    // crouch screen or a pony wall, swapping with every further loss), then columns, waist/chest
    // dividers, and from recallLoss 2 even a full-height blinder or eye-slot partition; its second
    // slit wall stands solid (emitSlitWall). All strictly outside bodyPoint. A shifted plan's flip
    // (stampShiftFlip) is stamped here too, so every builder carries both.
    function stampRecallChange(g, placed) {
      stampShiftFlip(g, placed);
      const { recallLoss, r, k, pillar, stub, h, v, windowWall } = g;
      if (!(recallLoss >= 1)) return;
      const rr = rng(hash(r.cx, r.cz, 0x9ec1 + recallLoss * 37 + k * 11, r.seed));
      stampStatement(g, placed, rr, (recallLoss + (hash(r.cx, r.cz, 0x9ec2, r.seed) & 1)) % 2 ? 'crouch' : 'eye');
      const count = recallLoss >= 3 ? 2 : 1;
      for (let n = 0; n < count; n++) {
        for (let tries = 0; tries < 22; tries++) {
          const cu = quarter(2.5 + rr() * 11), cv = quarter(2.5 + rr() * 11);
          const roll = rr();
          if (roll < 0.35) {
            const w = roll < 0.15 ? 0.96 : 0.62;
            const box = { u0: cu - w / 2, v0: cv - w / 2, u1: cu + w / 2, v1: cv + w / 2 };
            if (!boxFits(box, g, placed, 1.05)) continue;
            placed.push(box);
            pillar(cu, cv, w);
            break;
          }
          const alongU = rr() < 0.5, len = quarter(2.5 + rr() * 1.75);
          const box = alongU
            ? { u0: cu - len / 2, v0: cv - T, u1: cu + len / 2, v1: cv + T }
            : { u0: cu - T, v0: cv - len / 2, u1: cu + T, v1: cv + len / 2 };
          if (!boxFits(box, g, placed, 1.05)) continue;
          if (recallLoss >= 2 && roll > 0.68) {
            placed.push(box);
            if (roll > 0.84 && len >= 2.75) {
              emitSlitWall(g, alongU, alongU ? cv : cu, alongU ? box.u0 : box.v0, alongU ? box.u1 : box.v1, 'eye-slot');
            } else {
              if (alongU) h(box.u0, box.u1, cv); else v(box.v0, box.v1, cu);
            }
            break;
          }
          const topY = roll < 0.50 ? 0.58 : roll < 0.62 ? 0.90 : 1.28;
          if (stub(box.u0, box.v0, box.u1, box.v1, 0, topY)) {
            placed.push(box);
            break;
          }
        }
      }
    }

    // The open floor, after the 2002 photo — upgraded from scattered toothpicks into Oshkosh
    // openness fractured by contradictory built fragments: false-doorway facades with sealed
    // closets, solid walls pierced with eye-level/floor-level/clerestory viewing slits, joined
    // T/U/Z chunky assemblies, monolithic square piers, blinder walls right behind seam openings,
    // and chest-high / jumpable waist-high dividers. Sparse stretches (d < 0.25) stay wide open
    // so sparse carpet contrasts sharply with dense schizoid clusters.
    function buildOpenFloor(g) {
      const { r, rand, storeyRand, shift, recallTier, h, v, pillar, stub, lines, seam, turn, margin, batch } = g;
      if (g.biome) {
        const plan = buildWing(g);
        if (plan) return plan;
      }
      const d = densityOf(r.cx, r.cz, r.seed, r.cluster);
      const goal = Math.max(1, Math.round(9 * d ** 1.2)), gap = 3.2 - 1.9 * d, reachMore = 3.5 + 3 * (1 - d);
      const placed = [];
      const pick = (list) => list[(rand() * list.length) | 0];
      const run = (alongU, at, a, b) => alongU ? { u0: a, v0: at - T, u1: b, v1: at + T } : { u0: at - T, v0: a, u1: at + T, v1: b };
      const draw = (p) => p.u1 - p.u0 > p.v1 - p.v0
        ? h(p.u0, p.u1, (p.v0 + p.v1) / 2)
        : v(p.v0, p.v1, (p.u0 + p.u1) / 2);

      // The reveal: a seam doorway opens into what reads as a shallow, low yellow office, 2.5-3 m
      // deep. Its back wall is a solid screen; one side wall runs on unbroken past the screen's
      // turn end, so the last step around that end turns the same wall into a long bay 8-11 m
      // deep. Approach, room and bay must be plain carpet under ordinary ceiling.
      // Fallback: a bare blinder wall 1.50-1.90 m inside the doorway, so entering hits a wall.
      if (r.depth >= 3 && d > 0.20 && rand() < 0.50) {
        const side = rand() < 0.5 ? 0 : 1;
        const openEdge = side === 0 ? (turn ? seam.N : seam.W) : (turn ? seam.S : seam.E);
        // Only a whole opening, seam wall on both sides and clear of the corners, counts as a
        // doorway: a wide or corner-cut opening is never cropped down to one.
        let mid = -1, bestRun = 0;
        for (let i = 0; i < CS;) {
          if (!openEdge[i]) { i++; continue; }
          const a = i;
          while (i < CS && openEdge[i]) i++;
          if (a >= 2 && i <= CS - 2 && i - a >= 2 && i - a <= 7 && i - a > bestRun) { bestRun = i - a; mid = (a + i) / 2; }
        }
        if (mid > 0) {
          // Plan u runs in from the doorway's edge (s > 0 from edge 0), v along it. Wall
          // centrelines sit on x.25 / x.75 so each 0.45 m wall stays inside one cell row.
          const s = side === 0 ? 1 : -1, edge = side === 0 ? 0 : CS;
          const uNear = side === 0 ? Math.ceil(margin.u0 * 4) / 4 : Math.floor((CS - margin.u1) * 4) / 4;
          const span = (p, q) => [Math.min(p, q), Math.max(p, q)];
          const dir = mid < CS / 2 ? 1 : -1, halfRun = bestRun / 2;
          // Rarely the screen falls short of the doorway's closed end: a sliver of light there.
          const lightPeek = rand() < REVEAL.peekChance;
          const halfLen = halfRun + (lightPeek ? -REVEAL.peekInset : REVEAL.closedOverhang);
          const vClosed = mid - dir * halfLen;
          const depth = REVEAL.depths[rand() < 0.5 ? 0 : 1], uAt = edge + s * depth;
          const rolledGap = REVEAL.gaps[rand() < 0.5 ? 0 : 1];
          const far = uAt + s * quarter(REVEAL.bay[0] + rand() * (REVEAL.bay[1] - REVEAL.bay[0]));
          // Turn-side overhang: a body at the threshold (u = edge) hugging the turn-side jamb
          // (viewR in from it) looks past the screen's near corner onto the side wall's inner
          // face; that sighted face may run at most flankBehind past the screen's back face.
          // With D = depth - T: D (gap - T) / (overhang + viewR) <= 2T + flankBehind.
          const turnOverhang = (gap) => {
            const need = (depth - T) * (gap - T) / (2 * T + REVEAL.flankBehind) - REVEAL.viewR;
            return Math.max(REVEAL.closedOverhang, Math.ceil((need - 0.25) * 2) / 2 + 0.25);
          };
          // A ConnectorStamp's cells carry their own floors, voids and ceiling openings.
          const con = S.Arch.level0.connectorAt(r.cx, r.cz, r.seed);
          const plain = (p) => {
            if (!g.free(p.u0, p.v0, p.u1, p.v1)) return false;
            if (!con) return true;
            for (let u = Math.max(0, Math.floor(p.u0)); u < Math.min(CS, Math.ceil(p.u1)); u++) {
              for (let w = Math.max(0, Math.floor(p.v0)); w < Math.min(CS, Math.ceil(p.v1)); w++) {
                if (con.conn[turn ? u * CS + w : w * CS + u]) return false;
              }
            }
            return true;
          };
          // Plans, best first: the rolled gap, then the narrow gap (a shorter screen); each with a
          // return wall closing the closed side in a square corner, then the screen alone there.
          const [f0, f1] = span(uNear, far);
          const [r0, r1] = span(uNear, uAt - s * T);
          const plans = [];
          for (const gap of rolledGap === REVEAL.gaps[0] ? [rolledGap] : [rolledGap, REVEAL.gaps[0]]) {
            const vTurn = mid + dir * (halfRun + turnOverhang(gap));
            // The side wall: from the doorway's margin, past the screen's turn end, down the bay.
            const sideWall = run(true, vTurn + dir * gap, f0, f1);
            if (!lightPeek) {
              const [c0, c1] = span(vClosed - dir * T, vTurn);
              plans.push([run(false, uAt, c0, c1), sideWall, run(true, vClosed, r0, r1)]);
            }
            const [s0, s1] = span(vClosed, vTurn);
            plans.push([run(false, uAt, s0, s1), sideWall]);
          }
          // Every wall of a plan stands, or none does, before its room and bay are reserved.
          const fit = plans.find((parts) => {
            const bay = bounds(parts);
            const approach = side === 0 ? { ...bay, u0: 0 } : { ...bay, u1: CS };
            return boxFits(bay, g, placed, 1.05) && plain(approach) && batch(() => parts.every(draw));
          });
          if (fit) {
            placed.push(bounds(fit)); // Keep later partitions out of the room and its sightline.
          } else {
            const blindAt = side === 0 ? quarter(Math.max(margin.u0 + T, 1.75)) : quarter(Math.min(CS - margin.u1 - T, 14.25));
            const box = run(false, blindAt, mid - halfLen, mid + halfLen);
            if (boxFits(box, g, placed, 1.05)) {
              placed.push(box);
              // A shifted plan turns the blinder into a crouch-under hanging wall or an eye-slot.
              if (recallTier === 'shifted-plan') emitSlitWall(g, false, blindAt, box.v0, box.v1, placeFlip(g, 0x5c53) ? 'crouch' : 'eye-slot');
              else v(box.v0, box.v1, blindAt);
            }
          }
        }
      }

      // On medium/dense open floors, plant a false-doorway facade or viewing-slit divider anchor
      // piece: a long chunky wall with a sealed 1.3 m deep decoy closet or a horizontal cut-out.
      if (d >= 0.28 && rand() < 0.58) {
        const alongU = rand() < 0.5;
        const fixed = quarter(4.25 + rand() * 7.5);
        const span = quarter(6.5 + rand() * 3.5);
        const lo = alongU ? margin.u0 + 0.5 : margin.v0 + 0.5;
        const hi = CS - (alongU ? margin.u1 + 0.5 : margin.v1 + 0.5);
        const a0 = quarter(clamp(8 - span / 2 + (rand() - 0.5) * 2.5, lo, hi - span));
        const a1 = a0 + span;
        const style = rand();
        if (style < 0.45 && span >= 7.0) {
          // False-doorway wall: 2 doorway-width openings, one opening into a sealed U-alcove!
          const dir = fixed < 8 ? 1 : -1;
          const depth = quarter(1.35 + rand() * 0.35), aw = 1.65;
          const c1 = quarter(a0 + 2.25), c2 = quarter(a1 - 2.25);
          const fBox = alongU
            ? { u0: a0, v0: Math.min(fixed, fixed + dir * depth) - T, u1: a1, v1: Math.max(fixed, fixed + dir * depth) + T }
            : { u0: Math.min(fixed, fixed + dir * depth) - T, v0: a0, u1: Math.max(fixed, fixed + dir * depth) + T, v1: a1 };
          if (boxFits(fBox, g, placed, 1.05)) {
            placed.push(fBox);
            const emit = (p0, p1) => { if (p1 - p0 >= 0.45) { if (alongU) h(p0, p1, fixed); else v(p0, p1, fixed); } };
            const g1 = [c1 - 0.825, c1 + 0.825], g2 = [c2 - 0.825, c2 + 0.825];
            emit(a0, g1[0]); emit(g1[1], g2[0]); emit(g2[1], a1);
            // Seal doorway 1 into a 1.35-1.70 m deep blind yellow closet.
            const far = fixed + dir * depth, vlo = Math.min(fixed, far), vhi = Math.max(fixed, far);
            if (alongU) {
              v(vlo - T, vhi + T, c1 - aw / 2); v(vlo - T, vhi + T, c1 + aw / 2);
              h(c1 - aw / 2 - T, c1 + aw / 2 + T, far);
            } else {
              h(vlo - T, vhi + T, c1 - aw / 2); h(vlo - T, vhi + T, c1 + aw / 2);
              v(c1 - aw / 2 - T, c1 + aw / 2 + T, far);
            }
          }
        } else {
          // Solid wall pierced by an eye-slot, floor-slot, or clerestory cutout.
          const wBox = run(alongU, fixed, a0, a1);
          if (boxFits(wBox, g, placed, 1.05)) {
            placed.push(wBox);
            const mode = SLIT_MODES[(rand() * SLIT_MODES.length) | 0];
            emitSlitWall(g, alongU, fixed, a0, a1, mode);
          }
        }
      }

      stampCorners(g, placed, d);

      for (let tries = 0; placed.length < goal && tries < 85; tries++) {
        let parts = [];
        const shapeRoll = rand();
        if (shapeRoll < 0.24 && lines.u.length && lines.v.length && d >= 0.25) {
          // Joined T-junction or stepped Z-assembly (3 connected walls, closed square corners).
          // Keep the joint centre near x.25 so the 0.45 m butt sits in the low half of its cell
          // and cell-clipped wall segments keep their midpoints cleanly on exterior wall faces.
          const U = Math.floor(pick(lines.u)) + 0.25, V = Math.floor(pick(lines.v)) + 0.25;
          const su = rand() < 0.5 ? 1 : -1, sv = rand() < 0.5 ? 1 : -1;
          const lu = quarter(2.5 + reachMore * 0.45 * rand()), lv = quarter(2.25 + reachMore * 0.4 * rand());
          if (rand() < 0.5) {
            // T-junction: continuous stem + two arms stopping flush at U +- T.
            const vEnd = V + sv * lv, vStart = V - sv * T;
            parts.push(run(false, U, Math.min(vStart, vEnd), Math.max(vStart, vEnd)));
            if (lu * 0.5 > T + 0.55) {
              parts.push(run(true, V, U - lu * 0.5, U - T));
              parts.push(run(true, V, U + T, U + lu * 0.5));
            }
          } else {
            // Stepped Z-wall / dogleg
            const u2 = U + su * lu, v2 = V + sv * lv;
            parts.push(run(false, U, Math.min(V - sv * T, v2 + sv * T), Math.max(V - sv * T, v2 + sv * T)));
            parts.push(run(true, V, Math.min(U + su * T, u2), Math.max(U + su * T, u2)));
            const l3 = quarter(1.75 + rand() * 1.5);
            parts.push(run(true, v2, Math.min(U - su * T, U - su * l3), Math.max(U - su * T, U - su * l3)));
          }
        } else if (shapeRoll < 0.56 && lines.u.length && lines.v.length) {
          const su = rand() < 0.5 ? 1 : -1, sv = rand() < 0.5 ? 1 : -1;
          const U = pick(lines.u), V = Math.floor(pick(lines.v)) + (sv > 0 ? 0.25 : 0.75);
          const lu = quarter(2 + reachMore * 0.6 * rand()), lv = quarter(2 + reachMore * 0.6 * rand());
          const vEnd = V + sv * lv, vStart = V - sv * T, uStart = U + su * T, uEnd = U + su * lu;
          parts.push(run(false, U, Math.min(vStart, vEnd), Math.max(vStart, vEnd)));
          parts.push(run(true, V, Math.min(uStart, uEnd), Math.max(uStart, uEnd)));
        } else {
          const alongU = rand() < 0.5, at = pick(alongU ? lines.v : lines.u);
          if (at === undefined) continue;
          const lo = alongU ? margin.u0 : margin.v0, hi = CS - (alongU ? margin.u1 : margin.v1);
          const len = Math.min(quarter(3 + reachMore * rand()), hi - lo), a = quarter(lo + (hi - lo - len) * rand());
          parts.push(run(alongU, at, a, a + len));
        }
        // Shifted-plan moves every other piece whole so L/T/Z corners stay tightly closed.
        if (shift && placed.length % 2 === 0) {
          const du = placed.length % 4 === 0 ? quarter(shift) : 0, dv = du ? 0 : quarter(shift);
          const moved = parts.map((p) => ({ u0: p.u0 + du, v0: p.v0 + dv, u1: p.u1 + du, v1: p.v1 + dv }));
          if (boxFits(bounds(moved), g, placed, Math.max(1.05, gap))) parts = moved;
        }
        const box = bounds(parts);
        if (!boxFits(box, g, placed, Math.max(1.05, gap))) continue;
        // Upper/lower storeys mutate ~35% of straight runs for vertical deja vu.
        if (storeyRand && parts.length === 1 && storeyRand() < 0.35) {
          const p = parts[0], alongU = p.u1 - p.u0 > p.v1 - p.v0;
          const sr = storeyRand();
          if (sr < 0.35) {
            if (stub(p.u0, p.v0, p.u1, p.v1, 0, 0.88)) { placed.push(box); continue; }
          } else if (sr < 0.65 && (alongU ? p.u1 - p.u0 : p.v1 - p.v0) >= 2.75) {
            placed.push(box);
            emitSlitWall(g, alongU, alongU ? (p.v0 + p.v1) / 2 : (p.u0 + p.u1) / 2,
              alongU ? p.u0 : p.v0, alongU ? p.u1 : p.v1, 'eye-slot');
            continue;
          } else {
            const delta = (storeyRand() < 0.5 ? 1 : -1) * 1.25;
            const moved = alongU
              ? { u0: p.u0, v0: p.v0 + delta, u1: p.u1, v1: p.v1 + delta }
              : { u0: p.u0 + delta, v0: p.v0, u1: p.u1 + delta, v1: p.v1 };
            if (boxFits(moved, g, placed, 1.05)) {
              placed.push(moved);
              draw(moved);
              continue;
            }
          }
        }
        placed.push(box);
        if (parts.length === 1 && placed.length >= 2 && d >= 0.25 && rand() < 0.26) {
          const p = parts[0], alongU = p.u1 - p.u0 > p.v1 - p.v0;
          const mode = SLIT_MODES[(rand() * SLIT_MODES.length) | 0];
          emitSlitWall(g, alongU, alongU ? (p.v0 + p.v1) / 2 : (p.u0 + p.u1) / 2,
            alongU ? p.u0 : p.v0, alongU ? p.u1 : p.v1, mode);
        } else {
          for (const p of parts) draw(p);
        }
      }

      // Chest-high (1.28 m) or jumpable waist-high (0.58 / 0.90 m) divider standing alone on carpet.
      if (rand() < (recallTier === 'shifted-plan' ? 0.78 : 0.58)) {
        for (let tries = 0; tries < 20; tries++) {
          const alongU = rand() < 0.5, len = quarter(2.25 + rand() * 2.75);
          const u0 = quarter(margin.u0 + 0.6 + rand() * Math.max(0.5, CS - margin.u0 - margin.u1 - len - 1.2));
          const v0 = quarter(margin.v0 + 0.6 + rand() * Math.max(0.5, CS - margin.v0 - margin.v1 - len - 1.2));
          const box = alongU ? { u0, v0: v0 - T, u1: u0 + len, v1: v0 + T } : { u0: u0 - T, v0, u1: u0 + T, v1: v0 + len };
          if (!boxFits(box, g, placed, 1.15)) continue;
          const topY = rand() < 0.35 ? 0.58 : rand() < 0.70 ? 0.90 : 1.28;
          if (stub(box.u0, box.v0, box.u1, box.v1, 0, topY)) { placed.push(box); break; }
        }
      }

      // Unexplained monolithic square pier (0.95-1.15 m) or off-grid column.
      if (recallTier === 'shifted-plan' || (d >= 0.30 && rand() < 0.42)) {
        for (let tries = 0; tries < 16; tries++) {
          const cu = quarter(2.5 + rand() * 11), cv = quarter(2.5 + rand() * 11);
          const w = rand() < 0.55 ? quarter(0.95 + rand() * 0.20) : 0.60;
          const box = { u0: cu - w / 2, v0: cv - w / 2, u1: cu + w / 2, v1: cv + w / 2 };
          if (!boxFits(box, g, placed, 1.15)) continue;
          placed.push(box);
          pillar(cu, cv, w);
          break;
        }
      }

      stampCurbs(g, placed, d);

      stampTwinMotif(g, placed);
      stampRecallChange(g, placed);
    }

    // Plan in metres out from the spine (u) and across its wing (v).
    // Flip the whole assembly, never individual joints. Neither eligibility
    // nor a failed placement consumes a draw from the ordinary floor stream.
    function buildWingV4(g) {
      const { r, k, turn, biome, batch, mass } = g;
      const { family, strength } = biome;
      const pcx = S.Arch.level0.physCx(r.cx);
      const rand = rng(hash(pcx, r.cz, 0xb109 + k * 137, r.seed));
      const outward = (turn ? r.cz : pcx) > r.macro.spine.row;
      const left = rand() < 0.5;
      const u = (d) => outward ? d : CS - d, v = (w) => left ? w : CS - w;
      const path = [];
      const step = (d, w) => path.push(turn ? [v(w), u(d)] : [u(d), v(w)]);
      // Cut the new floor at the partition lines, not the module boundary.
      // Keep these four local coordinates only when the entire batch survives.
      let carpet;
      const fit = (a, b, c, e) => {
        const lo = Math.min(u(a), u(c)), hi = Math.max(u(a), u(c));
        const near = Math.min(v(b), v(e)), far = Math.max(v(b), v(e));
        carpet = turn ? [near, lo, far, hi] : [lo, near, hi, far];
      };
      const wall = (a, b, c, e) => mass(u(outward ? a : c), v(left ? b : e),
        u(outward ? c : a), v(left ? e : b));
      const rail = (a, b, w) => wall(a, w - T, b, w + T);
      const screen = (d, a, b) => wall(d - T, a, d + T, b);
      const roll = (lo, hi) => quarter(lo + rand() * (hi - lo));

      // At the fringe the approach widens and the bay rhythm thins out.
      // The ceiling stays at its ordinary low height; only the clear span changes.
      const width = roll(2.25, 3.0) + quarter(1.25 * (1 - strength));
      const built = batch(() => {
        if (family === 'cleared-office') {
          // Two unequal runs hide a broad, unbroken carpet behind the inside
          // corner. A cross wall catches the eye straight on. Its length decides
          // how far round the turn one must walk to see the neighbouring wing.
          const outer = roll(1.75, 2.5), inner = outer + width;
          const end = roll(7, 9) + quarter(1.75 * strength);
          const gap = roll(2.25, 3.5), stop = end + gap, bend = end + gap / 2;
          const start = roll(1.5, 2.75), side = roll(1.5, 2.5);
          const axis = outer + width / 2;
          const lip = rand() < 0.55;
          if (!rail(lip ? start - T : start, end, inner) || !screen(stop, 1.5, inner + roll(1.5, 6))) return false;
          // Sometimes the outside opens into a second way in. A return at
          // the far end of the carpet can partition a shallow parallel bay.
          if (end > 8 && rand() < 0.45) {
            const cut = roll(4, end - 4);
            if (!rail(side, cut, outer) || !rail(cut + roll(1.5, 2.25), end, outer)) return false;
          } else if (!rail(side, end + roll(-1, 0.5), outer)) return false;
          const back = lip ? roll(10, 14) : 13.5;
          if (lip && !screen(start, inner + T, back)) return false;
          // Where an enclosing wall exists across the broad bay, run up
          // to it. On an open side keep the through traffic on old carpet.
          const far = turn ? (left ? 'E' : 'W') : (left ? 'S' : 'N');
          fit(lip ? start : Math.max(side, start), outer, stop, g.seam[far].every(Boolean) ? back : CS);
          step(3, axis); step(bend, axis); step(bend, 11.5); step(4.5, 11.5);
        } else {
          // Open pairs of wall ends frame the next bay without a lintel.
          // Offset their apertures in a drift or a fold; occasionally a bay
          // continues sideways instead of meeting a second partition.
          const count = 2 + Math.round(strength + rand());
          const first = roll(2.75, 4), last = roll(12, 13.25);
          const mid = roll(7.25, 8.75), skew = roll(0.75, 1.5);
          const fold = rand() < 0.5;
          let near = 0, far = CS;
          for (let i = 0; i < count; i++) {
            const t = i / (count - 1);
            const d = quarter(first + t * (last - first)) + (i && i < count - 1 ? roll(-0.5, 0.5) : 0);
            const axis = mid + quarter(skew * (fold ? i % 2 : 2 * t - 1));
            const half = (width + roll(0, 1)) / 2;
            const a = roll(1.5, 2.25);
            if (!screen(d, a, axis - half)) return false;
            near = Math.max(near, a);
            if (!i || i === count - 1 || rand() > 0.35) {
              const b = roll(13.75, 14.5);
              if (!screen(d, axis + half, b)) return false;
              far = Math.min(far, b);
            }
            if (!i) step(1, axis);
            step(d, axis);
            if (i === count - 1) step(15, axis);
          }
          fit(first, near, last, far);
        }
        return true;
      });
      return built ? { family, strength, path, carpet } : null;
    }

    // v5 fitted wings: the same two families, but every accepted plan is fitted to real
    // wall endpoints/rails and returns immutable local patches plus thresholds for neighbour
    // matching. The v4 branch above stays byte-for-byte identical for generatorRevision < 5.
    // A hall is an approach to an existing flight, never a second stair
    // generator. Invert the stamp's orthonormal basis (including mirrors).
    function hallRoute(stamp, upper, mouth) {
      const { OPEN_UP, OPEN_DN, STOREY_H } = S.Arch.level0;
      const up = stamp.routes.find(([name]) => name === 'up0')?.[1];
      if (!upper || !up || up.length !== 2 || !stamp.routes.some(([name]) => name === 'down0')) return null;
      const o = stamp.local(0,0), a = stamp.local(1,0), b = stamp.local(0,1);
      const [foot, head] = up.map(([u,v,l]) => [
        (a[0]-o[0])*(u-o[0]) + (a[1]-o[1])*(v-o[1]),
        (b[0]-o[0])*(u-o[0]) + (b[1]-o[1])*(v-o[1]), l*STOREY_H]);
      const cell = (x,z) => Math.floor(z)*CS + Math.floor(x);
      const walls = s => s.walls.concat(s.bounded, s.props);
      const below = walls(stamp), above = walls(upper);
      const blocked = (boxes,x,z,y,h,radius) => boxes.some(w =>
        x > w.x0-radius && x < w.x1+radius && z > w.z0-radius && z < w.z1+radius &&
        (w.y0 === undefined || w.y0 < y+h && (w.y1 ?? w.y0+w.h) > y));
      const safe = (x,z) => {
        const i = cell(x,z);
        return (stamp.clear[i] || Math.min(x,z,CS-x,CS-z) <= 1) && !stamp.void[i] &&
          !blocked(below,x,z,.05,1.75,.36) && !stamp.cells.some(c => c.i === i && (c.fl || c.flGx || c.flGz));
      };
      const line = (p,q,ok) => {
        const n = Math.ceil(Math.hypot(p[0]-q[0], p[1]-q[1]) * 12) || 1;
        for (let j=0; j<=n; j++) if (!ok(p[0]+(q[0]-p[0])*j/n,p[1]+(q[1]-p[1])*j/n,j/n)) return false;
        return true;
      };
      if (upper.void[cell(...head)] || blocked(above,head[0],head[1],.05,1.75,.36)) return null;
      // Check the actual line from the upper landing to the floor beside
      // the first tread, including the complete thickness of the slab.
      if (!line(head,foot,(x,z,t) => {
        const y = (STOREY_H+1.6)*(1-t)+.12*t, i = cell(x,z);
        if (y < STOREY_H && y > 2.6 && (!(stamp.open[i]&OPEN_UP) || !(upper.open[i]&OPEN_DN))) return false;
        return y < STOREY_H ? !blocked(below,x,z,y,.01,0) : !blocked(above,x,z,y-STOREY_H,.01,0);
      })) return null;
      for (const corner of [[mouth[0],foot[1],0],[foot[0],mouth[1],0]]) {
        if (line(mouth,corner,safe) && line(corner,foot,safe)) return [mouth,corner,foot,head];
      }
      return null;
    }

    function buildApproachHall(g, rand) {
      const { r, seam, turn, batch, mass } = g;
      const A = S.Arch.level0;
      for (const [i,[dx,dz]] of S.NB_CHUNK.entries()) {
        const cx = r.cx+dx, cz = r.cz+dz, c = A.connectorAt(cx,cz,r.seed);
        if (!c || c.level || c.stories < 2 || !['atrium','mezzanine'].includes(c.kind) || !c.open.some(Boolean)) continue;
        const side = S.SIDES[i], bits = seam[side], opposite = r.sys.edgeOf(r.cx,r.cz,side);
        const point = (u,v) => dx ? [dx > 0 ? u : CS-u,v] : [v,dz > 0 ? u : CS-u];
        for (let lo=0, hi; lo<CS; lo=hi) {
          hi=lo+1;
          if (!bits[lo] || !opposite[lo]) continue;
          while (hi<CS && bits[hi] && opposite[hi]) hi++;
          if (hi-lo < 2) continue;
          const mid = (lo+hi)/2;
          if (mid < 3.5 || mid > 12.5) continue;
          const mouth = point(CS+.55,mid);
          const route = hallRoute(c,A.connectorAt(cx+A.STOREY_SPAN,cz,r.seed),[mouth[0]-dx*CS,mouth[1]-dz*CS,0]);
          if (!route) continue;
          const sign = mid < 8 ? 1 : -1, offset = mid+sign*quarter(4+rand()*1.5);
          const bend = quarter(8+rand()*2), half = 1.35 + .35*(1-g.biome.strength);
          const rect = (u,v,p,q) => {
            const [x,z] = point(u,v), [xx,zz] = point(p,q);
            return [Math.min(x,xx),Math.min(z,zz),Math.max(x,xx),Math.max(z,zz)];
          };
          const rail = (u,v,p,q) => {
            const [x,z,xx,zz] = rect(u,v,p,q);
            return turn ? mass(z,x,zz,xx) : mass(x,z,xx,zz);
          };
          const inner = mid+sign*half, outer = offset-sign*half;
          if (!batch(() =>
            rail(2,offset+sign*(half-T),bend+half+T,offset+sign*(half+T)) &&
            rail(2,outer-T,bend-half-T,outer+T) &&
            rail(bend-half-T,outer+sign*T,bend-half+T,mid-sign*(half+T)) &&
            rail(bend+half-T,offset+sign*(half-T),bend+half+T,inner-sign*T) &&
            rail(bend+half+T,inner-T,14.25,inner+T) &&
            rail(bend-half+T,mid-sign*half-T,14.25,mid-sign*half+T))) return null;
          const patches = [rect(2,offset-half,bend-half,offset+half),
            rect(bend-half,mid-sign*half,bend+half,offset+sign*half), rect(bend+half,mid-half,14.25,mid+half)];
          return { ...g.biome, path: [point(2.75,offset),point(bend,offset),point(bend,mid),point(15.4,mid)],
            patches: Object.freeze(patches.map(Object.freeze)), thresholds: [],
            upperRoute: route.map(([x,z,y]) => [x+dx*CS,z+dz*CS,y]), connector: [cx,cz] };
        }
      }
      return null;
    }

    function buildWingV5(g) {
      const { r, k, turn, biome, batch, mass } = g;
      const { family, strength } = biome;
      const pcx = S.Arch.level0.physCx(r.cx);
      const rand = rng(hash(pcx, r.cz, 0xb109 + (r.historyMode ?? k) * 137, r.seed));
      const shiftedReturn = r.historyStage === 2 ? .5 : r.historyStage === 3 ? -.25 : 0;
      if (family === 'approach-hall') return buildApproachHall(g,rand);
      const outward = (turn ? r.cz : pcx) > r.macro.spine.row;
      const left = (hash(pcx,r.cz,0xb10a,r.seed) & 1) === 0;
      const u = (d) => outward ? d : CS - d;
      const v = (w) => left ? w : CS - w;
      const path = [];
      const step = (d, w) => path.push(turn ? [v(w), u(d)] : [u(d), v(w)]);
      const roll = (lo, hi) => quarter(lo + rand() * (hi - lo));
      const sideDepth = (inc) => turn
        ? (outward ? (inc ? 'S' : 'N') : (inc ? 'N' : 'S'))
        : (outward ? (inc ? 'E' : 'W') : (inc ? 'W' : 'E'));
      const sideAcross = (inc) => turn
        ? (left ? (inc ? 'E' : 'W') : (inc ? 'W' : 'E'))
        : (left ? (inc ? 'S' : 'N') : (inc ? 'N' : 'S'));
      const uSpan = (d0, d1) => {
        const a = u(d0), b = u(d1);
        return [Math.min(a, b), Math.max(a, b)];
      };
      const vSpan = (w0, w1) => {
        const a = v(w0), b = v(w1);
        return [Math.min(a, b), Math.max(a, b)];
      };
      const localRect = (d0, w0, d1, w1) => {
        const [ua, ub] = uSpan(d0, d1), [va, vb] = vSpan(w0, w1);
        return turn ? [va, ua, vb, ub] : [ua, va, ub, vb];
      };
      const localPoint = (d, w) => turn ? [v(w), u(d)] : [u(d), v(w)];

      // buildWalls excludes connectors, reserved relief and spine lanes before
      // attempting a wing. Keep floor cuts in the same coordinates as its walls.
      const width = roll(2.25, 3.0) + quarter(1.25 * (1 - strength));
      const boxes = [];
      const addBox = (d0, w0, d1, w1) => {
        if (!(d1 - d0 > 1e-9 && w1 - w0 > 1e-9)) return false;
        if (d0 < -1e-9 || d1 > CS + 1e-9 || w0 < -1e-9 || w1 > CS + 1e-9) return false;
        boxes.push({ d0, d1, w0, w1 });
        return true;
      };
      const rail = (a, b, w) => addBox(Math.min(a, b), w - T, Math.max(a, b), w + T);
      const screen = (d, a, b) => addBox(d - T, Math.min(a, b), d + T, Math.max(a, b));
      const mergeStrip = (strips, d0, d1, w0, w1) => {
        if (!(d1 - d0 > 1e-9 && w1 - w0 > 1e-9)) return;
        const prev = strips[strips.length - 1];
        if (prev && Math.abs(prev.w0 - w0) < 1e-9 && Math.abs(prev.w1 - w1) < 1e-9 &&
            Math.abs(prev.d1 - d0) < 1e-9) {
          prev.d1 = d1;
        } else strips.push({ d0, d1, w0, w1 });
      };

      let result = null;
      const built = batch(() => {
        const strips = [];
        const tSpecs = [];
        if (family === 'cleared-office') {
          // Two unequal runs hide a broad carpet behind the inside corner; the cross
          // screen's end sets the real blind turn and the outer rail break (when
          // present) is the wall-end pair offered to a neighbouring wing.
          const outer = roll(1.75, 2.5), inner = outer + width;
          const end = roll(7, 9) + quarter(1.75 * strength);
          const stop = end + roll(2.25, 3.5);
          const start = roll(1.5, 2.75), side = roll(1.5, 2.5);
          const axis = outer + width / 2;
          const lip = rand() < 0.55;
          const innerStart = start - T;
          if (!rail(innerStart, end, inner)) return false;
          const farBound = roll(11.5, 14);
          if (!screen(stop, outer - T, farBound + T)) return false;
          let cut = null, cut2 = null, sideEnd = null;
          if (end > 8 && rand() < 0.45) {
            cut = roll(4, end - 4);
            const cutGap = roll(1.5, 2.25);
            cut2 = cut + cutGap;
            if (!rail(side, cut, outer)) return false;
            if (!rail(cut2, end, outer)) return false;
          } else {
            sideEnd = end + roll(-1, 0.5);
            if (!rail(side, sideEnd, outer)) return false;
          }
          // Close the long edge across the visitor's gaze. An occasional
          // secondary exit is around the corner, never straight down the lane.
          if (!rail(start + T, stop - T, farBound)) return false;
          if (!screen(start, inner + T, lip ? farBound + T : farBound - 2.5 + shiftedReturn)) return false;
          if (!lip && !screen(start, farBound - .65, farBound + T)) return false;
          mergeStrip(strips, start, end, inner, farBound);
          const corrStart = Math.max(side, innerStart);
          mergeStrip(strips, corrStart, end, outer, inner);
          mergeStrip(strips, end, stop, outer, farBound);
          if (cut !== null) {
            tSpecs.push({ side: sideAcross(false), lo: uSpan(cut, cut2)[0], hi: uSpan(cut, cut2)[1],
              d: (cut + cut2) / 2, w: (outer + inner) / 2 });
          }
          const reveal = end + .425;
          step(3, axis); step(reveal, axis); step(reveal, farBound - 1); step(start + 1.5, farBound - 1);
        } else {
          // Open pairs of wall ends frame offset bays without a lintel. v5 keeps both
          // wall ends real and offsets their apertures so no depth-aligned tunnel exists.
          const count = 2 + Math.round(strength + rand());
          const first = roll(2.75, 4), last = roll(12, 13.25);
          const fold = rand() < 0.5;
          const screens = [];
          for (let i = 0; i < count; i++) {
            const t = count === 1 ? 0 : i / (count - 1);
            const d = quarter(first + t * (last - first)) + (i && i < count - 1 ? roll(-0.5, 0.5) : 0);
            const a = roll(1.5, 2.25);
            const b = roll(13.75, 14.5);
            const half = (width + roll(0, 0.5)) / 2;
            screens.push({ i, t, d, a, b, half });
          }
          const minSeg = 1.15;
          let cLo = -Infinity, cHi = Infinity;
          for (const s of screens) {
            cLo = Math.max(cLo, s.a + s.half + minSeg);
            cHi = Math.min(cHi, s.b - s.half - minSeg);
          }
          cLo = Math.ceil(cLo * 4 - 1e-9) / 4;
          cHi = Math.floor(cHi * 4 + 1e-9) / 4;
          const maxHalf = Math.max(...screens.map((s) => s.half));
          if (!(cHi - cLo > maxHalf * 2 + 0.25)) return false;
          const dir = rand() < 0.5 ? 1 : 0;
          let axes;
          if (fold) {
            axes = screens.map((s, i) => ((i & 1) === 0) ? cLo : cHi);
          } else {
            axes = screens.map((s, i) => {
              const t = count === 1 ? 0 : i / (count - 1);
              const c = cLo + (cHi - cLo) * (dir ? t : 1 - t);
              return Math.min(cHi, Math.max(cLo, quarter(c)));
            });
            axes[0] = dir ? cLo : cHi;
            axes[count - 1] = dir ? cHi : cLo;
          }
          // Reject any plan whose apertures still share a straight depth line.
          let commonLo = -Infinity, commonHi = Infinity;
          for (let i = 0; i < count; i++) {
            commonLo = Math.max(commonLo, axes[i] - screens[i].half);
            commonHi = Math.min(commonHi, axes[i] + screens[i].half);
          }
          if (!(commonLo > commonHi + 0.2)) return false;
          for (let i = 0; i < count; i++) {
            const s = screens[i], c = axes[i];
            const leftEnd = c - s.half, rightEnd = c + s.half;
            if (!screen(s.d, s.a, leftEnd)) return false;
            if (!screen(s.d, rightEnd, s.b)) return false;
            s.leftEnd = leftEnd; s.rightEnd = rightEnd; s.axis = c;
            if (!i) step(1, c);
            else {
              // Clear the jamb before crossing to the next aperture.
              const mid = (screens[i - 1].d + s.d) / 2;
              step(mid, axes[i - 1]);
              step(mid, c);
            }
            step(s.d, c);
            if (i === count - 1) step(15, c);
          }
          // Bays sweep between real screen lines; each span comes from the two real
          // screen wall extents, split when it changes and merged when equal.
          for (let i = 0; i < count - 1; i++) {
            const s0 = screens[i], s1 = screens[i + 1];
            const near = Math.max(s0.a, s1.a) + T, far = Math.min(s0.b, s1.b) - T;
            // Side returns meet the backs of the paired screens. Leave
            // a real side opening only between two facing wall ends.
            for (const edge of [near, far]) {
              const lo = s0.d + T, hi = s1.d - T;
              if (hi - lo > 2.9 && rand() < .65) {
                const opening = roll(lo + .55, hi - 2.35);
                const shifted = Math.max(lo + .55, Math.min(hi - 2.35, opening + shiftedReturn));
                if (!rail(lo, shifted, edge) || !rail(shifted + 1.8, hi, edge)) return false;
              } else if (!rail(lo, hi, edge)) return false;
            }
            mergeStrip(strips, s0.d, s1.d, near, far);
          }
          for (let i = 0; i < count; i++) {
            const s = screens[i];
            if (i !== 0 && i !== count - 1) continue;
            const after = i < count - 1;
            const refD = after ? (s.d + screens[i + 1].d) / 2 : (screens[i - 1].d + s.d) / 2;
            tSpecs.push({
              side: sideDepth(after ? false : true),
              lo: vSpan(s.leftEnd, s.rightEnd)[0], hi: vSpan(s.leftEnd, s.rightEnd)[1],
              d: refD, w: s.axis,
            });
          }
        }
        if (!strips.length || strips.length > 4) return false;
        const fitted = [];
        for (const st of strips) {
          const [x0, z0, x1, z1] = localRect(st.d0, st.w0, st.d1, st.w1);
          if (!(x0 >= -1e-9 && z0 >= -1e-9 && x1 <= CS + 1e-9 && z1 <= CS + 1e-9 && x1 > x0 && z1 > z0)) return false;
          fitted.push([x0, z0, x1, z1]);
        }
        if (!fitted.length || fitted.length > 4) return false;
        for (const q of fitted) {
          if (!(q[0] >= 0 && q[1] >= 0 && q[2] <= CS && q[3] <= CS && q[2] > q[0] && q[3] > q[1])) return false;
        }
        const resolvePatch = (d, w) => {
          const [px, pz] = localPoint(d, w);
          for (let pi = 0; pi < fitted.length; pi++) {
            const q = fitted[pi];
            if (px >= q[0] - 1e-9 && px <= q[2] + 1e-9 && pz >= q[1] - 1e-9 && pz <= q[3] + 1e-9) return pi;
          }
          return -1;
        };
        const thresholds = [];
        for (const t of tSpecs) {
          if (!(t.hi > t.lo)) continue;
          const pi = resolvePatch(t.d, t.w);
          if (pi < 0) continue;
          thresholds.push({ side: t.side, lo: t.lo, hi: t.hi, patch: pi });
        }
        for (const b of boxes) {
          if (!mass(u(outward ? b.d0 : b.d1), v(left ? b.w0 : b.w1),
                    u(outward ? b.d1 : b.d0), v(left ? b.w1 : b.w0))) return false;
        }
        result = { path: path.slice(), patches: fitted, thresholds };
        return true;
      });
      if (!built || !result) return null;
      const patches = result.patches.map((q) => Object.freeze([q[0], q[1], q[2], q[3]]));
      const thresholds = Object.freeze(result.thresholds.map(t => Object.freeze(t)));
      return { family, strength, path: result.path, patches: Object.freeze(patches), thresholds };
    }

    function buildWing(g) {
      const rev = (g.r && g.r.sys && g.r.sys.generatorRevision) || 0;
      return rev >= 5 ? buildWingV5(g) : buildWingV4(g);
    }

    // One side of a rectangular ring at `fixed` from a to b, with an opening [g0, g1] or a viewing slit.
    function ringSide(g, alongU, fixed, a, b, opening, slitMode) {
      const emit = (p0, p1) => {
        if (p1 - p0 < 0.55) return;
        if (alongU) g.h(p0, p1, fixed);
        else g.v(p0, p1, fixed);
      };
      if (!opening) {
        if (slitMode && b - a >= 2.6) emitSlitWall(g, alongU, fixed, a - T, b + T, slitMode);
        else emit(a - T, b + T);
        return;
      }
      emit(a - T, opening[0]);
      emit(opening[1], b + T);
    }
    const openingAt = (c, w, a, b) => {
      const lo = clamp(c - w / 2, a + 1.0, b - 1.0 - w);
      return [lo, lo + w];
    };

    // Nested chambers — 3 distinct asymmetric sub-archetypes so adjacent nested-chamber modules
    // never look like identical centered donuts:
    //   0: Windowed Panopticon (misaligned rings with eye-slot / floor-slot viewing cuts + decoy closet)
    //   1: Colliding Double-Box (two adjoining rooms separated by an eye-slot / chest-high screen)
    //   2: Spiral Snail (asymmetric C-inside-C spiral with clerestory partition & dead-end pocket)
    function buildNestedChambers(g) {
      const { r, rand, storeyRand, h, v, pillar, stub, lane, free, margin } = g;
      const placed = [];
      const uLo = Math.max(margin.u0 + T, 1.75), uHi = Math.min(CS - margin.u1 - T, 14.25);
      const vLo = Math.max(margin.v0 + T, 1.75), vHi = Math.min(CS - margin.v1 - T, 14.25);
      const variant = hash(S.Arch.level0.physCx(r.cx), r.cz, 0x5c10, r.seed) % 3;

      if (variant === 1) {
        // Colliding Double-Box: two misaligned rectangular chambers sharing a slotted dividing wall.
        const alongU = (rand() < 0.5) !== !!(storeyRand && storeyRand() < 0.4);
        const totalL = quarter(9.0 + rand() * 2.5), dA = quarter(5.25 + rand() * 2.25), dB = quarter(4.75 + rand() * 2.0);
        const split = quarter(totalL * (0.42 + rand() * 0.16));
        const a0 = quarter(clamp(8 - totalL / 2 + (rand() - 0.5) * 2.0, alongU ? uLo : vLo, (alongU ? uHi : vHi) - totalL));
        const a1 = a0 + totalL, aMid = a0 + split;
        const bLo = alongU ? vLo : uLo, bHi = alongU ? vHi : uHi;
        const b0A = quarter(clamp(4.0 + rand() * 3.0, bLo, bHi - dA));
        const b0B = quarter(clamp(b0A + (rand() < 0.5 ? 1.5 : -1.5), bLo, bHi - dB));
        const b1A = b0A + dA, b1B = b0B + dB;
        const box = alongU
          ? { u0: a0 - T, v0: Math.min(b0A, b0B) - T, u1: a1 + T, v1: Math.max(b1A, b1B) + T }
          : { u0: Math.min(b0A, b0B) - T, v0: a0 - T, u1: Math.max(b1A, b1B) + T, v1: a1 + T };
        if (!free(box.u0, box.v0, box.u1, box.v1) || (lane && box.v0 < lane[1] + LANE_CLEAR && box.v1 > lane[0] - LANE_CLEAR)) {
          return buildOpenFloor(g);
        }
        placed.push(box);
        const gapW = 2.0;
        // Box A: opens outward on its far end, closed on flanks with a viewing slit on one side.
        ringSide(g, !alongU, a0, b0A, b1A, openingAt((b0A + b1A) / 2, gapW, b0A, b1A), null);
        ringSide(g, alongU, b0A, a0, aMid, null, rand() < 0.5 ? 'floor-slot' : null);
        ringSide(g, alongU, b1A, a0, aMid, null, null);
        // Shared dividing wall with an eye-slot or chest-high screen so you see straight between boxes!
        const shLo = Math.min(b0A, b0B), shHi = Math.max(b1A, b1B);
        ringSide(g, !alongU, aMid, shLo, shHi, null, rand() < 0.65 ? 'eye-slot' : 'chest');
        // Box B: opens on one flank into the maze, holds a massive square pier or low stub inside.
        ringSide(g, !alongU, a1, b0B, b1B, null, rand() < 0.45 ? 'clerestory' : null);
        ringSide(g, alongU, b0B, aMid, a1, openingAt((aMid + a1) / 2, gapW, aMid, a1), null);
        ringSide(g, alongU, b1B, aMid, a1, null, null);
        const cuB = alongU ? (aMid + a1) / 2 : (b0B + b1B) / 2, cvB = alongU ? (b0B + b1B) / 2 : (aMid + a1) / 2;
        if (rand() < 0.6) pillar(quarter(cuB), quarter(cvB), 1.05);
        else stub(cuB - 0.9, cvB - T, cuB + 0.9, cvB + T, 0, 0.86);
        stampRecallChange(g, placed);
        return;
      }

      if (variant === 2) {
        // Asymmetric Spiral Snail: 3 nested C-layers offset hard toward a corner, forcing a 270°
        // corkscrew past a clerestory / eye-slot inner wall and a sealed dead-end trap pocket.
        const ow = quarter(8.25 + rand() * 3.0), od = quarter(8.25 + rand() * 3.0);
        const biasU = rand() < 0.5 ? uLo + 0.25 : uHi - ow - 0.25;
        const biasV = rand() < 0.5 ? vLo + 0.25 : vHi - od - 0.25;
        const u0 = quarter(clamp(biasU, uLo, uHi - ow)), v0 = quarter(clamp(biasV, vLo, vHi - od));
        const u1 = u0 + ow, v1 = v0 + od;
        if (!free(u0 - T, v0 - T, u1 + T, v1 + T) || (lane && v0 - T < lane[1] + LANE_CLEAR && v1 + T > lane[0] - LANE_CLEAR)) {
          return buildOpenFloor(g);
        }
        placed.push({ u0: u0 - T, v0: v0 - T, u1: u1 + T, v1: v1 + T });
        const step = quarter(1.70 + rand() * 0.35);
        const flip = (rand() < 0.5) !== !!(storeyRand && storeyRand() < 0.5);
        // Outer shell open on W (or E if flip), solid N/S/far with an eye-slot on one solid wall.
        ringSide(g, true, v0, u0, u1, null, 'eye-slot');
        ringSide(g, true, v1, u0, u1, null, null);
        ringSide(g, false, flip ? u1 : u0, v0, v1, openingAt((v0 + v1) / 2, 2.1, v0, v1), null);
        ringSide(g, false, flip ? u0 : u1, v0, v1, null, rand() < 0.5 ? 'floor-slot' : null);
        // Inner snail wall wrapping 3 sides (open on N or S so you turn 90° inside).
        const iu0 = u0 + step, iu1 = u1 - step, iv0 = v0 + step, iv1 = v1 - step;
        if (iu1 - iu0 >= 3.2 && iv1 - iv0 >= 3.2) {
          const openNorth = rand() < 0.5;
          ringSide(g, true, openNorth ? iv1 : iv0, iu0, iu1, null, 'clerestory');
          ringSide(g, false, iu0, iv0, iv1, null, null);
          ringSide(g, false, iu1, iv0, iv1, null, null);
          // Core stub or pier inside the snail's eye.
          const mu = (iu0 + iu1) / 2, mv = (iv0 + iv1) / 2;
          if (rand() < 0.5) pillar(quarter(mu), quarter(mv), 0.92);
          else stub(mu - 1.0, mv - T, mu + 1.0, mv + T, 0, 1.24);
        }
        stampRecallChange(g, placed);
        return;
      }

      // Variant 0: Windowed Panopticon Chamber (off-center outer + inner ring with eye-slot/floor-slot).
      const ow = quarter(7.75 + rand() * 3.5), od = quarter(7.75 + rand() * 3.5);
      const u0 = quarter(clamp(8 - ow / 2 + (rand() - 0.5) * 3.0, uLo, uHi - ow));
      const v0 = quarter(clamp(8 - od / 2 + (rand() - 0.5) * 3.0, vLo, vHi - od));
      const u1 = u0 + ow, v1 = v0 + od;
      if (!free(u0 - T, v0 - T, u1 + T, v1 + T) || (lane && v0 - T < lane[1] + LANE_CLEAR && v1 + T > lane[0] - LANE_CLEAR)) {
        return buildOpenFloor(g);
      }
      placed.push({ u0: u0 - T, v0: v0 - T, u1: u1 + T, v1: v1 + T });

      const outerOnU = (rand() < 0.5) !== !!(storeyRand && storeyRand() < 0.5);
      const gapW = quarter(2.0 + rand() * 0.45);
      const gA = quarter((outerOnU ? u0 + u1 : v0 + v1) / 2 + (rand() - 0.5) * 2.5);
      const gB = quarter((outerOnU ? u0 + u1 : v0 + v1) / 2 + (rand() - 0.5) * 2.5);
      const slitA = rand() < 0.65 ? 'eye-slot' : 'floor-slot';
      const slitB = rand() < 0.5 ? 'clerestory' : 'eye-slot';
      if (outerOnU) {
        ringSide(g, true, v0, u0, u1, openingAt(gA, gapW, u0, u1), null);
        ringSide(g, true, v1, u0, u1, openingAt(gB, gapW, u0, u1), null);
        ringSide(g, false, u0, v0, v1, null, slitA);
        ringSide(g, false, u1, v0, v1, null, rand() < 0.5 ? slitB : null);
      } else {
        ringSide(g, false, u0, v0, v1, openingAt(gA, gapW, v0, v1), null);
        ringSide(g, false, u1, v0, v1, openingAt(gB, gapW, v0, v1), null);
        ringSide(g, true, v0, u0, u1, null, slitA);
        ringSide(g, true, v1, u0, u1, null, rand() < 0.5 ? slitB : null);
      }

      const inset = () => quarter(1.65 + rand() * 1.35);
      const iu0 = u0 + inset(), iu1 = u1 - inset(), iv0 = v0 + inset(), iv1 = v1 - inset();
      if (iu1 - iu0 >= 3.5 && iv1 - iv0 >= 3.5) {
        const igW = quarter(1.65 + rand() * 0.35);
        const midU = (iu0 + iu1) / 2, midV = (iv0 + iv1) / 2;
        const openBoth = rand() < 0.5;
        const across = outerOnU ? midV : midU, inner = [across - igW / 2, across + igW / 2];
        if (outerOnU) {
          ringSide(g, false, iu0, iv0, iv1, inner, null);
          ringSide(g, false, iu1, iv0, iv1, openBoth ? inner : null, openBoth ? null : 'eye-slot');
          ringSide(g, true, iv0, iu0, iu1, null, 'eye-slot');
          ringSide(g, true, iv1, iu0, iu1, null, rand() < 0.5 ? 'floor-slot' : null);
        } else {
          ringSide(g, true, iv0, iu0, iu1, inner, null);
          ringSide(g, true, iv1, iu0, iu1, openBoth ? inner : null, openBoth ? null : 'eye-slot');
          ringSide(g, false, iu0, iv0, iv1, null, 'eye-slot');
          ringSide(g, false, iu1, iv0, iv1, null, rand() < 0.5 ? 'floor-slot' : null);
        }
        const cu = quarter(midU + (rand() - 0.5) * 0.7), cv = quarter(midV + (rand() - 0.5) * 0.7);
        if (rand() < 0.5) pillar(cu, cv, 0.88);
        else stub(midU - 0.9, midV - T, midU + 0.9, midV + T, 0, rand() < 0.5 ? 0.85 : 1.26);
      }
      stampRecallChange(g, placed);
    }

    // Baffles — 3 distinct claustrophobic variants:
    //   0: Windowed Sawtooth Baffles (4-6 tighter 1.15-1.45 m clear zigzag aisles with viewing slots)
    //   1: Monolith Pinch Gauntlet (two 1.10 m square piers creating a tight 1.05 m throat + blinder)
    //   2: Elbow Maze (3 nested L-baffles wrapping a corner with a decoy pocket)
    function buildBafflePinch(g) {
      const { r, rand, storeyRand, recallTier, h, v, pillar, stub, margin } = g;
      const placed = [];
      const variant = hash(S.Arch.level0.physCx(r.cx), r.cz, 0x5c20, r.seed) % 3;

      if (variant === 1) {
        // Monolith Pinch Gauntlet: two massive 1.10 m square blocks flanking a 1.05-1.15 m throat,
        // leading straight into a blinder wall and chest-high / jumpable cross hurdles.
        const alongU = rand() < 0.5;
        const cU = quarter(6.5 + rand() * 3.0), cV = quarter(6.5 + rand() * 3.0);
        const pw = 1.10, throat = quarter(1.05 + rand() * 0.15);
        const offset = (pw + throat) / 2;
        const box = alongU
          ? { u0: cU - 3.6, v0: cV - offset - pw / 2 - 0.2, u1: cU + 3.6, v1: cV + offset + pw / 2 + 0.2 }
          : { u0: cU - offset - pw / 2 - 0.2, v0: cV - 3.6, u1: cU + offset + pw / 2 + 0.2, v1: cV + 3.6 };
        if (!boxFits(box, g, placed, 0.9)) return buildOpenFloor(g);
        placed.push(box);
        if (alongU) {
          pillar(cU, cV - offset, pw);
          pillar(cU, cV + offset, pw);
          // Approach funnel walls and immediate blinder wall on the far side of the throat!
          emitSlitWall(g, false, cU - 2.35, cV - offset - 1.4, cV + offset + 1.4, rand() < 0.5 ? 'eye-slot' : null);
          // A shifted plan hangs the far blinder as a crouch-under wall.
          emitSlitWall(g, false, cU + 2.15, cV - 1.6, cV + 1.6, recallTier === 'shifted-plan' ? 'crouch' : rand() < 0.5 ? 'floor-slot' : null);
          stub(cU - 1.15, cV - offset - pw / 2 - 1.35, cU + 1.15, cV - offset - pw / 2 - 1.35 + WALL_T, 0, 0.88);
        } else {
          pillar(cU - offset, cV, pw);
          pillar(cU + offset, cV, pw);
          emitSlitWall(g, true, cV - 2.35, cU - offset - 1.4, cU + offset + 1.4, rand() < 0.5 ? 'eye-slot' : null);
          emitSlitWall(g, true, cV + 2.15, cU - 1.6, cU + 1.6, recallTier === 'shifted-plan' ? 'crouch' : rand() < 0.5 ? 'floor-slot' : null);
          stub(cU - offset - pw / 2 - 1.35, cV - 1.15, cU - offset - pw / 2 - 1.35 + WALL_T, cV + 1.15, 0, 0.88);
        }
        // Add 2-3 peripheral walls so the rest of the chunk feels fractured, not bare.
        for (let extra = 0; extra < 3; extra++) {
          for (let tries = 0; tries < 14; tries++) {
            const eu = rand() < 0.5, l2 = quarter(2.75 + rand() * 2.5);
            const u = quarter(2.5 + rand() * 11), vv = quarter(2.5 + rand() * 11);
            const b = eu ? { u0: u - l2 / 2, v0: vv - T, u1: u + l2 / 2, v1: vv + T }
              : { u0: u - T, v0: vv - l2 / 2, u1: u + T, v1: vv + l2 / 2 };
            if (!boxFits(b, g, placed, 1.15)) continue;
            placed.push(b);
            if (eu) h(b.u0, b.u1, vv); else v(b.v0, b.v1, u);
            break;
          }
        }
        stampTwinMotif(g, placed);
        stampRecallChange(g, placed);
        return;
      }

      if (variant === 2) {
        // Elbow Maze: 3 nested L-baffles wrapping one quadrant, forcing tight 90° hairpins.
        const sx = rand() < 0.5 ? 1 : -1, sz = rand() < 0.5 ? 1 : -1;
        const ox = sx > 0 ? Math.max(margin.u0 + 0.5, 2.25) : Math.min(CS - margin.u1 - 0.5, 13.75);
        const oz = sz > 0 ? Math.max(margin.v0 + 0.5, 2.25) : Math.min(CS - margin.v1 - 0.5, 13.75);
        const pitch = quarter(1.75 + rand() * 0.25);
        const span = quarter(8.25 + rand() * 2.25);
        const box = {
          u0: Math.min(ox, ox + sx * span) - T, v0: Math.min(oz, oz + sz * span) - T,
          u1: Math.max(ox, ox + sx * span) + T, v1: Math.max(oz, oz + sz * span) + T,
        };
        if (!boxFits(box, g, placed, 0.7)) return buildOpenFloor(g);
        placed.push(box);
        for (let i = 0; i < 3; i++) {
          const inset = i * pitch;
          const lu = span - inset, lv = span - inset;
          if (lu < 2.2 || lv < 2.2) break;
          const flip = (i & 1) === 1;
          const cu = ox + sx * inset, cv = oz + sz * inset;
          const uEnd = ox + sx * (span - (flip ? 1.65 : 0)), vEnd = oz + sz * (span - (flip ? 0 : 1.65));
          const uLo = Math.min(cu - sx * T, uEnd), uHi = Math.max(cu - sx * T, uEnd);
          const vLo = Math.min(cv - sz * T, vEnd), vHi = Math.max(cv - sz * T, vEnd);
          if (i === 1) emitSlitWall(g, true, cv, uLo, uHi, rand() < 0.5 ? 'eye-slot' : 'clerestory');
          else h(uLo, uHi, cv);
          v(vLo, vHi, cu);
        }
        // Core chunky column in the inner elbow.
        const coreU = quarter(ox + sx * (span - 1.25)), coreV = quarter(oz + sz * (span - 1.25));
        pillar(coreU, coreV, 0.78);
        stampTwinMotif(g, placed);
        stampRecallChange(g, placed);
        return;
      }

      // Variant 0: Tighter Windowed Zigzag Baffles (4-6 walls, 1.10-1.45 m clear aisles, eye-slot).
      const alongU = rand() < 0.5;
      const nWalls = 4 + ((rand() * 3) | 0);
      const pitch = quarter(1.55 + rand() * 0.35); // 1.10-1.45 m clear!
      const span = pitch * (nWalls - 1);
      const base = quarter(8 - span / 2 + (rand() - 0.5) * 2.5);
      const longLo = alongU ? Math.max(margin.u0, 1.75) : Math.max(margin.v0, 1.75);
      const longHi = CS - (alongU ? Math.max(margin.u1, 1.75) : Math.max(margin.v1, 1.75));
      const squeeze = quarter(1.45 + rand() * 0.45);
      const baffles = [];
      for (let i = 0; i < nWalls; i++) {
        const at = quarter(base + i * pitch);
        const flip = ((i & 1) === 0) !== !!(storeyRand && storeyRand() < 0.35);
        const a = flip ? longLo : longLo + squeeze;
        const b = flip ? longHi - squeeze : longHi;
        const box = alongU ? { u0: a, v0: at - T, u1: b, v1: at + T } : { u0: at - T, v0: a, u1: at + T, v1: b };
        if (!boxFits(box, g, placed, 0.65)) continue;
        placed.push(box);
        baffles.push({ a, b, at });
      }
      if (baffles.length < 2) return buildOpenFloor(g);
      const slitIdx = 1 + ((rand() * Math.max(1, baffles.length - 2)) | 0);
      const slitMode = rand() < 0.55 ? 'eye-slot' : rand() < 0.8 ? 'floor-slot' : 'clerestory';
      for (let i = 0; i < baffles.length; i++) {
        const { a, b, at } = baffles[i];
        if (i === slitIdx) emitSlitWall(g, alongU, at, a, b, slitMode);
        else if (alongU) h(a, b, at);
        else v(a, b, at);
      }
      if (rand() < 0.72) {
        const at = quarter(base - pitch * 0.95);
        const mid = (longLo + longHi) / 2;
        const box = alongU ? { u0: mid - 1.75, v0: at - T, u1: mid + 1.75, v1: at + T }
          : { u0: at - T, v0: mid - 1.75, u1: at + T, v1: mid + 1.75 };
        if (boxFits(box, g, placed, 0.95) && stub(box.u0, box.v0, box.u1, box.v1, 0, rand() < 0.45 ? 0.58 : 1.24)) placed.push(box);
      }
      stampTwinMotif(g, placed);
      stampRecallChange(g, placed);
    }

    // Twin lanes — 3 distinct claustrophobic corridor variants:
    //   0: Windowed Dead-End Sliver (narrow through-lane + capped dead-end sliver with 2 viewing slots!)
    //   1: Trident Decoy Hall (3 parallel narrow lanes: 2 capped dead ends of different lengths, 1 exit!)
    //   2: Comb / Cubby Corridor (narrow hallway lined with 3 alternating useless 1.25 m deep alcoves)
    function buildTwinLanes(g) {
      const { r, rand, h, v, stub, lane, margin } = g;
      const placed = [];
      const variant = hash(S.Arch.level0.physCx(r.cx), r.cz, 0x5c30, r.seed) % 3;
      const alongU = !lane || rand() < 0.72;
      const len = quarter(8.25 + rand() * 3.5);
      const a0 = quarter(clamp(8 - len / 2 + (rand() - 0.5) * 1.75,
        alongU ? margin.u0 + 0.3 : margin.v0 + 0.3,
        CS - (alongU ? margin.u1 + 0.3 : margin.v1 + 0.3) - len));
      const a1 = a0 + len;
      const run = (from, to, at) => alongU ? h(from, to, at) : v(from, to, at);

      const pickCenter = (needHalf) => {
        let center = quarter(8 + (rand() - 0.5) * 3.0);
        if (lane) {
          const above = CS - margin.v1 - (lane[1] + LANE_CLEAR);
          const below = (lane[0] - LANE_CLEAR) - margin.v0;
          if (above >= needHalf * 2 + 0.4 && (above >= below || rand() < 0.5)) center = quarter(lane[1] + LANE_CLEAR + needHalf + 0.2);
          else if (below >= needHalf * 2 + 0.4) center = quarter(margin.v0 + needHalf + 0.2);
        }
        return center;
      };

      if (variant === 1) {
        // Trident Decoy Hall: 3 tight parallel lanes (1.10-1.25 m clear), 2 capped dead ends!
        const w1 = 1.55, w2 = 1.55, w3 = 1.55;
        const center = pickCenter(2.6);
        const p0 = quarter(center - w1 - w2 / 2), p1 = quarter(center - w2 / 2);
        const p2 = quarter(center + w2 / 2), p3 = quarter(center + w2 / 2 + w3);
        const fullBox = alongU
          ? { u0: a0 - T, v0: p0 - T, u1: a1 + T, v1: p3 + T }
          : { u0: p0 - T, v0: a0 - T, u1: p3 + T, v1: a1 + T };
        if (!boxFits(fullBox, g, placed, 0.5)) return buildOpenFloor(g);
        placed.push(fullBox);
        // Which lane exits and which end caps belong to the place; a shifted plan swaps them.
        const capEnd = placeFlip(g, 0x5c34);
        const exitBase = hash(S.Arch.level0.physCx(r.cx), r.cz, 0x5c35, r.seed) % 3;
        const exitLane = g.recallTier === 'shifted-plan' ? (exitBase + 1 + (r.cz & 1)) % 3 : exitBase;
        run(a0, a1, p0);
        emitSlitWall(g, alongU, p1, a0, a1, 'eye-slot');
        emitSlitWall(g, alongU, p2, a0, a1, rand() < 0.5 ? 'floor-slot' : 'eye-slot');
        run(a0, a1, p3);
        const capWall = (lo, hi, pos) => { if (alongU) v(lo + T, hi - T, pos); else h(lo + T, hi - T, pos); };
        const capA = capEnd ? a1 - T : a0 + T;
        const capMid = quarter(capEnd ? a0 + len * 0.48 : a1 - len * 0.48);
        if (exitLane !== 0) capWall(p0, p1, capA);
        if (exitLane !== 1) capWall(p1, p2, exitLane === 0 ? capMid : capA);
        if (exitLane !== 2) capWall(p2, p3, exitLane === 0 ? capA : capMid);
        stampRecallChange(g, placed);
        return;
      }

      if (variant === 2) {
        // Comb / Cubby Corridor: narrow 1.30 m corridor lined with 3 useless 1.35 m deep square closets!
        const hallW = 1.75, alcD = 1.55;
        const center = pickCenter(2.4);
        const p0 = quarter(center - hallW / 2), p1 = quarter(center + hallW / 2), p2 = quarter(p1 + alcD);
        const fullBox = alongU
          ? { u0: a0 - T, v0: p0 - T, u1: a1 + T, v1: p2 + T }
          : { u0: p0 - T, v0: a0 - T, u1: p2 + T, v1: a1 + T };
        if (!boxFits(fullBox, g, placed, 0.5)) return buildOpenFloor(g);
        placed.push(fullBox);
        // Solid opposite wall with a clerestory or eye-slot cutout.
        emitSlitWall(g, alongU, p0, a0, a1, rand() < 0.5 ? 'clerestory' : 'eye-slot');
        // Back wall of the cubbies.
        run(a0 - T, a1 + T, p2);
        // Divider ribs creating 3-4 distinct square cubbies (each clear width >= 1.25 m).
        const nCub = Math.max(3, Math.min(4, Math.floor(len / 2.2)));
        const cellW = len / nCub;
        for (let i = 0; i <= nCub; i++) {
          const at = quarter(a0 + i * cellW);
          if (alongU) v(p1 - T, p2 + T, at); else h(p1 - T, p2 + T, at);
        }
        // Put a waist-high jumpable sill across the middle cubby entrance!
        const mid0 = quarter(a0 + cellW + T), mid1 = quarter(a0 + 2 * cellW - T);
        if (mid1 - mid0 >= 0.85) {
          if (alongU) stub(mid0, p1 - T, mid1, p1 + T, 0, 0.86);
          else stub(p1 - T, mid0, p1 + T, mid1, 0, 0.86);
        }
        stampRecallChange(g, placed);
        return;
      }

      // Variant 0: Windowed Twin Lanes (through-lane + dead-end sliver separated by 2 viewing windows).
      const laneW = quarter(1.55 + rand() * 0.30);
      const sliverW = quarter(1.35 + rand() * 0.25);
      const center = pickCenter(2.1);
      const p0 = quarter(center - laneW), p1 = center, p2 = quarter(center + sliverW);
      const fullBox = alongU
        ? { u0: a0 - T, v0: p0 - T, u1: a1 + T, v1: p2 + T }
        : { u0: p0 - T, v0: a0 - T, u1: p2 + T, v1: a1 + T };
      if (!boxFits(fullBox, g, placed, 0.5)) return buildOpenFloor(g);
      placed.push(fullBox);

      const mid = quarter((a0 + a1) / 2);
      run(a0, a1, p0);
      // Dividing wall between the live corridor and the dead-end sliver: two viewing slits OR a low-wall breach!
      if (placeFlip(g, 0x5c32, 0.65) && len >= 7.5) {
        emitSlitWall(g, alongU, p1, a0, mid - 0.15, 'eye-slot');
        emitSlitWall(g, alongU, p1, mid + 0.15, a1, rand() < 0.5 ? 'eye-slot' : 'floor-slot');
      } else {
        const cutHalf = 1.35;
        run(a0, mid - cutHalf, p1);
        run(mid + cutHalf, a1, p1);
        if (alongU) stub(mid - cutHalf + 0.25, p1 - T, mid + cutHalf - 0.25, p1 + T, 0, rand() < 0.5 ? 0.88 : 1.26);
        else stub(p1 - T, mid - cutHalf + 0.25, p1 + T, mid + cutHalf - 0.25, 0, rand() < 0.5 ? 0.88 : 1.26);
      }
      run(a0, a1, p2);
      // The capped end belongs to the place; a shifted plan swaps which twin lane is open.
      const capAt = placeFlip(g, 0x5c31) ? a1 - T : a0 + T;
      if (alongU) v(p1 + T, p2 - T, capAt);
      else h(p1 + T, p2 - T, capAt);

      for (let extra = 0; extra < 2; extra++) {
        for (let tries = 0; tries < 14; tries++) {
          const eu = rand() < 0.5, l2 = quarter(2.75 + rand() * 3.0);
          const u = quarter(2.2 + rand() * 11.6), vv = quarter(2.2 + rand() * 11.6);
          const b = eu ? { u0: u - l2 / 2, v0: vv - T, u1: u + l2 / 2, v1: vv + T }
            : { u0: u - T, v0: vv - l2 / 2, u1: u + T, v1: vv + l2 / 2 };
          if (!boxFits(b, g, placed, 1.25)) continue;
          placed.push(b);
          if (extra === 0 && l2 >= 2.75) emitSlitWall(g, eu, eu ? vv : u, eu ? b.u0 : b.v0, eu ? b.u1 : b.v1, 'clerestory');
          else if (eu) h(b.u0, b.u1, vv);
          else v(b.v0, b.v1, u);
          break;
        }
      }
      stampRecallChange(g, placed);
    }

    // Column thicket — 3 distinct structural-madness variants:
    //   0: Multi-Scale Broken Forest (mismatched 0.48 m / 0.72 m / 1.10 m piers + 0.18 m doubled pilasters + eye-slot wall)
    //   1: Claustrophobic Colonnade Collision (tight 1.20 m pillar corridor slamming into a floor-slot blank wall)
    //   2: Perimeter Forest + Fenced Core (columns jamming edges around a surreal chest-high fenced column)
    function buildColumnThicket(g) {
      const { r, rand, h, v, pillar, stub, margin } = g;
      const placed = [];
      const variant = hash(S.Arch.level0.physCx(r.cx), r.cz, 0x5c40, r.seed) % 3;

      if (variant === 1) {
        // Claustrophobic Colonnade slamming into a floor-slot wall + hurdle.
        const alongU = rand() < 0.5;
        const cPos = quarter(7.5 + (rand() - 0.5) * 2.5);
        const w = 0.64, aisle = 1.90; // ~1.26 m clear between column rows
        const start = 2.75, step = 1.95;
        for (let i = 0; i < 6; i++) {
          const a = quarter(start + i * step);
          if (a > 13.25) break;
          for (const sgn of [-1, 1]) {
            const b = quarter(cPos + sgn * aisle / 2);
            const cu = alongU ? a : b, cv = alongU ? b : a;
            const box = { u0: cu - w / 2, v0: cv - w / 2, u1: cu + w / 2, v1: cv + w / 2 };
            if (!boxFits(box, g, placed, 0.75)) continue;
            placed.push(box);
            pillar(cu, cv, w);
          }
        }
        // Slam a floor-slot / eye-slot wall straight across the middle of the colonnade!
        const wallAt = quarter(start + 2.5 * step);
        const wb = alongU
          ? { u0: wallAt - T, v0: cPos - 3.2, u1: wallAt + T, v1: cPos + 3.2 }
          : { u0: cPos - 3.2, v0: wallAt - T, u1: cPos + 3.2, v1: wallAt + T };
        if (boxFits(wb, g, placed, 0.65)) {
          placed.push(wb);
          emitSlitWall(g, !alongU, wallAt, cPos - 3.2, cPos + 3.2, rand() < 0.5 ? 'floor-slot' : 'eye-slot');
        }
        stampTwinMotif(g, placed);
        stampRecallChange(g, placed);
        return;
      }

      if (variant === 2) {
        // Dense Perimeter Forest + Surreal Fenced Core (3 chest-high walls + 1 jumpable wall around a pier!).
        const cu = quarter(8 + (rand() - 0.5) * 1.5), cv = quarter(8 + (rand() - 0.5) * 1.5);
        const coreBox = { u0: cu - 2.3, v0: cv - 2.3, u1: cu + 2.3, v1: cv + 2.3 };
        if (boxFits(coreBox, g, placed, 0.8)) {
          placed.push(coreBox);
          pillar(cu, cv, 1.05);
          const hs = 1.9;
          // 3 chest-high walls + 1 open gap (2.0 m wide, with jumpable 0.60 m curb across the middle).
          stub(cu - hs, cv - hs - T, cu + hs, cv - hs + T, 0, 1.28);
          stub(cu - hs, cv + hs - T, cu + hs, cv + hs + T, 0, 1.28);
          stub(cu - hs - T, cv - hs + T, cu - hs + T, cv + hs - T, 0, 1.28);
          stub(cu + hs - T, cv - 0.9, cu + hs + T, cv + 0.9, 0, 0.58);
        }
        // Pack irregular columns & doubled pilasters around the perimeter ring.
        const pts = [[3, 3], [6, 2.75], [10, 2.75], [13, 3], [2.75, 6.5], [13.25, 6.5],
          [2.75, 10], [13.25, 10], [3, 13], [6.5, 13.25], [10, 13.25], [13, 13]];
        for (const [pu, pv] of pts) {
          if (rand() < 0.22) continue;
          const w = rand() < 0.35 ? 0.88 : 0.54;
          const u = quarter(pu + (rand() - 0.5) * 0.6), vv = quarter(pv + (rand() - 0.5) * 0.6);
          const box = { u0: u - w / 2, v0: vv - w / 2, u1: u + w / 2, v1: vv + w / 2 };
          if (!boxFits(box, g, placed, 0.95)) continue;
          if (w < 0.65 && rand() < 0.35) {
            const du = rand() < 0.5 ? w + 0.18 : 0, dv = du ? 0 : w + 0.18;
            const b2 = { u0: u + du - w / 2, v0: vv + dv - w / 2, u1: u + du + w / 2, v1: vv + dv + w / 2 };
            const pairBox = bounds([box, b2]);
            if (boxFits(pairBox, g, placed, 0.95)) {
              placed.push(pairBox);
              pillar(u, vv, w); pillar(u + du, vv + dv, w);
              continue;
            }
          }
          placed.push(box);
          pillar(u, vv, w);
        }
        stampRecallChange(g, placed);
        return;
      }

      // Variant 0: Chaotic Multi-Scale Forest with mismatched column widths + doubled pilasters + slit wall.
      const n = rand() < 0.45 ? 3 : 4;
      const pitch = n === 3 ? 3.5 + 0.35 * rand() : 2.75 + 0.25 * rand();
      const start = (16 - pitch * (n - 1)) / 2;
      const denseQ = (rand() * 4) | 0;
      const doubled = (rand() * (n * n)) | 0;

      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const idx = j * n + i;
        const u = quarter(start + i * pitch + (rand() - 0.5) * 0.35);
        const vv = quarter(start + j * pitch + (rand() - 0.5) * 0.35);
        const q = (u >= 8 ? 1 : 0) + (vv >= 8 ? 2 : 0);
        if (q === (denseQ ^ 3) && rand() < 0.72) continue;
        // Wildly mismatched column widths: slender 0.48 m beside brutal 1.10 m monoliths!
        const w = rand() < 0.22 ? 1.08 : rand() < 0.60 ? 0.52 : 0.74;
        const box = { u0: u - w / 2, v0: vv - w / 2, u1: u + w / 2, v1: vv + w / 2 };
        if (!boxFits(box, g, placed, 0.85)) continue;
        if (w < 0.70 && (idx === doubled || (q === denseQ && rand() < 0.48))) {
          const du = rand() < 0.5 ? w + 0.18 : 0, dv = du ? 0 : w + 0.18;
          const b2 = { u0: u + du - w / 2, v0: vv + dv - w / 2, u1: u + du + w / 2, v1: vv + dv + w / 2 };
          const pairBox = bounds([box, b2]);
          if (boxFits(pairBox, g, placed, 0.90)) {
            placed.push(pairBox);
            pillar(u, vv, w);
            pillar(u + du, vv + dv, w);
            continue;
          }
        }
        placed.push(box);
        pillar(u, vv, w);
      }

      // Between two rows: an eye-slot / clerestory wall, a gap, then a low curb on the same line.
      const row = (rand() * (n - 1)) | 0, at = quarter(start + pitch * (row + 0.5));
      const wallLen = quarter(3.75 + rand() * 1.5), gapLen = quarter(1.3 + rand() * 0.5), curbLen = quarter(2.5 + rand() * 1.5);
      const lo = margin.u0 + 0.6, hi = CS - margin.u1 - 0.6, total = wallLen + gapLen + curbLen;
      if (hi - lo >= total) {
        const fromLow = rand() < 0.5, a = fromLow ? lo : hi - total;
        const wallSpan = fromLow ? [a, a + wallLen] : [a + curbLen + gapLen, a + total];
        const curbSpan = fromLow ? [a + wallLen + gapLen, a + total] : [a, a + curbLen];
        const wb = { u0: wallSpan[0], v0: at - T, u1: wallSpan[1], v1: at + T };
        if (boxFits(wb, g, placed, 0.75)) {
          placed.push(wb);
          emitSlitWall(g, true, at, wb.u0, wb.u1, rand() < 0.55 ? 'eye-slot' : 'clerestory');
        }
        const sb = { u0: curbSpan[0], v0: at - T, u1: curbSpan[1], v1: at + T };
        if (boxFits(sb, g, placed, 0.75) && stub(sb.u0, sb.v0, sb.u1, sb.v1, 0, rand() < 0.5 ? 0.62 : 1.24)) placed.push(sb);
      }
      stampTwinMotif(g, placed);
      stampRecallChange(g, placed);
    }

    // The pillared nave — upgraded to an off-axis broken basilica: mixed column sizes, drifted
    // pillars, an eye-slot or clerestory cross-wall, and waist/chest dividers between bays.
    function buildPillarNave(g) {
      const { rand, h, pillar, stub, lane, free } = g;
      const placed = [];
      const n = rand() < 0.5 ? 3 : 4, pitch = n === 3 ? 3.7 + 0.35 * rand() : 2.85 + 0.25 * rand();
      const start = (16 - pitch * (n - 1)) / 2, width = 0.6 + 0.25 * rand();
      const miss = (rand() * n * n) | 0, twice = rand() < 0.5, drift = 0.40 + 0.25 * rand();
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const p = j * n + i;
        if (p === miss || (twice && p === (miss + n) % (n * n))) continue;
        const w = (p === (miss + 2) % (n * n) && rand() < 0.5) ? 1.04 : width;
        const pu = start + i * pitch + (p === (miss + 1) % (n * n) ? drift : 0);
        const pv = start + j * pitch + (p === (miss + 3) % (n * n) ? -drift * 0.7 : 0);
        pillar(pu, pv, w);
        placed.push({ u0: pu - w / 2, v0: pv - w / 2, u1: pu + w / 2, v1: pv + w / 2 });
      }
      const w1a = start - 0.25, w1b = start + pitch * 1.57, w1v = start + pitch * 0.53;
      if (rand() < 0.6 && w1b - w1a >= 2.75) emitSlitWall(g, true, w1v, w1a, w1b, rand() < 0.5 ? 'eye-slot' : 'clerestory');
      else h(w1a, w1b, w1v, WALL_T);
      if (rand() < 0.68) {
        const w2a = start + pitch * 0.73, w2b = start + (n - 1) * pitch + 0.35, w2v = start + pitch * (n - 1.55);
        if (rand() < 0.45 && w2b - w2a >= 2.75) emitSlitWall(g, true, w2v, w2a, w2b, 'floor-slot');
        else h(w2a, w2b, w2v, WALL_T);
      }
      if (rand() < 0.68) {
        const cu0 = start + width / 2 + 0.2, cu1 = start + pitch - width / 2 - 0.2;
        const cv = start + pitch * (n - 1);
        if (free(cu0, cv - T, cu1, cv + T) && !(lane && cv - T < lane[1] + LANE_CLEAR && cv + T > lane[0] - LANE_CLEAR)) {
          stub(cu0, cv - T, cu1, cv + T, 0, rand() < 0.5 ? 0.76 : 1.26);
        }
      }
      stampRecallChange(g, placed);
    }

    const BUILDERS = {
      'open-floor': buildOpenFloor,
      'nested-chambers': buildNestedChambers,
      'baffle-pinch': buildBafflePinch,
      'twin-lanes': buildTwinLanes,
      'column-thicket': buildColumnThicket,
      'pillar-nave': buildPillarNave,
    };
    function buildSkeleton(grammar, g) {
      return BUILDERS[grammar](g);
    }

    Object.assign(S, { buildSkeleton, densityOf, REVEAL });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['05-skeleton'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
