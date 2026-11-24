/* level0/deep/06-relief.js — the deep level, layer 6: relief.
 * Owns the floor and ceiling relief of a place (reliefOf): gentle ramps, small steps, a tilted
 * patch of floor, and dropped, raised, sloped, pitched and stepped ceilings; and how eventful a
 * stretch of the maze is (eventfulnessOf). The relief belongs to the place, not to one
 * eigenlayout, so every layout of a region stands on the same floor.
 * Needs: 01-contract (CS, NC, CEIL, WALL_T); Arch (hash, rng).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { hash, rng } = S.Arch;
    const { CS, NC, CEIL, WALL_T } = S;
    // Relief stays off the two outer rings of cells, so every seam, owned or open, meets flat
    // floor under a 2.6 m ceiling on both sides and no neighbour has to agree on anything.
    const LO = 2, HI = CS - 2;
    // Least ceiling-to-floor height at any cell corner: the body needs 1.75 m, a lamp 1.95 m.
    const HEADROOM = 2.05;
    const RISER = 0.3125;             // the tallest single step, under the body's 0.35 m climb
    const FLOOR_KINDS = ['steps-up', 'steps-down', 'ramp-up', 'ramp-down', 'tilt'];
    const CEIL_KINDS = ['drop', 'vault', 'slope', 'pitch', 'terrace'];

    // A smooth world field about P modules across, 0..1.
    function fieldAt(cx, cz, seed, salt, P) {
      const fx = cx / P, fz = cz / P, x0 = Math.floor(fx), z0 = Math.floor(fz);
      const ease = (t) => t * t * (3 - 2 * t), tx = ease(fx - x0), tz = ease(fz - z0);
      const at = (x, z) => hash(x, z, salt, seed) / 4294967296;
      return (at(x0, z0) * (1 - tx) + at(x0 + 1, z0) * tx) * (1 - tz) +
        (at(x0, z0 + 1) * (1 - tx) + at(x0 + 1, z0 + 1) * tx) * tz;
    }

    // How much happens underfoot and overhead here, each 0..1: a smooth field shades it across
    // the maze and each building leans its own way, so calm flat stretches give way to busy
    // ones gradually. Floor and ceiling have separate fields: a busy floor can sit under a
    // plain ceiling and the other way round.
    function eventfulnessOf(cx, cz, seed, cluster) {
      const one = (salt) => {
        const field = fieldAt(cx, cz, seed, salt, 4), lean = hash(cluster.gx, cluster.gz, salt + 1, seed) / 4294967296;
        return Math.min(1, Math.max(0, (0.6 * field + 0.4 * lean - 0.2) / 0.6));
      };
      return { floor: one(0x7e11), ceiling: one(0x7e13) };
    }

    // Each building favours a few kinds: its weights are squared uniforms, so one leans to
    // ramps, the next to sunken steps and pitched ceilings.
    function paletteOf(cluster, seed, kinds, salt) {
      return kinds.map((_, i) => 0.15 + 1.6 * (hash(cluster.gx, cluster.gz, salt + i, seed) / 4294967296) ** 2);
    }

    function pickKind(rand, kinds, weights, used) {
      let total = 0;
      for (let i = 0; i < kinds.length; i++) if (!used.has(kinds[i])) total += weights[i];
      let x = rand() * total;
      for (let i = 0; i < kinds.length; i++) {
        if (used.has(kinds[i])) continue;
        if ((x -= weights[i]) < 0) return kinds[i];
      }
      return kinds.find((k, i) => !used.has(k) && weights[i] > 0);
    }

    // A piece: cells [x0, x1) x [z0, z1) on one plane, y = y0 + gx (x - ox) + gz (z - oz).
    // Gradients are multiples of 1/128 and levels of 1/64 where they can be, so neighbouring
    // cells on one plane agree exactly and the renderer joins them without a span event.
    const piece = (x0, z0, x1, z1, y0, gx = 0, gz = 0, ox = x0, oz = z0) => ({ x0, z0, x1, z1, y0, gx, gz, ox, oz });

    // A run: segments laid one after another along an axis from edge s, in direction sgn,
    // across [a, b). A segment is { len, y0 (height where it starts), g (rise per metre) }.
    function runPieces(axis, sgn, s, a, b, segments) {
      const out = [];
      let t = 0;
      for (const { len, y0, g } of segments) {
        const p0 = sgn > 0 ? s + t : s - t - len, p1 = p0 + len, origin = s + sgn * t, gp = g * sgn;
        out.push(axis === 'x' ? piece(p0, a, p1, b, y0, gp, 0, origin, a) : piece(a, p0, b, p1, y0, 0, gp, a, origin));
        t += len;
      }
      return out;
    }

    const boxOf = (pieces) => ({
      x0: Math.min(...pieces.map((p) => p.x0)), z0: Math.min(...pieces.map((p) => p.z0)),
      x1: Math.max(...pieces.map((p) => p.x1)), z1: Math.max(...pieces.map((p) => p.z1)),
    });
    const apart = (p, q, gap) => p.x0 >= q.x1 + gap || q.x0 >= p.x1 + gap || p.z0 >= q.z1 + gap || q.z0 >= p.z1 + gap;
    const int = (rand, lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));

    // A run of total length T and width W placed at random inside the relief area.
    function placeRun(rand, T, W) {
      if (T > HI - LO || W > HI - LO) return null;
      const axis = rand() < 0.5 ? 'x' : 'z', sgn = rand() < 0.5 ? 1 : -1;
      const s = sgn > 0 ? int(rand, LO, HI - T) : int(rand, LO + T, HI);
      const a = int(rand, LO, HI - W);
      return { axis, sgn, s, a, b: a + W };
    }

    // Ramps: one or two flights at one gradient with landings, then back to the floor by a
    // second ramp, a short stair, or not at all (a ledge to step or drop off). Up or down.
    // A ramp that goes higher or deeper than a step runs between two partitions along its
    // sides, like a ramp in a corridor, so its edge never stands as a bare blade of wall.
    function rampFeature(rand, dir) {
      const g = int(rand, 12, 38) / 128;                       // 0.094 .. 0.297
      const flights = rand() < 0.25 ? 2 : 1;
      const segs = [];
      let y = 0;
      for (let f = 0; f < flights; f++) {
        let L = int(rand, 2, flights === 2 ? 4 : 6);
        while (L > 1 && g * L * flights > 1.0) L--;
        while (g * L * flights < 0.25 && L < 7) L++;
        segs.push({ len: L, y0: y, g: dir * g });
        y += dir * g * L;
        segs.push({ len: int(rand, 1, f + 1 < flights ? 2 : 4), y0: y, g: 0 });
      }
      // Only a ramp no deeper than a step may simply end in a ledge; a deeper one comes back.
      const rise = Math.abs(y), back = rand() * (rise > RISER + 1e-9 ? 0.75 : 1);
      if (back < 0.4) {
        const L2 = Math.max(Math.ceil(rise / 0.297), Math.min(7, Math.round(rise / g) + int(rand, -1, 2)));
        segs.push({ len: L2, y0: y, g: -y / L2 });
      } else if (back < 0.75) {
        const steps = Math.ceil(rise / RISER - 1e-9), riser = rise / steps;
        for (let i = 1; i < steps; i++) segs.push({ len: 1, y0: y - dir * riser * i, g: 0 });
      }
      const walled = rise > RISER + 1e-9;
      const T = segs.reduce((n, q) => n + q.len, 0), at = placeRun(rand, T, int(rand, walled ? 3 : 2, 5));
      if (!at) return null;
      const p0 = at.sgn > 0 ? at.s : at.s - T, p1 = p0 + T, t = WALL_T / 2;
      const side = (q) => at.axis === 'x' ? { x0: p0, z0: q - t, x1: p1, z1: q + t } : { x0: q - t, z0: p0, x1: q + t, z1: p1 };
      return { pieces: runPieces(at.axis, at.sgn, at.s, at.a, at.b, segs), rise, clear: at, walls: walled ? [side(at.a), side(at.b)] : [] };
    }

    // Small steps: a raised dais or a sunken floor, with one to three nested levels, each
    // inset one or two cells from every side of the last, so all its edges are single steps.
    function stepsFeature(rand, dir) {
      const w = int(rand, 3, 9), d = int(rand, 3, 9);
      const x0 = int(rand, LO, HI - w), z0 = int(rand, LO, HI - d);
      const levels = rand() < 0.55 ? 1 : rand() < 0.65 ? 2 : 3;
      const pieces = [];
      let r = { x0, z0, x1: x0 + w, z1: z0 + d }, y = 0;
      for (let l = 0; l < levels; l++) {
        if (l) {
          const n = { x0: r.x0 + int(rand, 1, 2), z0: r.z0 + int(rand, 1, 2), x1: r.x1 - int(rand, 1, 2), z1: r.z1 - int(rand, 1, 2) };
          if (n.x1 - n.x0 < 2 || n.z1 - n.z0 < 2) break;
          r = n;
        }
        y += dir * int(rand, 8, 20) / 64;                     // 0.125 .. 0.3125
        pieces.push(piece(r.x0, r.z0, r.x1, r.z1, y));
      }
      return { pieces, rise: Math.abs(y) };
    }

    // A patch of floor tilted by 1.3 to 4 degrees under a level ceiling: only the step it
    // leaves at its high edge gives it away.
    function tiltFeature(rand) {
      const g = int(rand, 3, 9) / 128, T = Math.min(int(rand, 3, 8), Math.floor(RISER / g)), dir = rand() < 0.5 ? 1 : -1;
      const at = placeRun(rand, T, int(rand, 3, 8));
      return at && { pieces: runPieces(at.axis, at.sgn, at.s, at.a, at.b, [{ len: T, y0: 0, g: dir * g }]), rise: g * T };
    }

    function ceilingFeature(rand, kind) {
      switch (kind) {
        case 'drop': {
          // At least 3 m each way: a narrower drop reads as a beam.
          const w = int(rand, 3, 8), d = int(rand, 3, 8), x0 = int(rand, LO, HI - w), z0 = int(rand, LO, HI - d);
          return [piece(x0, z0, x0 + w, z0 + d, CEIL - int(rand, 3, 8) / 16)];
        }
        case 'vault': {
          const w = int(rand, 3, 9), d = int(rand, 3, 9), x0 = int(rand, LO, HI - w), z0 = int(rand, LO, HI - d);
          const y = CEIL + int(rand, 4, 18) / 16, out = [piece(x0, z0, x0 + w, z0 + d, y)];
          if (w >= 5 && d >= 5 && rand() < 0.35) {
            const i = int(rand, 1, 2);
            out.push(piece(x0 + i, z0 + i, x0 + w - i, z0 + d - i, y + int(rand, 2, 6) / 16));
          }
          return out;
        }
        case 'slope': {
          const dir = rand() < 0.6 ? 1 : -1, g = int(rand, 8, 32) / 128;
          const T = Math.min(int(rand, 3, 8), Math.floor((dir > 0 ? 1.25 : 0.5) / g));
          const at = placeRun(rand, T, int(rand, 3, 8));
          return at && runPieces(at.axis, at.sgn, at.s, at.a, at.b, [{ len: T, y0: CEIL, g: dir * g }]);
        }
        case 'pitch': {
          // Up to a ridge and back down to 2.6 m, or down into a valley and back up.
          const dir = rand() < 0.7 ? 1 : -1, g = int(rand, 8, 28) / 128;
          const L1 = Math.min(int(rand, 2, 5), Math.floor((dir > 0 ? 1.1 : 0.45) / g)), peak = dir * g * L1;
          const L2 = Math.max(1, Math.min(6, L1 + int(rand, -1, 1)));
          const at = placeRun(rand, L1 + L2, int(rand, 3, 8));
          return at && runPieces(at.axis, at.sgn, at.s, at.a, at.b,
            [{ len: L1, y0: CEIL, g: dir * g }, { len: L2, y0: CEIL + peak, g: -peak / L2 }]);
        }
        case 'terrace': {
          const dir = rand() < 0.5 ? 1 : -1, bands = int(rand, 2, 3), segs = [];
          let y = CEIL;
          for (let i = 0; i < bands; i++) {
            y += dir * int(rand, 2, 5) / 16;
            segs.push({ len: int(rand, 1, 3), y0: y, g: 0 });
          }
          const at = placeRun(rand, segs.reduce((n, q) => n + q.len, 0), int(rand, 3, 8));
          return at && runPieces(at.axis, at.sgn, at.s, at.a, at.b, segs);
        }
      }
      return null;
    }

    function paint(H, Gx, Gz, pieces, offset = 0) {
      for (const p of pieces) for (let z = p.z0; z < p.z1; z++) for (let x = p.x0; x < p.x1; x++) {
        const c = z * CS + x;
        H[c] = p.y0 + offset + p.gx * (x - p.ox) + p.gz * (z - p.oz);
        Gx[c] = p.gx; Gz[c] = p.gz;
      }
    }

    function roomy(R, box) {
      for (let z = box.z0; z < box.z1; z++) for (let x = box.x0; x < box.x1; x++) {
        const c = z * CS + x;
        for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const f = R.fl[c] + dx * R.flGx[c] + dz * R.flGz[c], e = R.ceil[c] + dx * R.ceilGx[c] + dz * R.ceilGz[c];
          if (e - f < HEADROOM - 1e-9) return false;
        }
      }
      return true;
    }

    // The relief of one place, as fresh per-cell planes (the reach repair may still cut a
    // tread into a copy), the partitions along its deep ramps (the same in every layout), the
    // cells other partitions keep off (ramps and stairs, a cell beyond each end and beside a
    // walled one), and the kinds it used.
    function reliefOf(r) {
      const { cx, cz, seed, cluster, macro } = r;
      const R = {
        fl: new Float64Array(NC), flGx: new Float32Array(NC), flGz: new Float32Array(NC),
        ceil: new Float64Array(NC).fill(CEIL), ceilGx: new Float32Array(NC), ceilGz: new Float32Array(NC),
        clear: new Uint8Array(NC), walls: [], kinds: [],
      };
      // The spine lane, the building's main route, crosses the whole module: no ramp in it,
      // since a ramp's walls would cut the route.
      const { lane, width, alongX } = macro.spine;
      const laneBox = macro.role === 'wing' ? null
        : alongX ? { x0: 0, z0: lane, x1: CS, z1: lane + width } : { x0: lane, z0: 0, x1: lane + width, z1: CS };
      const rand = rng(hash(cx, cz, 0x7e10, seed));
      const busy = eventfulnessOf(cx, cz, seed, cluster);
      // Mostly plain floor: about half the modules have nothing underfoot, a few have two or three.
      const floors = Math.max(0, Math.min(3, Math.floor(busy.floor * 3 + rand() * 0.8 - 0.9)));
      const ceilings = Math.max(0, Math.min(2, Math.floor(busy.ceiling * 2.6 + rand() * 0.8 - 0.9)));
      const keys = ['fl', 'flGx', 'flGz', 'ceil', 'ceilGx', 'ceilGz'];
      const attempt = (box, boxes, draw) => {
        if (!boxes.every((q) => apart(box, q, 1))) return false;
        const saved = keys.map((k) => R[k].slice());
        draw();
        if (roomy(R, box)) { boxes.push(box); return true; }
        keys.forEach((k, i) => R[k].set(saved[i]));
        return false;
      };

      const floorBoxes = [], ceilBoxes = [], used = new Set();
      // A pillared hall keeps its grid whole: no ramps there, since partitions and pillars keep off them.
      const floorWeights = paletteOf(cluster, seed, FLOOR_KINDS, 0x7e20)
        .map((w, i) => r.skeleton === 'pillar-nave' && FLOOR_KINDS[i].startsWith('ramp') ? 0 : w);
      for (let n = 0; n < floors; n++) {
        const kind = pickKind(rand, FLOOR_KINDS, floorWeights, used);
        for (let tries = 0; tries < 12; tries++) {
          const dir = kind.endsWith('down') ? -1 : 1;
          const f = kind === 'tilt' ? tiltFeature(rand) : kind.startsWith('ramp') ? rampFeature(rand, dir) : stepsFeature(rand, dir);
          if (!f) continue;
          const box = boxOf(f.pieces);
          if (f.clear && laneBox && !apart(box, laneBox, 1)) continue;
          // A ceiling follows a rise it could not clear, and sometimes one it could: the
          // sloped corridor. A sunken floor keeps its ceiling and so grows tall; a ceiling
          // following it down would hang a beam over the floor around it.
          const follow = dir > 0 && kind !== 'tilt' && (f.rise > CEIL - HEADROOM - 0.05 || rand() < 0.45);
          const ok = attempt(box, floorBoxes, () => {
            paint(R.fl, R.flGx, R.flGz, f.pieces);
            if (follow) paint(R.ceil, R.ceilGx, R.ceilGz, f.pieces, CEIL);
          });
          if (!ok) continue;
          if (follow) ceilBoxes.push(box);
          if (f.clear) {
            const { axis, s, sgn, a, b } = f.clear, T = Math.abs(box[axis + '1'] - box[axis + '0']), wide = f.walls.length ? 1 : 0;
            const p0 = Math.max(0, (sgn > 0 ? s : s - T) - 1), p1 = Math.min(CS, (sgn > 0 ? s + T : s) + 1);
            for (let p = p0; p < p1; p++) for (let q = a - wide; q < b + wide; q++) R.clear[axis === 'x' ? q * CS + p : p * CS + q] = 1;
            R.walls.push(...f.walls);
          }
          used.add(kind);
          R.kinds.push(kind + (follow ? '+ceiling' : ''));
          break;
        }
      }

      const ceilWeights = paletteOf(cluster, seed, CEIL_KINDS, 0x7e30);
      for (let n = 0; n < ceilings; n++) {
        const kind = pickKind(rand, CEIL_KINDS, ceilWeights, used);
        for (let tries = 0; tries < 12; tries++) {
          const pieces = ceilingFeature(rand, kind);
          if (!pieces) continue;
          if (!attempt(boxOf(pieces), ceilBoxes, () => paint(R.ceil, R.ceilGx, R.ceilGz, pieces))) continue;
          used.add(kind);
          R.kinds.push(kind);
          break;
        }
      }
      return R;
    }

    Object.assign(S, { reliefOf, eventfulnessOf, RELIEF_KINDS: FLOOR_KINDS.concat(CEIL_KINDS), HEADROOM });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['06-relief'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
