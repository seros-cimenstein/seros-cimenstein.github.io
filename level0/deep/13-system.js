/* level0/deep/13-system.js — the deep level, layer 13: system.
 * Owns the system: create (the sys object: prepare, layout, serialize and the rest) and
 * restore.
 * Needs: 01-contract (VERSION, CS, NC, DEFAULTS, edgeOpenings); 09-linalg (eigSym); 10-camera
 * (camera, boxVisible, classicalBoxVisible, nearBody); 11-layout (NB, finalizeLayout); 12-state
 * (makeRegion, probabilities, evolve, collapsePure, pairFor, evolvePair, pairMarginal,
 * collapsePair); Arch (hash, rng, level0.depthAt).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { hash, rng } = S.Arch;
    const { depthAt, STOREY_SPAN, STOREY_H, storeyOf, physCx, storeyFromY } = S.Arch.level0;
    const { VERSION, CS, NC, DEFAULTS, edgeOpenings, eigSym, camera, boxVisible,
      classicalBoxVisible, nearBody, NB, finalizeLayout, makeRegion, probabilities, evolve,
      collapsePure, pairFor, evolvePair, pairMarginal, collapsePair } = S;

    /* ---------- the system ---------- */
    function create(options) {
      const opts = Object.assign({}, DEFAULTS, options || {});
      const regions = new Map();
      const frozen = new Set();
      const pairs = new Map();
      // Per world seed. Packed cx includes the signed storey as well as the physical column.
      const notes = new Map(), pairNotes = new Map();
      const log = [];
      const seed = opts.seed;
      let planBuilds = 0;
      const sys = {
        opts, regions, frozen, pairs, log,
        regionCap: opts.regionCap,
        nowFn: opts.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now())),
        seq: 0,
      };
      // Openness of chunk (cx,cz)'s own border on `side` (1 = open). The default is the pure
      // edge grammar; the host may replace it to honour a classical neighbour's real border.
      sys.edgeOf = opts.edgeOf || ((cx, cz, side) => (side === 'W' ? edgeOpenings(cx, cz, 'W', seed)
        : side === 'E' ? edgeOpenings(cx + 1, cz, 'W', seed)
          : side === 'N' ? edgeOpenings(cx, cz, 'N', seed)
            : edgeOpenings(cx, cz + 1, 'N', seed)));

      function nowMs(t) { return t === undefined ? sys.nowFn() : t; }
      // The log keeps every collapse/pair-collapse and the newest VIEW_CAP view entries, so a
      // ten-minute roam cannot grow it without bound. Deterministic (same inputs, same cuts).
      const VIEW_CAP = 64, LOG_CAP = 8192;
      function pushLog(entry) {
        log.push(entry);
        if (log.length <= 1024) return;
        let views = 0;
        for (let i = log.length - 1; i >= 0; i--) if (log[i].type === 'view') views++;
        if (views > VIEW_CAP) {
          let drop = views - VIEW_CAP;
          for (let i = 0; i < log.length && drop > 0;) {
            if (log[i].type === 'view') { log.splice(i, 1); drop--; } else i++;
          }
        }
        if (log.length > LOG_CAP) log.splice(0, log.length - LOG_CAP);
      }

      function materialize(x, z, t) {
        const r = makeRegion(sys, x, z, t), n = notes.get(r.id);
        r.sys = sys;
        if (n) {
          Object.assign(r, n, { measured: true, prearmed: true });
          collapsePure(r, r.lastK);
          notes.delete(r.id);
        }
        regions.set(r.id, r);
        return r;
      }

      function forget(r) {
        if (r.measured) {
          const L = r.layouts[r.lastK];
          notes.set(r.id, {
            lastK: r.lastK, measureCount: r.measureCount, recallLoss: r.recallLoss,
            bodyCarve: r.bodyCarve, bodyCell: r.bodyCell, tLast: r.tLast,
            replayCell: L ? L.builtWithCell : 'replayCell' in r ? r.replayCell : r.bodyCell,
          });
        }
        regions.delete(r.id);
      }

      function trim(keep) {
        if (regions.size <= opts.regionCap) return;
        for (const r of regions.values()) {
          const p = r.pair;
          if (r === keep || r.frozen || (p && (p === keep?.pair || p.a.frozen || p.b.frozen))) continue;
          if (p) {
            const id = p.idA + '|' + p.idB;
            if (p.measureCount) pairNotes.set(id, { tLast: p.tLast, measureCount: p.measureCount,
              rhoRe: Array.from(p.rhoRe), rhoIm: Array.from(p.rhoIm) });
            pairs.delete(id);
            forget(p.a); forget(p.b);
          } else forget(r);
          if (regions.size <= opts.regionCap) break;
        }
      }

      function prepare(cx, cz, t) {
        if (depthAt(cx, cz) < opts.depth) return null;
        const id = cx + ',' + cz;
        let r = regions.get(id);
        if (r) {
          regions.delete(id); regions.set(id, r); // move to the recent end
          return r;
        }
        r = materialize(cx, cz, t);
        // Canonical diagonal of a 2 x 2 block (even cx), so the decision does not depend on
        // which half is visited first.
        const even = (cx & 1) === 0;
        const ax = even ? cx : cx ^ 1, az = even ? cz : cz ^ 1;
        if (hash(ax, az, 0xe17, opts.seed) % opts.entangleEvery === 0) {
          for (const [x, z] of [[ax, az], [ax ^ 1, az ^ 1]]) {
            const oid = x + ',' + z;
            if (!regions.has(oid) && depthAt(x, z) >= opts.depth) {
              materialize(x, z, t);
            }
          }
          const pair = pairFor(sys, ax, az, t);
          if (pair) {
            const pid = pair.idA + '|' + pair.idB, n = pairNotes.get(pid);
            if (n) {
              pair.rhoRe.set(n.rhoRe); pair.rhoIm.set(n.rhoIm);
              pair.tLast = n.tLast; pair.measureCount = n.measureCount;
              pairNotes.delete(pid);
            }
            pairs.set(pid, pair);
          }
        }
        trim(r);
        return r;
      }

      function layout(r) {
        if (r.lastK < 0) return null;
        let L = r.layouts[r.lastK];
        if (!L) {
          L = finalizeLayout(r, r.lastK, 'replayCell' in r ? r.replayCell : r.bodyCell || null);
          delete r.replayCell;
          r.layouts[r.lastK] = L;
          planBuilds++;
        }
        return L;
      }

      // Draw from p, rejecting modes the integration's constraint vetoes. Deterministic; if
      // every mode is vetoed the most likely one is used and the collapse is logged as forced.
      function choose(r, p, cell, forced) {
        const bad = new Set();
        for (let attempt = 0; attempt <= p.length; attempt++) {
          let tot = 0;
          for (let i = 0; i < p.length; i++) if (!bad.has(i)) tot += p[i];
          if (!(tot > 0)) break;
          const rand = rng(hash(r.cx, r.cz, r.measureCount + 1 + attempt * 101, opts.seed ^ 0x51ed));
          let x = rand() * tot, acc = 0, k = -1;
          for (let i = 0; i < p.length; i++) {
            if (bad.has(i)) continue;
            acc += p[i];
            if (x < acc) { k = i; break; }
          }
          if (k < 0) for (let i = p.length - 1; i >= 0; i--) if (!bad.has(i) && p[i] > 0) { k = i; break; }
          if (k < 0) break;
          // Built lazily by layout() unless a constraint or a body cell needs it now.
          let L = null;
          if (sys.constraint || cell) {
            if (!r.layouts[k]) { L = finalizeLayout(r, k, cell); planBuilds++; } else L = r.layouts[k];
            r.layouts[k] = L;
            if (L.bodyCarve) r.bodyCarve = true;
          }
          if (!sys.constraint || sys.constraint(r.cx, r.cz, k, L)) return k;
          bad.add(k);
        }
        let best = 0;
        for (let i = 1; i < p.length; i++) if (p[i] > p[best]) best = i;
        if (cell) {
          const L = r.layouts[best] || finalizeLayout(r, best, cell);
          r.layouts[best] = L;
          if (L.bodyCarve) r.bodyCarve = true;
        }
        if (forced) forced.value = true;
        return best;
      }

      function measure(r, t, mustOpen) {
        // Frozen (visible) regions refuse measurement: the collapse happened before the frame.
        if (r.frozen) return null;
        if ('replayCell' in r) layout(r);
        if (mustOpen) r.bodyCell = mustOpen;
        const cell = r.bodyCell || null;
        const forced = { value: false };
        if (r.pair) {
          const pair = r.pair;
          evolvePair(pair, t);
          const side = r.pairSide;
          const p = pairMarginal(pair, side);
          const k = choose(r, p, cell, forced);
          collapsePair(pair, side, k);
          pair.measureCount++;
          r.measureCount++;
          r.lastK = k;
          r.measured = true;
          r.lastP = p;
          pushLog({ t, type: 'pair-collapse', region: r.id, k,
            partner: r.pair.a === r ? r.pair.idB : r.pair.idA, forced: forced.value,
            p: Array.from(pairMarginal(pair, 1 - side)) });
          return k;
        }
        evolve(r, t);
        const p = probabilities(r);
        const k = choose(r, p, cell, forced);
        collapsePure(r, k);
        r.measureCount++;
        r.lastK = k;
        r.measured = true;
        r.lastP = p;
        r.zeno = (r.zeno || 0) + 1;
        pushLog({ t, type: 'collapse', region: r.id, k, forced: forced.value, p: Array.from(p) });
        return k;
      }

      function view(v, t) {
        const time = nowMs(t);
        const cam = camera(v);
        const seen = new Set();
        const observed = [], changed = [], still = [], thawed = [];
        const body = {
          lx: Math.floor(cam.eye[0]) - Math.floor(cam.eye[0] / CS) * CS,
          lz: Math.floor(cam.eye[2]) - Math.floor(cam.eye[2] / CS) * CS,
          x: cam.eye[0], z: cam.eye[2],
        };
        // Multi-storey observation: the camera moves in continuous 3D (x, y, z); storeys within
        // vertical view around bodyS are observed and frozen together so no floor visible through
        // an atrium, balcony, stair, overlook slot or shaft can ever collapse in sight.
        const reach = opts.observeReach;
        const rawCx = Math.floor(cam.eye[0] / CS), bodyCz = Math.floor(cam.eye[2] / CS);
        const packedS = storeyOf(rawCx);
        const bodyS = packedS !== 0 ? packedS : storeyFromY(cam.eye[1]);
        const bodyPcx = physCx(rawCx);
        const deepView = bodyS !== 0 || depthAt(bodyPcx, bodyCz) >= opts.depth;
        const pad = deepView ? 8.75 : 0.75;
        const cx0 = bodyPcx - reach, cx1 = bodyPcx + reach, cz0 = bodyCz - reach, cz1 = bodyCz + reach;
        const physCam = packedS !== 0 ? { ...cam, eye: [cam.eye[0] - packedS * STOREY_SPAN * CS, cam.eye[1], cam.eye[2]] } : cam;
        // Only observe adjacent storeys around actual vertical openings reachable from bodyS,
        // keeping flat stretches single-storey while freezing every floor visible through an opening.
        const extra = [null, null, null, null, null];
        if (deepView && Arch.level0.connectorAt) {
          const mark = (slot, cxm, czm, r) => {
            const set = extra[slot] || (extra[slot] = new Set());
            for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) set.add((cxm + dx) + ',' + (czm + dz));
          };
          for (let cz = cz0; cz <= cz1; cz++) for (let pcx = cx0; pcx <= cx1; pcx++) {
            const con = Arch.level0.connectorAt(pcx + bodyS * STOREY_SPAN, cz, opts.seed);
            if (!con) continue;
            const r = Math.max(Math.abs(pcx - bodyPcx), Math.abs(cz - bodyCz)) <= 1 ? 1 : 0;
            if (con.endless) {
              mark(0, pcx, cz, 0); mark(1, pcx, cz, r); mark(3, pcx, cz, r); mark(4, pcx, cz, 0);
            } else {
              for (let ds = -2; ds <= 2; ds++) {
                if (ds !== 0 && con.level + ds >= 0 && con.level + ds < con.stories) {
                  mark(ds + 2, pcx, cz, Math.abs(ds) === 1 ? r : 0);
                }
              }
            }
          }
        }
        for (let ds = -2; ds <= 2; ds++) {
          const slot = ds + 2;
          if (ds !== 0 && !extra[slot]) continue;
          const s = bodyS + ds, yMid = s * STOREY_H + 1.5;
          for (let cz = cz0; cz <= cz1; cz++) {
            for (let pcx = cx0; pcx <= cx1; pcx++) {
              if (ds !== 0 && !extra[slot].has(pcx + ',' + cz)) continue;
              const cx = pcx + s * STOREY_SPAN;
              if (depthAt(cx, cz) < opts.depth) continue;
              const sameStorey = ds === 0;
              const held = sameStorey && nearBody(physCam, pcx, cz, opts.playerHold);
              const vis = deepView ? boxVisible(physCam, pcx, cz, pad, yMid, 3.0) : classicalBoxVisible(physCam, pcx, cz, pad);
              if (!held && !vis) continue;
              const r = prepare(cx, cz, time);
              if (!r) continue;
              seen.add(r.id);
              observed.push(r.id);
              const inside = sameStorey && pcx === bodyPcx && cz === bodyCz;
              if (r.frozen) { still.push(r.id); r.tLast = time; continue; }
              if (r.prearmed) {
                r.prearmed = false;
                r.frozen = true;
                r.tLast = time;
                frozen.add(r.id);
                still.push(r.id);
                pushLog({ t: time, type: 'adopt', region: r.id, k: r.lastK });
                continue;
              }
              // Plain rooms (the host's setting): a region already measured keeps its plan, so
              // nothing seen before changes while the visitor walks or turns away and back.
              if (sys.keep && r.measured) {
                r.frozen = true;
                r.tLast = time;
                frozen.add(r.id);
                still.push(r.id);
                continue;
              }
              if (r.measured && r.measureCount > 0 && r.recallLoss < 4 &&
                Number.isFinite(r.lastThawedAt) && time - r.lastThawedAt >= 2500) {
                r.recallLoss++;
                r.layouts = [];
                r.bodyCarve = false;
              }
              const k = measure(r, time, inside ? { ...body, x: physCam.eye[0] + s * STOREY_SPAN * CS } : null);
              changed.push({ id: r.id, k });
              r.frozen = true;
              frozen.add(r.id);
            }
          }
        }
        for (const id of Array.from(frozen)) {
          if (seen.has(id)) continue;
          const r = regions.get(id);
          if (r) {
            r.frozen = false;
            r.lastThawedAt = time;
          }
          frozen.delete(id);
          thawed.push(id);
        }
        trim(null); // release temporary overflow once the previous frustum thaws
        pushLog({ t: time, type: 'view', eye: [cam.eye[0], cam.eye[2]], yaw: v.yaw || 0,
          pitch: v.pitch || 0, observed, changed: changed.map((c) => c.id), frozen: still });
        return { observed, changed, frozen: still, thawed, t: time };
      }

      // Prewarm an off-screen layout for the renderer. Only the first prewarm measures the
      // region early; the first view adopts it. Later prewarms can still bake the cached
      // layout, but the next view must measure normally after the region has thawed. When the
      // chunk holds a multi-storey connector, prearm its connected adjacent storey ring too so
      // entering a stacked hall never stalls on cold upper/lower layouts.
      function prearmOne(cx, cz, t) {
        if (depthAt(cx, cz) < opts.depth) return false;
        const r = prepare(cx, cz, t);
        if (!r) return false;
        if (r.frozen) return !!layout(r);
        if (!r.measured) {
          // Prediction collapses off-screen; the first view adopts it.
          measure(r, t, null);
          r.prearmed = true;
        }
        return !!layout(r);
      }
      function prearm(cx, cz, t) {
        const ok = prearmOne(cx, cz, t);
        if (ok && Arch.level0.connectorAt) {
          const con = Arch.level0.connectorAt(cx, cz, opts.seed);
          if (con) {
            const pcx = physCx(cx), s = storeyOf(cx);
            const dirs = con.endless ? [-2, -1, 1, 2] : [];
            if (!con.endless) {
              for (let ds = -2; ds <= 2; ds++) {
                if (ds !== 0 && con.level + ds >= 0 && con.level + ds < con.stories) dirs.push(ds);
              }
            }
            for (const ds of dirs) {
              const sx = (s + ds) * STOREY_SPAN, rad = Math.abs(ds) === 1 ? 1 : 0;
              for (let dz = -rad; dz <= rad; dz++) for (let dx = -rad; dx <= rad; dx++) prearmOne(pcx + dx + sx, cz + dz, t);
            }
          }
        }
        return ok;
      }

      function regionAt(x, z) {
        const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
        return depthAt(cx, cz) < opts.depth ? null : prepare(cx, cz, nowMs());
      }

      function planAt(x, z) {
        const r = regionAt(x, z);
        if (!r) return null;
        const L = layout(r);
        if (!L) return null;
        const lx = Math.floor(x) - r.cx * CS, lz = Math.floor(z) - r.cz * CS;
        return { region: r, layout: L, lx, lz, solid: L.solid[lz * CS + lx] };
      }

      function stats(id) {
        const r = typeof id === 'string' ? regions.get(id) : id;
        if (!r) return null;
        const p = r.pair ? pairMarginal(r.pair, r.pairSide) : probabilities(r);
        const rho = r.pair ? localRho(r) : { re: r.rhoRe, im: r.rhoIm, K: r.K };
        let coh = 0;
        for (let a = 0; a < rho.K; a++) for (let b = 0; b < rho.K; b++) {
          if (a !== b) coh += rho.re[a * rho.K + b] * rho.re[a * rho.K + b] + rho.im[a * rho.K + b] * rho.im[a * rho.K + b];
        }
        let pur = 0;
        for (let a = 0; a < rho.K; a++) for (let b = 0; b < rho.K; b++) {
          pur += rho.re[a * rho.K + b] * rho.re[b * rho.K + a] - rho.im[a * rho.K + b] * rho.im[b * rho.K + a];
        }
        const chosen = r.lastK >= 0 ? r.modes[r.lastK] : null;
        return {
          id: r.id, cx: r.cx, cz: r.cz, K: r.pair ? 2 : r.K, p: Array.from(p),
          lastP: r.lastP ? Array.from(r.lastP) : null, measured: r.measured,
          lastK: r.lastK, mode: chosen ? { m: chosen.A.m, n: chosen.A.n } : null,
          frozen: r.frozen, measureCount: r.measureCount, coherence: coh, purity: pur,
          skeleton: r.skeleton, recallTier: r.recallOrder[r.lastK] ?? null,
          recallLoss: r.recallLoss,
          entangled: !!r.pair, partner: r.pair ? (r.pair.a === r ? r.pair.idB : r.pair.idA) : null,
          tau: r.tau, temperature: r.sys.opts.temperature, modes: r.modes.map((m) => [m.A.m, m.A.n, m.E]),
        };
      }

      function localRho(r) {
        const pair = r.pair, K = 2;
        const re = new Float64Array(4), im = new Float64Array(4);
        const s = r.pairSide;
        for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
          let sr = 0, si = 0;
          for (let o = 0; o < 2; o++) {
            const i = s === 0 ? a * 2 + o : o * 2 + a;
            const j = s === 0 ? b * 2 + o : o * 2 + b;
            sr += pair.rhoRe[i * 4 + j];
            si += pair.rhoIm[i * 4 + j];
          }
          re[a * K + b] = sr;
          im[a * K + b] = si;
        }
        return { re, im, K };
      }

      function verify(id) {
        const r = typeof id === 'string' ? regions.get(id) : id;
        const L = r && layout(r);
        if (!r || !L) return null;
        const bad = [];
        // The seam is thin now: every owned W/N span must carry exactly the contract's state
        // (a seam wall on a solid span, a gap on an open one), and no foreign E/S wall exists.
        const covW = new Uint8Array(CS), covN = new Uint8Array(CS);
        for (const p of L.segs) {
          if (!p.seam) continue;
          if (Math.abs(p.ax) < 0.01 && Math.abs(p.bx) < 0.01) covW[Math.min(CS - 1, Math.floor((p.az + p.bz) / 2))]++;
          else if (Math.abs(p.az) < 0.01 && Math.abs(p.bz) < 0.01) covN[Math.min(CS - 1, Math.floor((p.ax + p.bx) / 2))]++;
          else bad.push('foreign');
        }
        for (let i = 0; i < CS; i++) {
          if (!!covW[i] !== (L.seam.ownW && !r.edge.W[i])) bad.push('W' + i);
          if (!!covN[i] !== (L.seam.ownN && !r.edge.N[i])) bad.push('N' + i);
        }
        const comp = new Int16Array(NC).fill(-1);
        let comps = 0, open = 0;
        for (let i = 0; i < NC; i++) {
          if (L.solid[i] || comp[i] >= 0) continue;
          const q = [i];
          comp[i] = comps;
          for (let h = 0; h < q.length; h++) {
            const c = q[h], x = c % CS, z = (c / CS) | 0;
            for (let d = 0; d < 4; d++) {
              const nx = x + NB[d][0], nz = z + NB[d][1];
              if (nx < 0 || nz < 0 || nx >= CS || nz >= CS) continue;
              const j = nz * CS + nx;
              if (!L.solid[j] && comp[j] < 0) { comp[j] = comps; q.push(j); }
            }
          }
          comps++;
        }
        for (let i = 0; i < NC; i++) if (!L.solid[i]) open++;
        return { id: r.id, components: comps, open, border: bad, breached: [],
          hash: L.hash, bodyCarve: L.bodyCarve };
      }

      function serialize() {
        const R = {};
        for (const [id, r] of regions) {
          R[id] = {
            measured: r.measured, frozen: r.frozen, tLast: r.tLast, measureCount: r.measureCount,
            lastK: r.lastK, prearmed: !!r.prearmed, bodyCarve: r.bodyCarve, bodyCell: r.bodyCell, pairSide: r.pairSide,
            replayCell: r.layouts[r.lastK] ? r.layouts[r.lastK].builtWithCell : 'replayCell' in r ? r.replayCell : r.bodyCell,
            recallLoss: r.recallLoss, lastThawedAt: r.lastThawedAt,
            rhoRe: Array.from(r.rhoRe), rhoIm: Array.from(r.rhoIm),
          };
        }
        const P = [];
        for (const [id, p] of pairs) {
          P.push({ id, idA: p.idA, idB: p.idB, tLast: p.tLast, measureCount: p.measureCount,
            rhoRe: Array.from(p.rhoRe), rhoIm: Array.from(p.rhoIm) });
        }
        return { v: VERSION, seed: opts.seed, K: opts.K, opts, regions: R, pairs: P,
          notes: [...notes], pairNotes: [...pairNotes], log: log.slice(), seq: sys.seq };
      }

      sys.restoreNotes = (obj) => {
        for (const [id, n] of obj.notes || []) notes.set(id, n);
        for (const [id, n] of obj.pairNotes || []) pairNotes.set(id, n);
      };
      sys.view = view;
      sys.prepare = prepare;
      sys.measure = (id, t, mustOpen) => {
        const r = typeof id === 'string' ? regions.get(id) : id;
        return r ? measure(r, t, mustOpen) : null;
      };
      sys.layout = (id) => {
        let r = typeof id === 'string' ? regions.get(id) : id;
        if (!r && notes.has(id)) {
          const [cx, cz] = id.split(',').map(Number);
          r = prepare(cx, cz, nowMs());
        }
        return r ? layout(r) : null;
      };
      // Placeholder for array sizing only; layout() stays null until a collapse.
      sys.prior = (id) => {
        const r = typeof id === 'string' ? regions.get(id) : id;
        if (!r) return null;
        return r.priorLayout || (r.priorLayout = finalizeLayout(r, 0, null));
      };
      sys.planAt = planAt;
      sys.regionAt = regionAt;
      sys.stats = stats;
      sys.verify = verify;
      sys.serialize = serialize;
      sys.edge = (cx, cz, side) => (side === 'W' ? edgeOpenings(cx, cz, 'W', opts.seed)
        : side === 'E' ? edgeOpenings(cx + 1, cz, 'W', opts.seed)
          : side === 'N' ? edgeOpenings(cx, cz, 'N', opts.seed)
            : edgeOpenings(cx, cz + 1, 'N', opts.seed));
      sys.depth = depthAt;
      sys.now = nowMs;
      sys.entangled = (id) => { const r = regions.get(id); return r && r.pair ? (r.pair.a === r ? r.pair.idB : r.pair.idA) : null; };
      sys.planBuilds = () => planBuilds;
      sys.prearm = prearm;
      sys.setConstraint = (fn) => { sys.constraint = typeof fn === 'function' ? fn : null; };
      sys.constraint = null;
      sys.keep = false;
      return sys;
    }

    function restore(obj, options) {
      if (!obj || obj.v !== VERSION) throw new Error('quantum: unsupported snapshot');
      const sys = create(Object.assign({}, options || {}, obj.opts || {}, { seed: obj.seed, K: obj.K }));
      // serialize writes oldest first. Preserve that order so continuation evicts the same rooms.
      const ids = Object.keys(obj.regions);
      for (const id of ids) {
        const s = obj.regions[id];
        const [cx, cz] = id.split(',').map(Number);
        const r = sys.prepare(cx, cz, s.tLast) || sys.regions.get(id);
        if (!r) continue;
        r.measured = s.measured;
        r.frozen = s.frozen;
        if (r.frozen) sys.frozen.add(id);
        r.tLast = s.tLast;
        r.measureCount = s.measureCount;
        r.lastK = s.lastK;
        r.prearmed = !!s.prearmed;
        r.bodyCarve = s.bodyCarve;
        r.bodyCell = s.bodyCell || null;
        if ('replayCell' in s) r.replayCell = s.replayCell;
        r.recallLoss = s.recallLoss ?? 0;
        r.lastThawedAt = s.lastThawedAt ?? -Infinity;
        r.rhoRe.set(s.rhoRe);
        r.rhoIm.set(s.rhoIm);
      }
      for (const p of obj.pairs || []) {
        const a = sys.regions.get(p.idA), b = sys.regions.get(p.idB);
        if (!a || !b) continue;
        let pair = a.pair;
        if (!pair) {
          pair = { idA: p.idA, idB: p.idB, a, b, tLast: p.tLast, measureCount: p.measureCount,
            rhoRe: new Float64Array(16), rhoIm: new Float64Array(16), sys,
            eigA: eigSym(new Float64Array([a.H[0], a.H[1], a.H[a.K], a.H[a.K + 1]]), 2),
            eigB: eigSym(new Float64Array([b.H[0], b.H[1], b.H[b.K], b.H[b.K + 1]]), 2), K: 2 };
          a.pair = pair; b.pair = pair; a.pairSide = 0; b.pairSide = 1;
          sys.pairs.set(p.idA + '|' + p.idB, pair);
        }
        pair.rhoRe.set(p.rhoRe);
        pair.rhoIm.set(p.rhoIm);
        pair.tLast = p.tLast;
        pair.measureCount = p.measureCount;
      }
      // the log is the record; restoring replays nothing (state is explicit) but keeps the
      // entries so a further serialize() is identical
      sys.restoreNotes(obj);
      sys.log.push.apply(sys.log, obj.log || []);
      return sys;
    }

    Object.assign(S, { create, restore });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['13-system'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
