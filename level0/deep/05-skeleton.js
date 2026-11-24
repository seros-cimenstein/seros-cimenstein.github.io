/* level0/deep/05-skeleton.js — the deep level, layer 5: skeleton.
 * Owns the building skeleton per grammar: buildSkeleton, the open floor (buildOpenFloor) and its
 * crowding field (densityOf), and the pillared hall.
 * Needs: 01-contract (CS, WALL_T); Arch (hash).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { hash } = S.Arch;
    const { CS, WALL_T } = S;
    const T = WALL_T / 2;
    // Partitions keep this far off a module edge that stands any seam wall, so no partition ends a
    // hand's width short of one, and half that off an edge open along its whole length, where the
    // floor runs on into the next module of the same building.
    const MARGIN = 1.2, OPEN_MARGIN = 0.6;

    // How crowded a stretch of open floor is: 0 is bare carpet with a wall or two far apart, 1 a
    // dense field of partitions. It belongs to the place, not to one eigenlayout: each building
    // leans one way, and a smooth field about three modules across shades it, so the crowd
    // changes gradually across the maze.
    function densityOf(cx, cz, seed, cluster) {
      const P = 3, fx = cx / P, fz = cz / P, x0 = Math.floor(fx), z0 = Math.floor(fz);
      const ease = (t) => t * t * (3 - 2 * t), tx = ease(fx - x0), tz = ease(fz - z0);
      const at = (x, z) => hash(x, z, 0xde75, seed) / 4294967296;
      const field = (at(x0, z0) * (1 - tx) + at(x0 + 1, z0) * tx) * (1 - tz) +
        (at(x0, z0 + 1) * (1 - tx) + at(x0 + 1, z0 + 1) * tx) * tz;
      const lean = hash(cluster.gx, cluster.gz, 0xde76, seed) / 4294967296;
      return Math.min(1, Math.max(0, (0.5 * field + 0.5 * lean - 0.22) / 0.56));
    }

    // The open floor, after the 2002 photo: free-standing partitions on the building's half-bay
    // lines, straight runs and L corners, each with floor all round it, so the view runs on past
    // every wall. densityOf sets how many there are, how long and how far apart. The spine lane
    // stays clear: it is the building's main route.
    function buildOpenFloor(g) {
      const { r, rand, h, v, lines, lane, seam, turn, free } = g;
      const edge = (s) => seam[s].every(Boolean) ? OPEN_MARGIN : MARGIN;
      const margin = turn ? { u0: edge('N'), u1: edge('S'), v0: edge('W'), v1: edge('E') }
        : { u0: edge('W'), u1: edge('E'), v0: edge('N'), v1: edge('S') };
      const d = densityOf(r.cx, r.cz, r.seed, r.cluster);
      const goal = Math.max(1, Math.round(8 * d ** 1.3)), gap = 3.5 - 2.2 * d, reachMore = 3.5 + 3 * (1 - d);
      const placed = [];
      const pick = (list) => list[(rand() * list.length) | 0];
      const quarter = (x) => Math.round(x * 4) / 4;
      const fits = (p) => p.u0 >= margin.u0 && p.u1 <= CS - margin.u1 && p.v0 >= margin.v0 && p.v1 <= CS - margin.v1 &&
        !(lane && p.v0 < lane[1] + MARGIN && p.v1 > lane[0] - MARGIN) && free(p.u0, p.v0, p.u1, p.v1) &&
        placed.every((q) => p.u0 >= q.u1 + gap || q.u0 >= p.u1 + gap || p.v0 >= q.v1 + gap || q.v0 >= p.v1 + gap);
      // A run along u stands on a v line; a run along v on a u line.
      const run = (alongU, at, a, b) => alongU ? { u0: a, v0: at - T, u1: b, v1: at + T } : { u0: at - T, v0: a, u1: at + T, v1: b };
      for (let tries = 0; placed.length < goal && tries < 80; tries++) {
        const parts = [];
        if (rand() < 0.4 && lines.u.length && lines.v.length) {
          // An L: its corner on a crossing of two lines. The run along v covers the corner; the
          // run along u starts at its face, so the outer corner closes square on one plane.
          const U = pick(lines.u), V = pick(lines.v), su = rand() < 0.5 ? 1 : -1, sv = rand() < 0.5 ? 1 : -1;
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
        const box = { u0: Math.min(...parts.map((p) => p.u0)), v0: Math.min(...parts.map((p) => p.v0)),
          u1: Math.max(...parts.map((p) => p.u1)), v1: Math.max(...parts.map((p) => p.v1)) };
        // The L's bounding box stands in for the piece: nothing else steps into its crook.
        if (!fits(box)) continue;
        placed.push(box);
        for (const p of parts) {
          if (p.u1 - p.u0 > p.v1 - p.v0) h(p.u0, p.u1, (p.v0 + p.v1) / 2);
          else v(p.v0, p.v1, (p.u0 + p.u1) / 2);
        }
      }
    }

    function buildSkeleton(grammar, g) {
      const { rand, h, pillar } = g;
      switch (grammar) {
        case 'open-floor': return buildOpenFloor(g);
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

    Object.assign(S, { buildSkeleton, densityOf });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['05-skeleton'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
