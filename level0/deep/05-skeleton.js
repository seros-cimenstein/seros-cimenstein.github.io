/* level0/deep/05-skeleton.js — the deep level, layer 5: skeleton.
 * Owns the building skeleton per grammar: buildSkeleton, the spine (buildSpine) and the wings
 * (buildWing).
 * Needs: 01-contract (CS, GRAMMARS, ROOM_GRAMMARS, WALL_T); Arch (clusterOf, macroOf, hash,
 * level0.depthAt, level0.nearFinger, level0.bayOf, level0.bayLines).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const Arch = S.Arch;
    const { clusterOf, macroOf, hash } = Arch;
    const { depthAt } = Arch.level0;
    const { CS, GRAMMARS, ROOM_GRAMMARS, WALL_T } = S;
    // A lane's walls stand just outside it: their corridor face sits 5 mm off the lane edge.
    const EDGE = WALL_T / 2 + 0.005;

    function buildSkeleton(grammar, g) {
      const { r, rand, band, h, pillar, opening, edgeAt, sideOf, reach } = g;
      if (r.macro.role === 'wing' && ROOM_GRAMMARS.some((i) => GRAMMARS[i] === grammar)) return buildWing(g, grammar);
      switch (grammar) {
        case 'spine-corridor': return buildSpine(g);
        case 'bsp-suite': {
          // The core's suite. Rooms close against the seam walls, and a partition that ends on a
          // chunk edge prefers a station where that seam is solid. The first split is the spine
          // lane: two partitions from seam to seam, one door each, and the suite divides the halves
          // either side.
          const u0 = edgeAt(sideOf(true, false)), v0 = edgeAt(sideOf(false, false));
          const u1 = edgeAt(sideOf(true, true)), v1 = edgeAt(sideOf(false, true));
          const goal = 4 + (rand() * 4 | 0), gaps = [];
          // A child partition that ends on its parent wall stays clear of that wall's door.
          const blocksDoor = (horizontal, lo, hi, at) => gaps.some((g) => g.horizontal !== horizontal &&
            (Math.abs(g.at - lo) < 0.2 || Math.abs(g.at - hi) < 0.2) && at > g.a - 0.6 && at < g.b + 0.6);
          const divide = ([a, b, c, d, level]) => {
            const w = c - a, l = d - b;
            const horizontal = l >= 5.6 && (w < 5.6 || l * (0.83 + 0.34 * rand()) > w);
            const start = horizontal ? b : a, end = horizontal ? d : c;
            let lo = horizontal ? a : b, hi = horizontal ? c : d, at = start;
            const edgeLo = lo === (horizontal ? u0 : v0), edgeHi = hi === (horizontal ? u1 : v1);
            // Door clearance first, then a station whose chunk-edge ends land on solid seam.
            let clear = -1;
            for (let tries = 0; tries < 6; tries++) {
              at = start + 2.8 + (end - start - 5.6) * rand();
              if (blocksDoor(horizontal, lo, hi, at)) continue;
              if ((!edgeLo || reach(horizontal, false, at) === lo) && (!edgeHi || reach(horizontal, true, at) === hi)) { clear = -1; break; }
              if (clear < 0) clear = at;
            }
            if (clear >= 0) at = clear;
            if (edgeLo) lo = reach(horizontal, false, at);
            if (edgeHi) hi = reach(horizontal, true, at);
            // Doors sit toward a corner, as in a real suite: centred doors line up into long through-views.
            const near = rand() < 0.5, mid = near ? lo + 1.3 + 1.2 * rand() : hi - 1.3 - 1.2 * rand();
            const headed = rand() < 0.28;
            const width = headed ? 1.15 + 0.25 * rand() : 1.2 + 0.8 * rand();
            const m = opening(horizontal, lo, hi, at, mid, width, headed);
            gaps.push({ horizontal, at, a: m - width / 2, b: m + width / 2 });
            if (horizontal) return [[a, b, c, at, level + 1], [a, at, c, d, level + 1]];
            return [[a, b, at, d, level + 1], [at, b, c, d, level + 1]];
          };
          // Split the largest open region first, so the room budget spreads over the whole chunk
          // instead of one corner taking every partition and leaving a hall behind.
          const lo = band[0] - EDGE, hi = band[1] + EDGE;
          for (const at of [lo, hi]) {
            const a = reach(true, false, at), b = reach(true, true, at), width = 1.0 + 0.4 * rand();
            const m = opening(true, a, b, at, a + (b - a) * (0.2 + 0.6 * rand()), width);
            gaps.push({ horizontal: true, at, a: m - width / 2, b: m + width / 2 });
          }
          const open = [[u0, v0, u1, lo, 0], [u0, hi, u1, v1, 0]];
          for (let rooms = open.length; rooms < goal;) {
            let pick = -1, most = 0;
            for (let i = 0; i < open.length; i++) {
              const [a, b, c, d, level] = open[i], size = (c - a) * (d - b);
              if (level < 4 && Math.max(c - a, d - b) >= 5.6 && size > most) { most = size; pick = i; }
            }
            if (pick < 0) break;
            open.push(...divide(open.splice(pick, 1)[0]));
            rooms++;
          }
          return;
        }
        case 'pillar-nave': {
          const n = rand() < 0.5 ? 3 : 4, pitch = n === 3 ? 3.7 + 0.35 * rand() : 2.85 + 0.25 * rand();
          const start = (16 - pitch * (n - 1)) / 2, width = 0.6 + 0.25 * rand();
          const miss = (rand() * n * n) | 0, twice = rand() < 0.45, drift = 0.35 + 0.2 * rand();
          for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
            const p = j * n + i;
            if (p !== miss && !(twice && p === (miss + n) % (n * n))) {
              pillar(start + i * pitch + (p === (miss + 1) % (n * n) ? drift : 0), start + j * pitch, width);
            }
          }
          h(start - 0.25, start + pitch * 1.57, start + pitch * 0.53, 0.24);
          if (rand() < 0.55) h(start + pitch * 0.73, start + (n - 1) * pitch + 0.35, start + pitch * (n - 1.55), 0.24);
          return;
        }
      }
    }

    // The cluster's corridor: two walls on the seam portal's lane, a row of rooms behind each, one
    // door per room. The rooms' cross walls stand on the building's bay lines along the spine (each
    // plan keeps its own subset), so rooms run on across the spine seams. Where a side's seam
    // carries the finger portal, the corridor wall stops at the finger band and two cross walls run
    // on to the seam: the branch into the wing. The corridor itself stays clear: it is the
    // building's main route.
    function buildSpine(g) {
      const { r, rand, h, v, opening, reach, sideOf, seam } = g;
      const { lane, width } = r.macro.spine, finger = r.macro.finger.lane;
      const lo = lane - EDGE, hi = lane + width + EDGE;
      for (const [at, far] of [[lo, false], [hi, true]]) {
        const u0 = reach(true, false, at), u1 = reach(true, true, at), crossSide = sideOf(false, far);
        const branch = seam[crossSide][finger] && seam[crossSide][finger + 1] ? [finger - EDGE, finger + 2 + EDGE] : null;
        const ends = [u0, u1];
        if (branch) ends.push(...branch);
        for (const u of g.bays) {
          if (rand() < 0.3 || branch && Arch.level0.nearFinger(u, finger)) continue;
          // At least 1.05 m clear between wall faces, so no slot too narrow to enter is walled in.
          if (ends.every((e) => Math.abs(e - u) >= 1.05 + WALL_T)) ends.push(u);
        }
        ends.sort((p, q) => p - q);
        for (let i = 0; i + 1 < ends.length; i++) {
          const a = ends[i], b = ends[i + 1];
          if (branch && a === branch[0]) continue;
          if (b - a < 2.4) h(a, b, at);
          else opening(true, a, b, at, a + (b - a) * (0.3 + 0.4 * rand()), 0.95 + 0.25 * rand());
          if (i > 0) {
            if (far) v(at, reach(false, true, a), a);
            else v(reach(false, false, a), at, a);
          }
        }
      }
    }

    // A wing: its finger corridor runs edge to edge along the finger lane, and its rooms stand in
    // the building's bays (world-aligned lines across the finger), so a room runs on across a seam
    // the finger crosses and a bay partition continues across a wing's back seam. The bay lines are
    // the building's; each eigenlayout keeps its own subset with its own doors and suites, and one
    // in three leaves the finger unwalled (an aisle past open bays), so a remeasured plan is a real
    // alternative. The grammar is the treatment: bsp-suite splits deep bays into suites,
    // axial-gallery keeps nearly every bay as a cell, slab-field keeps few lines and opens its bays
    // wide onto the finger.
    const WING_TREATMENT = {
      'bsp-suite': { keep: 0.75, split: 0.6, door: [0.95, 0.25] },
      'axial-gallery': { keep: 0.92, split: 0, door: [0.9, 0.2] },
      'slab-field': { keep: 0.45, split: 0, door: [1.6, 1.0] },
    };
    function buildWing(g, grammar) {
      const { r, rand, band, bays, crossBays, h, v, opening, reach, seam, sideOf } = g;
      const { cx, cz, seed, cluster } = r, { alongX } = r.macro.spine, L0 = Arch.level0;
      const t = WING_TREATMENT[grammar], walled = rand() >= 0.33;
      // Toward the spine row of the same building (spine rooms or the core hall, across its open
      // seam), the end bay continues the spine rooms: their cross walls run on from the seam's posts
      // to the first bay line, at most one bay deep.
      const grid = L0.bayOf(cluster, seed), pitch = grid.pitch;
      const spineLines = crossBays.filter((s) => !L0.nearFinger(s, band[0]));
      const sameBuilding = (nx, nz, role) => {
        const next = clusterOf(nx, nz, seed);
        return depthAt(nx, nz) >= 3 && next.id === cluster.id && macroOf(nx, nz, seed, next).role === role;
      };
      const towardSpine = [false, true].filter((high) => {
        const d = high ? 1 : -1, nx = cx + (alongX ? 0 : d), nz = cz + (alongX ? d : 0);
        return sameBuilding(nx, nz, 'spine') || sameBuilding(nx, nz, 'core');
      });
      // Back to back with a wing of the same building (across an open back seam), the bays that run
      // on across the seam close on one back wall, on the building's cross line nearest the seam in
      // whichever module the seam's hash picks (the other if that one has no line), so both modules
      // agree and a bay is never deeper than its own side plus the neighbour's.
      const vIndex = alongX ? cx : cz;
      const backWall = (far) => {
        const d = far ? 1 : -1, nx = cx + (alongX ? d : 0), nz = cz + (alongX ? 0 : d);
        if (!sameBuilding(nx, nz, 'wing')) return null;
        const mask = seam[sideOf(false, far)];
        let open = 0;
        for (let i = 1; i < CS; i++) open += mask[i];
        if (open < 8) return null;
        const low = far ? vIndex : vIndex - 1;
        const lowAt = L0.bayLines(grid, low).filter((s) => s >= band[1] + 2.2).pop();
        const highAt = L0.bayLines(grid, low + 1).filter((s) => s <= band[0] - 2.2)[0];
        const pick = hash(low, alongX ? cz : cx, 0xbac, seed) & 1
          ? (highAt !== undefined ? 'high' : lowAt !== undefined ? 'low' : null)
          : (lowAt !== undefined ? 'low' : highAt !== undefined ? 'high' : null);
        return pick === (far ? 'low' : 'high') ? (far ? lowAt : highAt) : null;
      };
      for (const [at, far] of [[band[0] - EDGE, false], [band[1] + EDGE, true]]) {
        const u0 = reach(true, false, at), u1 = reach(true, true, at), back = (u) => reach(false, far, u);
        // The lines nearest the module's ends always stand, so a bay running on across a seam the
        // finger crosses closes within a pitch of it; the lines between are this plan's choice.
        const fit = bays.filter((u) => u - u0 >= 1 && u1 - u >= 1);
        const lines = fit.filter((u, i) => rand() < t.keep || i === 0 || i === fit.length - 1);
        const backAt = backWall(far);
        if (backAt != null) h(reach(true, false, backAt), reach(true, true, backAt), backAt);
        for (const u of lines) {
          if (far) v(at, back(u), u);
          else v(back(u), at, u);
        }
        for (const high of towardSpine) {
          const first = lines.length ? lines[high ? lines.length - 1 : 0] : null;
          for (const s of spineLines) {
            if (far ? s <= at + 0.6 : s >= at - 0.6) continue;
            const edge = reach(true, high, s), limit = high ? edge - pitch : edge + pitch;
            const end = first === null || (high ? first < limit : first > limit) ? limit : first;
            h(Math.min(edge, end), Math.max(edge, end), s);
          }
        }
        // A suite's front/back wall stands on the building's cross line nearest the band's middle,
        // the same line in every bay of the band, so the suites line up with the spine rooms' walls.
        const mid = (at + (backAt ?? (far ? CS : 0))) / 2;
        const splitAt = spineLines.filter((s) => (far ? s >= at + 2.2 && s <= CS - 2.2 : s <= at - 2.2 && s >= 2.2) &&
          (backAt == null || (far ? s <= backAt - 2.2 : s >= backAt + 2.2)))
          .sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid))[0];
        const ends = [u0, ...lines, u1];
        for (let i = 0; i + 1 < ends.length; i++) {
          const a = ends[i], b = ends[i + 1];
          if (t.split && splitAt !== undefined && i > 0 && i + 2 < ends.length && b - a >= 2.4 && rand() < t.split) {
            // Headers stay on the suites' inner doors, off the corridors where they read as blocks.
            opening(true, a, b, splitAt, a + (b - a) * (0.3 + 0.4 * rand()), 0.95, rand() < 0.5);
          }
          if (!walled) continue;
          if (b - a < 2.2) { h(a, b, at); continue; }
          const width = Math.min(t.door[0] + t.door[1] * rand(), b - a - 1);
          opening(true, a, b, at, a + (b - a) * (0.25 + 0.5 * rand()), width);
        }
      }
    }

    Object.assign(S, { buildSkeleton });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['05-skeleton'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
