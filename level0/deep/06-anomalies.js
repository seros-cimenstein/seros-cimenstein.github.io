/* level0/deep/06-anomalies.js — the deep level, layer 6 of 13: anomalies.
 * Owns the room echo, the surface glitches and the paced anomaly roll (applyAnomalies,
 * placeAnomaly).
 * Needs: 02-finishes (finishOf); Arch (hash, rng, ZONES, structuralChance, quietOf, pace).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { hash, rng, ZONES, structuralChance, quietOf, pace } = S.Arch;
    const { finishOf } = S;

    function buildRoomEcho(g, vari, uv) {
      const { r, h, v, opening, floorPatch, roofPatch, patch, guarded, rect } = g;
      const errors = hash(r.cx, r.cz, 0xec02, r.seed);
      opening(false, 4, 12, 4.10, 7.50, 1.45);
      h(4, 12, 4.09); h(4, 12, 11.91);
      opening(false, 4, 12, 11.9, 8.50, 1.7);
      h(11.9, 13.8, 7.68); h(11.9, 13.8, 9.33);
      if (errors & 1) roofPatch(4, 4, 12, 12, 4.3);
      else patch(4, 4, 12, 5, (i) => { uv[i] |= 1; });
      if ((errors & 2) && !guarded(rect(6, 6, 8, 8))) floorPatch(6, 6, 8, 8, -0.20);
      else v(7.6, 9.41, 13.68, 0.23, { y0: 0, y1: 2.6, material: 'brick' });
      vari.fill(0);
      return 'room0';
    }

    const SECTION_ANOMALIES = ['ceiling-pinch', 'stair-to-nowhere', 'floor-dips', 'hanging-soffit'];
    const BAY_ANOMALIES = ['blind-door', 'high-or-inverted-door', 'homothetic-openings', 'glass-view-room'];
    const SURFACE_MARKS = new Set(['material-split', 'uv-glitch']);

    // A smeared band of texture coordinates; severe or deep copies also lose the finish.
    function surfaceGlitch(patch, uv, vari, rand, depth, recallLoss, severe = false) {
      const width = severe ? 8 : 3 + (rand() * 4 | 0), at = 2 + (rand() * (13 - width) | 0);
      const bits = severe ? 3 : 1 + (rand() * 3 | 0);
      patch(at, 2, at + width, 14, (i) => { uv[i] |= bits; });
      if (severe || (depth >= 6 || recallLoss >= 3) && rand() < 0.25) {
        patch(at, 2, at + width, 4, (i) => { vari[i] = 11; });
      }
    }

    // One precise wrong thing: at most one structural anomaly per plan (surface marks are
    // free). Depth 3 stays nearly clean (a rare low ceiling or soffit); bays open from depth 6.
    // A quiet building inherits nothing: only its recall tiers and recall loss mark it.
    function applyAnomalies(g, k, tier, vari, tint, uv) {
      const { r, patch } = g, { cx, cz, seed, depth, area, cluster, recallLoss, echo } = r;
      const rand = rng(hash(cx, cz, 0xcf01 + k * 109, seed)), done = new Set();
      const bleed = (target, exact = false) => {
        const at = 5 + (rand() * 7 | 0), across = rand() < 0.5;
        const f = finishOf(target, cluster.h, depth), cutoff = !exact && rand() < 0.35;
        const apply = (i) => { vari[i] = cutoff ? 10 : f.vari; if (!cutoff || exact) tint[i] = f.tint; };
        if (across) patch(at, 2, 14, 14, apply);
        else patch(2, at, 14, 14, apply);
        done.add('material-split');
      };
      const glitch = (severe = false) => {
        surfaceGlitch(patch, uv, vari, rand, depth, recallLoss, severe);
        done.add('uv-glitch');
      };
      const other = () => ZONES[(ZONES.indexOf(area) + 1 + (rand() * (ZONES.length - 1) | 0)) % ZONES.length];
      const place = (names, first = rand() * names.length | 0) => {
        for (const name of done) if (!SURFACE_MARKS.has(name)) return false;
        for (let i = 0; i < names.length; i++) {
          const name = names[(i + first) % names.length];
          if (placeAnomaly(g, name, rand, tint)) { done.add(name); return true; }
        }
        return false;
      };
      if (depth >= 4) {
        const deep = depth >= 6;
        if (tier === 'bled-memory') { bleed(other()); place(deep ? ['glass-view-room', 'hanging-soffit'] : ['hanging-soffit']); }
        if (tier === 'section-drift') place(SECTION_ANOMALIES);
        if (tier === 'degraded-copy') { glitch(); if (deep) place(BAY_ANOMALIES.slice(0, 3)); }
        // Even a fresh copy inherits deeper regions' structural illogicality, unless the building is quiet.
        if (rand() < structuralChance(depth, recallLoss) && !quietOf(cluster, depth, seed)) place(deep ? BAY_ANOMALIES : SECTION_ANOMALIES);
      }
      if (depth === 3 && rand() < pace(depth).soft) place(['ceiling-pinch', 'hanging-soffit']);
      if (recallLoss >= 1 && rand() < 0.4) glitch();
      if (recallLoss >= 2 && depth >= 4) {
        bleed(other());
        place(['floor-dips', ...(depth >= 6 ? ['high-or-inverted-door'] : [])]);
      }
      if (recallLoss >= 3 && depth >= 4) {
        const v = 3 + (rand() * 7 | 0), u = 3 + (rand() * 7 | 0), hue = rand() < 0.5 ? 4 : 5;
        patch(u, v, u + 4, v + 4, (i) => { tint[i] = hue; });
        if (depth >= 6) place(['homothetic-openings']);
      }
      if (recallLoss === 4) glitch(true);
      if (echo?.kind === 'bleed') bleed(echo.area, true);
      return Array.from(done);
    }

    function placeAnomaly(g, kind, rand, tint) {
      const { r, base, laneMid, h, v, detail, window, markDoor, batch, floorPatch, roofPatch, patch, clearSite, cell, accentLights } = g;
      const tintError = () => rand() < 0.5 ? 'redFrost' : 'greenFrost';
      if (kind === 'floor-dips') {
        const count = 2 + (rand() * 3 | 0);
        if (rand() < 0.27) {
          const from = 4 + (rand() * 6 | 0);
          for (let i = 0; i < 6; i++) {
            const at = 4 + (from - 4 + i) % 6;
            if (!clearSite(4, at, 12, 12, 0.25)) continue;
            floorPatch(4, at, 12, 12, -0.16);
            patch(4, at, 12, at + 2, (c) => { tint[c] = 4; });
            return true;
          }
        }
        let dug = 0;
        for (let n = 0; n < 14 && dug < count; n++) {
          const u = 4 + (rand() * 7 | 0), v = 4 + (rand() * 7 | 0), w = 1 + (rand() * 2 | 0);
          if (!clearSite(u, v, u + w, v + w, 0.12)) continue;
          floorPatch(u, v, u + w, v + w, -0.18 - 0.10 * rand());
          dug++;
        }
        return dug > 0;
      }

      // Try a few compact interiors; preserving the circulation behind a bay matters
      // more than forcing every operator into every canonical skeleton.
      for (let attempt = 0; attempt < 8; attempt++) {
        const wide = kind === 'homothetic-openings' || kind === 'hanging-soffit';
        const room = kind === 'glass-view-room', stair = kind === 'stair-to-nowhere', pinch = kind === 'ceiling-pinch';
        const len = wide ? 6 + (rand() * 2 | 0) : room ? 3 + (rand() * 2 | 0) : 2;
        const span = stair ? 4 : room ? 3 : pinch ? 4 : 1;
        const a = 3 + (rand() * (11 - len) | 0), b = a + len;
        const z = 3 + (rand() * (11 - span) | 0), back = z + span;
        const front = Math.abs(laneMid - z) <= Math.abs(laneMid - back) ? z : back;
        const sign = front === z ? 1 : -1;
        if (!clearSite(a, z, b, back, 0.75)) continue;
        const mid = (a + b) / 2;
        switch (kind) {
          case 'ceiling-pinch': {
            const top = Math.min(base, 4.08);
            roofPatch(a, z, b, back, top, (1.76 - top) / span);
            return true;
          }
          case 'hanging-soffit': {
            if (base < 2.55) return false;
            const y = 2.20 + 0.15 * rand();
            if (batch(() => h(a, b, z + 0.5, 0.42, { y0: y, y1: base, material: 'fascia', cap: 'concrete', underside: true }))) return true;
            break;
          }
          case 'stair-to-nowhere': {
            const step = 0.26 + 0.04 * rand(), n = rand() < 0.5 ? 3 : 4, end = z + n;
            if (!batch(() => {
              v(z, end + 0.075, a); v(z, end + 0.075, b); h(a - 0.075, b + 0.075, end);
            })) break;
            for (let i = 0; i < n; i++) floorPatch(a, z + i, b, z + i + 1, step * (i + 1));
            roofPatch(a, z, b, end, Math.max(base, step * n + 1.85));
            return true;
          }
          case 'glass-view-room': {
            const far = front === z ? back : z;
            const glassA = mid - 0.70, glassB = mid + 0.70, door = a + 0.97;
            if (!batch(() => {
              h(a, glassA, front); window(true, glassA, glassB, front, base); h(glassB, b, front);
              v(z - 0.075, back + 0.075, a); v(z - 0.075, back + 0.075, b);
              h(a, door - 0.56, far); h(door + 0.56, b, far);
              if (r.area === 'dark') detail(true, mid - 0.33, mid + 0.33, far - sign * 0.09, 1.4, Math.min(base, 2.03), tintError());
            })) break;
            markDoor(true, far, door, false);
            accentLights.push(cell(Math.floor(mid), z + 1));
            return true;
          }
          case 'homothetic-openings': {
            const at = front + sign * 0.28, n = rand() < 0.55 ? 3 : 4;
            const width = [1.15, 0.88, 0.67, 0.50], height = [2.15, 1.66, 1.26, 0.94], bottoms = [0.08, -0.04, -0.18, -0.32];
            if (batch(() => {
              h(a, b, at + sign * 0.39, 0.15);
              let end = a;
              for (let i = 0; i < n; i++) {
                const x = a + 0.47 + i * (len - 0.45) / n, y = bottoms[i], top = Math.min(base - 0.05, y + height[i]);
                h(end, x, at, 0.19);
                if (y > 0) h(x, x + width[i], at, 0.23, { y0: 0, y1: y, material: 'skirting', cap: 'coping' });
                detail(true, x, x + width[i], at, top, base, 'partition');
                const near = at - sign * 0.09, far = at + sign * 0.32;
                detail(false, Math.min(near, far), Math.max(near, far), x, Math.max(0, y), top, 'coping');
                detail(false, Math.min(near, far), Math.max(near, far), x + width[i], Math.max(0, y), top, 'coping');
                end = x + width[i];
              }
              h(end, b, at, 0.19);
            })) return true;
            break;
          }
          default: {
            const at = front + sign * 0.27, high = kind !== 'blind-door' && base >= 3.4;
            const y = high ? 1.15 + (Math.min(1.5, base - 1.97) - 1.15) * rand() : 0.025;
            const top = Math.min(base - 0.025, y + (high ? 1.95 : 2.05)), inverted = kind !== 'blind-door' && !high;
            if (batch(() => {
              h(a, mid - 0.45, at, 0.26); h(mid + 0.45, b, at, 0.26);
              h(mid - 0.45, mid + 0.45, at + sign * 0.24, 0.16,
                { y0: 0, y1: base, material: kind === 'blind-door' ? 'brick' : 'partition' });
              if (high) h(mid - 0.49, mid + 0.49, at, 0.24, { y0: y - 0.09, y1: y, material: 'skirting', cap: 'coping' });
              const face = at + sign * 0.142;
              detail(true, mid - 0.45, mid + 0.45, face, inverted ? 0.39 : y, top, inverted ? 'door' : 'uprightDoor');
              if (inverted) detail(true, mid - 0.45, mid + 0.45, face, y, 0.39, 'glass');
              detail(true, mid + 0.27, mid + 0.35, face - sign * 0.024, y + 0.91, y + 0.97, 'brass');
            })) return true;
          }
        }
      }
      return false;
    }

    Object.assign(S, { buildRoomEcho, surfaceGlitch, applyAnomalies });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['06-anomalies'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
