/* level0/deep/12-state.js — the deep level, layer 12: state.
 * Owns the per-region quantum state: makeRegion, probabilities, evolve, collapsePure and
 * the entangled pairs (pairSeed, pairFor, evolvePair, pairMarginal, collapsePair).
 * Needs: 01-contract (unit, basisFor, grammarOf, recallOrder); 09-linalg (eigSym, unitary,
 * sandwich); Arch (hash, clusterOf, macroOf, level0.depthAt).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { hash, clusterOf, macroOf } = S.Arch;
    const { depthAt } = S.Arch.level0;
    const { unit, basisFor, grammarOf, biomeOf, recallOrder, eigSym, unitary, sandwich } = S;

    /* ---------- per-region quantum state ---------- */
    function makeRegion(sys, cx, cz, now) {
      const seed = sys.opts.seed, K = sys.opts.K;
      // Heat: the off-diagonal coupling and the dephasing rate scale with T, and the prior is
      // mixed by gamma = 1 - 1/T. T = 1 is exactly the old (cold, pure-prior) model.
      const temp = sys.opts.temperature;
      const modes = basisFor(cx, cz, seed, K);
      const H = new Float64Array(K * K);
      for (let k = 0; k < K; k++) H[k * K + k] = sys.opts.omega0 * modes[k].E;
      for (let a = 0; a < K; a++) {
        for (let b = a + 1; b < K; b++) {
          const v = (unit(hash(cx, cz, 0x77 + a * 13 + b, seed)) * 2 - 1) * sys.opts.coupling * sys.opts.omega0 * temp;
          H[a * K + b] = v;
          H[b * K + a] = v;
        }
      }
      const eig = eigSym(H, K);
      const tau = sys.opts.tau * (0.8 + 0.4 * unit(hash(cx, cz, 0x7a0, seed))) / temp;
      // The seam contract: side X of this chunk is the facing side of its neighbour. For a
      // quantum neighbour that is the same pure hash (symmetric by construction); for the
      // protected depth <= 2 guard band the host supplies the neighbour's ACTUAL border, so a
      // doorway can never open into a wall. edgeOf defaults to the pure contract.
      const eo = sys.edgeOf;
      // rho = (1-gamma)|psi><psi| + gamma I/K: one diagonal 1/K, off-diagonals 1/(K T).
      const rhoRe = new Float64Array(K * K).fill(1 / (K * temp));
      for (let k = 0; k < K; k++) rhoRe[k * K + k] = 1 / K;
      const depth = depthAt(cx, cz), cluster = clusterOf(cx, cz, seed);
      const macro = macroOf(cx, cz, seed, cluster);
      const skeleton = grammarOf({ cx, cz, seed, cluster, macro });
      const territory = sys.generatorRevision >= 5 && sys.opts.biomes
        ? S.territoryOf(cx,cz,seed,cluster,macro) : null;
      const r = {
        id: cx + ',' + cz, cx, cz, K, seed, modes, H, eig, tau, temp,
        depth, cluster, skeleton, macro,
        territory,
        historyKey: null, historyStage: 0, historyRevision: 0, historyVisit: 0, historyMode: null,
        biome: sys.generatorRevision >= 5
          ? macro.role === 'wing' && skeleton === 'open-floor' ? territory : null
          : sys.opts.biomes ? biomeOf(cx, cz, seed, cluster, macro, skeleton) : null,
        recallOrder: recallOrder(cx, cz, seed),
        recallLoss: 0, lastThawedAt: -Infinity,
        edge: {
          W: eo(cx - 1, cz, 'E'),
          E: eo(cx + 1, cz, 'W'),
          N: eo(cx, cz - 1, 'S'),
          S: eo(cx, cz + 1, 'N'),
        },
        rhoRe,
        rhoIm: new Float64Array(K * K),
        tLast: now, measureCount: 0, lastK: -1, layouts: [], measured: false, frozen: false,
        pair: null, pairSide: -1, lastP: null, bodyCarve: false, bodyCell: null, bodyPoint: null,
      };
      return r;
    }

    function probabilities(r) {
      const K = r.K, p = new Float64Array(K);
      let sum = 0;
      for (let k = 0; k < K; k++) { p[k] = Math.max(0, r.rhoRe[k * K + k]); sum += p[k]; }
      if (!(sum > 0)) { p.fill(1 / K); return p; }
      for (let k = 0; k < K; k++) p[k] /= sum;
      return p;
    }


    function evolve(r, now) {
      if (r.pair) return;                     // the pair owns the clock
      let dt = (now - r.tLast) / 1000;
      if (!(dt > 0)) { r.tLast = now; return; }
      const opts = r.sys.opts;
      const clamped = Math.min(dt, opts.maxEvolve);
      const steps = Math.max(1, Math.ceil(clamped / opts.dt));
      const h = clamped / steps;
      const { ur, ui } = unitary(r.eig.eps, r.eig.V, r.K, h);
      const damp = Math.exp(-h / r.tau);
      for (let s = 0; s < steps; s++) {
        sandwich(r.rhoRe, r.rhoIm, r.K, ur, ui);
        for (let a = 0; a < r.K; a++) for (let b = 0; b < r.K; b++) {
          if (a !== b) { r.rhoRe[a * r.K + b] *= damp; r.rhoIm[a * r.K + b] *= damp; }
        }
      }
      r.tLast = now;
    }


    function collapsePure(r, k) {
      r.rhoRe.fill(0);
      r.rhoIm.fill(0);
      r.rhoRe[k * r.K + k] = 1;
    }

    /* ---------- entangled pairs: 2 x 2 chunk blocks, joint state over 2 x 2 layouts ---------- */
    // Paired chunks are diagonal halves of a 2 x 2 block (canonical: even cx); each side has
    // two admissible layouts and the joint state is cos(a)|00> + e^{i phi} sin(a)|11>.
    function pairSeed(cx, cz, seed) { return hash(cx, cz, 0xe17, seed); }
    // Called with the canonical half (ax, az); the partner is (ax^1, az^1).
    function pairFor(sys, ax, az, now) {
      const seed = sys.opts.seed;
      if (hash(ax, az, 0xe17, seed) % sys.opts.entangleEvery !== 0) return null;
      const bx = ax ^ 1, bz = az ^ 1;
      const a = sys.regions.get(ax + ',' + az);
      const b = sys.regions.get(bx + ',' + bz);
      if (!a || !b) return null;
      if (a.pair || b.pair) return a.pair || b.pair;
      const K = 2;
      const HA = new Float64Array(4), HB = new Float64Array(4);
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        HA[i * 2 + j] = a.H[i * a.K + j];
        HB[i * 2 + j] = b.H[i * b.K + j];
      }
      const alpha = 0.55 + 0.65 * unit(pairSeed(ax, az, seed));
      const phi = 2 * Math.PI * unit(pairSeed(ax, az, seed ^ 0x51));
      const amp = [Math.cos(alpha), 0, 0, Math.sin(alpha) * Math.cos(phi)];
      const ampI = [0, 0, 0, Math.sin(alpha) * Math.sin(phi)];
      const rhoRe = new Float64Array(16), rhoIm = new Float64Array(16);
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        rhoRe[i * 4 + j] = amp[i] * amp[j] + ampI[i] * ampI[j];
        rhoIm[i * 4 + j] = ampI[i] * amp[j] - amp[i] * ampI[j];
      }
      const pair = {
        idA: ax + ',' + az, idB: bx + ',' + bz, a, b,
        eigA: eigSym(HA, 2), eigB: eigSym(HB, 2), K,
        rhoRe, rhoIm, tLast: now, measureCount: 0, alpha, phi,
        sys,
      };
      a.pair = pair; b.pair = pair;
      a.pairSide = 0; b.pairSide = 1;
      return pair;
    }

    function evolvePair(pair, now) {
      let dt = (now - pair.tLast) / 1000;
      if (!(dt > 0)) { pair.tLast = now; return; }
      const opts = pair.sys.opts;
      const clamped = Math.min(dt, opts.maxEvolve);
      const steps = Math.max(1, Math.ceil(clamped / opts.dt));
      const h = clamped / steps;
      const ua = unitary(pair.eigA.eps, pair.eigA.V, 2, h);
      const ub = unitary(pair.eigB.eps, pair.eigB.V, 2, h);
      const ur = new Float64Array(16), ui = new Float64Array(16);
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        for (let k = 0; k < 2; k++) for (let l = 0; l < 2; l++) {
          const ar = ua.ur[i * 2 + k], ai = ua.ui[i * 2 + k];
          const br = ub.ur[j * 2 + l], bi = ub.ui[j * 2 + l];
          ur[(i * 2 + j) * 4 + (k * 2 + l)] = ar * br - ai * bi;
          ui[(i * 2 + j) * 4 + (k * 2 + l)] = ar * bi + ai * br;
        }
      }
      const dA = Math.exp(-h / pair.a.tau), dB = Math.exp(-h / pair.b.tau);
      for (let s = 0; s < steps; s++) {
        sandwich(pair.rhoRe, pair.rhoIm, 4, ur, ui);
        for (let i = 0; i < 4; i++) {
          for (let j = 0; j < 4; j++) {
            if (i === j) continue;
            const d = ((i >> 1) === (j >> 1) ? 1 : dA) * ((i & 1) === (j & 1) ? 1 : dB);
            pair.rhoRe[i * 4 + j] *= d;
            pair.rhoIm[i * 4 + j] *= d;
          }
        }
      }
      pair.tLast = now;
    }

    function pairMarginal(pair, side) {
      const p = new Float64Array(2);
      for (let k = 0; k < 2; k++) {
        for (let o = 0; o < 2; o++) {
          const i = side === 0 ? k * 2 + o : o * 2 + k;
          p[k] += Math.max(0, pair.rhoRe[i * 4 + i]);
        }
      }
      const s = p[0] + p[1];
      if (s > 0) { p[0] /= s; p[1] /= s; } else { p[0] = p[1] = 0.5; }
      return p;
    }

    function collapsePair(pair, side, k) {
      const keep = new Uint8Array(4);
      for (let o = 0; o < 2; o++) keep[side === 0 ? k * 2 + o : o * 2 + k] = 1;
      let tr = 0;
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        if (!keep[i] || !keep[j]) { pair.rhoRe[i * 4 + j] = 0; pair.rhoIm[i * 4 + j] = 0; }
        else if (i === j) tr += pair.rhoRe[i * 4 + j];
      }
      if (tr > 0) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        pair.rhoRe[i * 4 + j] /= tr;
        pair.rhoIm[i * 4 + j] /= tr;
      }
    }

    Object.assign(S, { makeRegion, probabilities, evolve, collapsePure, pairFor, evolvePair,
      pairMarginal, collapsePair });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['12-state'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
