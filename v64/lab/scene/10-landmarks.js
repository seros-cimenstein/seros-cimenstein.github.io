// Landmarks: computes camera poses from the generator's epoch-0 site plans and layouts.
import { layoutCell } from './layout.js';
import { ckey } from './01-cell-store.js';

const DEG = Math.PI / 180;

export function createLandmarks({ gen, toggle, now }, spawn) {
  // ---- landmarks ---------------------------------------------------------------------------
  // Camera poses for tools/lab/lab-frames.py, computed only from the site plan (gen.siteOf) and
  // epoch-0 plans within 6 rings of the spawn cell, so they do not depend on what has been
  // walked. Each is { name, x, z, y (feet), yawDeg, pitchDeg }; a landmark the building does not
  // have is left out. Site fields read: role ('core' | 'spine' | 'wing'), depth, datum, stairSide
  // (the edge of a split level's stair hall), spine.alongX, spine.row, lanes.spine / lanes.finger
  // ({ a, b } world bands), cluster.id; plan fields: rm.role ('lobby'), rm.y0, d.lvl (door floor
  // level), P.decks ([{ x0, z0, x1, z1, y, side }]).
  const FACE_IN = { N: 180, S: 0, W: -90, E: 90 }, FACE_WALL = { N: 0, S: 180, W: 90, E: -90 };
  function landmarks() {
    const RINGS = 6, plans = new Map(), out = [];
    const planOf = (i, j) => { const k = ckey(i, j); if (!plans.has(k)) plans.set(k, gen.plan(i, j, 0)); return plans.get(k); };
    const site = gen.siteOf || null;
    const depthOf = gen.depthOf || ((i, j) => 3 + Math.floor(Math.max(Math.abs(i), Math.abs(j)) / 2));
    const ring = [];
    for (let d = 0; d <= RINGS; d++) for (let j = -d; j <= d; j++) for (let i = -d; i <= d; i++) if (Math.max(Math.abs(i), Math.abs(j)) === d) ring.push([i, j]);
    const first = (fn) => { for (const [i, j] of ring) { const p = fn(i, j); if (p) return p; } return null; };
    const add = (name, p) => { if (p) out.push({ name, x: p.x, z: p.z, y: p.y || 0, yawDeg: p.yawDeg, pitchDeg: p.pitchDeg || 0 }); };
    const size = (rm) => (rm.x1 - rm.x0) * (rm.z1 - rm.z0);
    // 0.9 m inside a room's widest opening, looking in: opening fronts are kept free of props.
    function inside(rm, pitchDeg = 0) {
      let best = null;
      for (const s of ['N', 'S', 'W', 'E']) for (const op of rm.open[s]) if (!best || op.b - op.a > best.op.b - best.op.a) best = { s, op };
      const y = rm.y0 || 0;
      if (!best) return { x: (rm.x0 + rm.x1) / 2, z: (rm.z0 + rm.z1) / 2, y, yawDeg: 0, pitchDeg };
      const m = (best.op.a + best.op.b) / 2, s = best.s;
      const x = s === 'W' ? rm.x0 + 0.9 : s === 'E' ? rm.x1 - 0.9 : m, z = s === 'N' ? rm.z0 + 0.9 : s === 'S' ? rm.z1 - 0.9 : m;
      return { x, z, y, yawDeg: FACE_IN[s], pitchDeg };
    }
    // On the finger lane `at` m inside the cell edge `s`, looking along the lane into the cell.
    function fingerPose(i, j, S, s, at = 1) {
      const r = gen.cellRect(i, j), m = (S.lanes.finger.a + S.lanes.finger.b) / 2;
      if (s === 'N') return { x: m, z: r.z0 + at, yawDeg: 180 };
      if (s === 'S') return { x: m, z: r.z1 - at, yawDeg: 0 };
      if (s === 'W') return { x: r.x0 + at, z: m, yawDeg: -90 };
      return { x: r.x1 - at, z: m, yawDeg: 90 };
    }
    const spineSide = (i, j, S) => (S.spine.alongX ? (j > S.spine.row ? 'N' : 'S') : (i > S.spine.row ? 'W' : 'E'));
    const onSpine = (S) => S.role === 'spine' || S.role === 'core';

    add('spawn', { x: spawn.x, z: spawn.z, yawDeg: spawn.yaw / DEG });
    if (site) {
      // Down a spine that runs on into the next cell, from a spot no side opening is next to.
      add('spine', first((i, j) => {
        const S = site(i, j), ax = S.spine && S.spine.alongX;
        if (S.role !== 'spine' || S.stretch || !S.lanes) return null;
        const T = site(ax ? i + 1 : i, ax ? j : j + 1);
        if (T.cluster.id !== S.cluster.id || !onSpine(T)) return null;
        const rm = planOf(i, j).rooms.find((q) => q.spine), r = gen.cellRect(i, j), m = (S.lanes.spine.a + S.lanes.spine.b) / 2;
        if (!rm) return null;
        const ops = ax ? [...rm.open.N, ...rm.open.S] : [...rm.open.W, ...rm.open.E];
        for (let t = 1; t < 8; t += 0.25) {
          const u = (ax ? r.x0 : r.z0) + t;
          if (ops.some((op) => op.a < u + 1.3 && op.b > u - 1.3)) continue;
          return ax ? { x: u, z: m, yawDeg: -90 } : { x: m, z: u, yawDeg: 180 };
        }
        return null;
      }));
      // Across the hall from the mezzanine, looking at the deck, its rail and its stair (with no
      // deck, inside the widest opening).
      add('lobbyFloor', first((i, j) => {
        if (site(i, j).role !== 'core') return null;
        const P = planOf(i, j), rm = P.rooms.find((q) => q.role === 'lobby'), d = (P.decks || [])[0];
        if (!rm) return null;
        if (!d) return inside(rm, 12);
        const s = d.side, mx = (d.x0 + d.x1) / 2, mz = (d.z0 + d.z1) / 2;
        const x = s === 'W' ? rm.x1 - 1.6 : s === 'E' ? rm.x0 + 1.6 : mx, z = s === 'N' ? rm.z1 - 1.6 : s === 'S' ? rm.z0 + 1.6 : mz;
        return { x, z, yawDeg: FACE_WALL[s], pitchDeg: 12 };
      }));
      add('mezzanine', first((i, j) => {
        const d = site(i, j).role === 'core' && (planOf(i, j).decks || [])[0];
        return d ? { x: (d.x0 + d.x1) / 2, z: (d.z0 + d.z1) / 2, y: d.y, yawDeg: FACE_IN[d.side], pitchDeg: -18 } : null;
      }));
      // Down a finger corridor (not an open hall's aisle) from its spine portal.
      add('finger', first((i, j) => {
        const S = site(i, j);
        return S.role === 'wing' && !S.datum && S.grammar !== 'open' && S.lanes ? fingerPose(i, j, S, spineSide(i, j, S)) : null;
      }));
      // On the landing of a split-level stair hall (the group's entry at 0), looking down the treads.
      add('datumStair', first((i, j) => {
        const S = site(i, j);
        return S.role === 'wing' && S.stairSide && S.lanes ? { ...fingerPose(i, j, S, S.stairSide, 0.45), pitchDeg: -22 } : null;
      }));
      add('boundaryDoor', first((i, j) => {
        const S = site(i, j), P = planOf(i, j), r = P.cell;
        const nb = { N: [i, j - 1], S: [i, j + 1], W: [i - 1, j], E: [i + 1, j] };
        for (const s of ['N', 'S', 'W', 'E']) {
          if (site(...nb[s]).cluster.id === S.cluster.id) continue;
          const d = P.doors[s].find((q) => q.st === 'door');
          if (!d) continue;
          const m = (d.a + d.b) / 2;
          const x = s === 'W' ? r.x0 + 1.6 : s === 'E' ? r.x1 - 1.6 : m, z = s === 'N' ? r.z0 + 1.6 : s === 'S' ? r.z1 - 1.6 : m;
          return { x, z, y: d.lvl || 0, yawDeg: (FACE_IN[s] + 180) % 360 };
        }
        return null;
      }));
    }
    // The deepest band's strangeness: the most visible structural anomaly that was built, in a
    // steadily lit ordinary room (a service room's concrete hides the palette swaps), from the
    // outermost rings in (rings 7-8 are depth 7, the 'last' band with its surreal class; the other
    // landmarks stay within 6 rings). Like the other landmarks it reads epoch-0 layouts, laid out
    // here unstored, so the choice never depends on what has been walked.
    const SHOW = ['inverted', 'carpetWalls', 'hangingChairs', 'doorVoid', 'highDoor', 'stairCeiling', 'stepNowhere', 'tinyDoor',
      'doubleDoor', 'shortPillars', 'balconyVoid', 'shaft', 'well', 'soffit', 'ceilingProp', 'doorDrywall'];
    let deep = null;
    for (let d = RINGS + 2; d >= RINGS && !deep; d--) {
      let best = null;
      for (let j = -d; j <= d; j++) for (let i = -d; i <= d; i++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== d) continue;
        // Palette swaps (SHOW[0..1]) vanish where floor, wall and ceiling share a material.
        const flat = site && ['service', 'pool'].includes(site(i, j).zone);
        for (const rm of layoutCell(gen, i, j, 0, toggle, now).rooms) {
          const k = SHOW.indexOf(rm.hardAnom);
          if (k < 0 || (flat && k < 2) || rm.cond === 'dead' || rm.cond === 'dying' || rm.role === 'service' || (best && best.k <= k)) continue;
          if (!(rm.odd || '').split('+').includes(rm.hardAnom) && !(rm.pal && rm.pal.odd === rm.hardAnom)) continue;
          best = { k, rm };
        }
      }
      if (!best) continue;
      const { rm } = best, at = rm.anomAt;
      if (!at) {
        // A room-wide anomaly: from 1 m inside one end, looking down the room's length.
        const longX = rm.x1 - rm.x0 >= rm.z1 - rm.z0, pitchDeg = rm.hardAnom === 'hangingChairs' || rm.hardAnom === 'ceilingProp' ? 14 : 0;
        deep = longX ? { x: rm.x0 + 1, z: (rm.z0 + rm.z1) / 2, y: rm.y0 || 0, yawDeg: -90, pitchDeg }
          : { x: (rm.x0 + rm.x1) / 2, z: rm.z0 + 1, y: rm.y0 || 0, yawDeg: 180, pitchDeg };
        break;
      }
      // Facing the anomaly's wall from up to 3.2 m away.
      const m = (at.a + at.b) / 2, s = at.s, D = s === 'N' || s === 'S' ? rm.z1 - rm.z0 : rm.x1 - rm.x0, dd = Math.min(3.2, D - 0.7);
      const x = s === 'W' ? rm.x0 + dd : s === 'E' ? rm.x1 - dd : m, z = s === 'N' ? rm.z0 + dd : s === 'S' ? rm.z1 - dd : m;
      deep = { x, z, y: rm.y0 || 0, yawDeg: FACE_WALL[s], pitchDeg: 4 };
    }
    add('deepRoom', deep || first((i, j) => {
      if (depthOf(i, j) < 6) return null;
      const rm = planOf(i, j).rooms.filter((q) => q.kind === 'room' && !(q.y0 || 0) && q.role !== 'lobby').sort((p, q) => size(q) - size(p))[0];
      return rm && size(rm) >= 12 ? inside(rm) : null;
    }));
    return out;
  }

  return landmarks;
}
