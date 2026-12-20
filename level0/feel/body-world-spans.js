/* BodyWorld over packed spans. Load after body-world.js and the world modules.
   Like Body, this adapter works in metres. It holds no tile or district IDs
   across queries. The span world has no active window: omitted Y means level 0. */
(function (root) {
  'use strict';
  const node = typeof module === 'object' && module.exports;
  const BodyWorld = node ? require('./body-world.js') : root.BodyWorld;
  const { SNAP, metres, column } = node ? require('../world/01-base.js') : root.WorldBase;
  const S = node ? require('../world/03-spans.js') : root.WorldSpans;
  const { FLOOR, PART } = node ? require('../world/05-kinds.js') : root.WorldKinds;
  const EPS = 1e-8, STEP = 0.35;
  const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
  const kind = id => id === FLOOR.STAIR ? 'stair' : id === FLOOR.CHUTE ? 'chute' : id === FLOOR.WATER ? 'water' : 'carpet';
  const surfaceKind = s => kind(s.finish);

  function spans(world) {
    // Body.step compares its original sample with a second one after pushOut.
    // Internal probes never write into either public result.
    const samples = [{}, {}], point = {}, finish = {}, zone = {}, ray = {};
    let next = 0;
    function supportAt(x, z, feetY = 0) {
      const s = samples[next ^= 1];
      const p = world.support(x, feetY, z, STEP + EPS, point);
      s.solid = !p;
      s.floorY = p ? p.floor : feetY;
      s.ceilY = p ? p.ceiling : feetY;
      s.flGx = p ? p.gradeX : 0;
      s.flGz = p ? p.gradeZ : 0;
      s.slope = Math.sqrt(s.flGx * s.flGx + s.flGz * s.flGz);
      s.storey = Math.round((Number.isFinite(s.floorY) ? s.floorY : feetY) / 3.5) || 0;
      s.finish = p ? S.finish(p.tile, p.index, finish).floor : FLOOR.CARPET;
      return s;
    }

    const box = {}, part = {}, pushed = [0, 0, 0];
    function search(x, z, r, bottom, top, visit) {
      box.x0 = x - r; box.x1 = x + r; box.z0 = z - r; box.z1 = z + r;
      box.y0 = bottom; box.y1 = top;
      return world.partsIn(box, visit);
    }

    // A column is an obstacle only over the closed height beside us. Testing
    // the neighbour at its closest point evaluates its planes on the shared
    // edge, not at its centre. Resolve the deepest contact first: projecting
    // off each little square in order snags a sliding body on flat wall seams.
    let cx, cz, radius, feet, height, riser, depth, moveX, moveZ;
    function contact(x0, z0, x1, z1) {
      const dx = cx - clamp(cx, x0, x1), dz = cz - clamp(cz, z0, z1);
      const d2 = dx * dx + dz * dz;
      if (d2 > 0) {
        if (d2 >= radius * radius) return;
        const d = Math.sqrt(d2), push = radius - d;
        if (push <= depth) return;
        depth = push; moveX = dx * push / d; moveZ = dz * push / d;
      } else {
        const l = cx - x0, r = x1 - cx, t = cz - z0, b = z1 - cz;
        const m = Math.min(l, r, t, b);
        if (radius + m <= depth) return;
        depth = radius + m;
        moveX = m === l ? -depth : m === r ? depth : 0;
        moveZ = moveX ? 0 : m === t ? -depth : depth;
      }
    }
    // At a short tread the toe can already overlap the *next* riser.
    // Measure that face from its adjoining tread, not from the heels.
    // The centre still needs ordinary support within a single step.
    function fromTread(qx, qz, x, z, dx, dz) {
      const edge = world.support(x, feet, z, riser + EPS, point, qx + dx, qz + dz);
      if (!edge || edge.floor <= feet || edge.ceiling + EPS < edge.floor + height) return null;
      return world.support(x, edge.floor, z, riser + EPS, point, qx, qz);
    }
    function obstacle(qx, qz, x, z) {
      let p = world.support(x, feet, z, riser + EPS, point, qx, qz);
      if (!p && riser > 0 && x !== cx) p = fromTread(qx, qz, x, z, Math.sign(cx - x), 0);
      if (!p && riser > 0 && z !== cz) p = fromTread(qx, qz, x, z, 0, Math.sign(cz - z));
      if (p && p.ceiling + EPS >= Math.max(feet, p.floor) + height) return;
      contact(metres(qx), metres(qz), metres(qx + 1), metres(qz + 1));
    }
    function fitting(tile, index) {
      const p = S.part(tile, index, part);
      if (p.kind !== PART.LADDER) contact(p.x0, p.z0, p.x1, p.z1);
    }
    function pushOut(x, z, r, feetY = 0, h = 0, step = STEP, profile = 'body') {
      cx = x; cz = z; radius = r; feet = feetY; height = h; riser = step;
      if (r === 0) {
        const p = world.support(x, feet, z, step + EPS, point);
        depth = !p || p.ceiling - p.floor + EPS < h ? 1 : 0;
      } else {
        const probe = profile === 'wall';
        for (let pass = 0; pass <= 4; pass++) {
          depth = EPS;
          world.circle(cx, cz, r, obstacle);
          if (!probe) search(cx, cz, r, feet + EPS, feet + h - EPS, fitting);
          if (depth <= EPS || probe || pass === 4) break;
          cx += moveX; cz += moveZ;
        }
      }
      pushed[0] = cx; pushed[1] = cz; pushed[2] = +(depth > EPS);
      return pushed;
    }

    function supported(x, z, y, h, maxStep, step, shoeR) {
      if (shoeR && pushOut(x, z, shoeR, y, h, step, 'wall')[2]) return false;
      const p = world.support(x, y + 0.3, z, STEP + EPS, point);
      return p && Math.abs(p.floor - y) <= maxStep + EPS && p.ceiling - p.floor + EPS >= h;
    }
    const crossing = (a, d) => d > 0 ? (Math.floor(a / SNAP) + 1 - a / SNAP) * SNAP / d :
      d < 0 ? (Math.ceil(a / SNAP) - 1 - a / SNAP) * SNAP / d : Infinity;
    // Split the shoe sweep at grid crossings too: even a very short stride can
    // clip a pit corner between evenly spaced samples.
    function floorSpan(x0, z0, x, z, y, h, maxStep, step, shoeR = 0) {
      const dx = x - x0, dz = z - z0, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05));
      let tx = crossing(x0, dx), tz = crossing(z0, dz), prev = 0;
      for (let i = 1; i <= n;) {
        const t = Math.min(tx, tz, i / n), mid = (prev + t) / 2;
        if (!supported(x0 + dx * mid, z0 + dz * mid, y, h, maxStep, step, shoeR) ||
          !supported(t === 1 ? x : x0 + dx * t, t === 1 ? z : z0 + dz * t, y, h, maxStep, step, shoeR)) return prev;
        if (t === tx) tx += SNAP / Math.abs(dx);
        if (t === tz) tz += SNAP / Math.abs(dz);
        if (t === i / n) i++;
        prev = t;
      }
      return 1;
    }

    // A sloping ceiling can be lowest at the far side of the footprint,
    // between the grid points. Minimise the plane over the clipped disc:
    // first try its downhill radius, then a limiting X or Z edge.
    function minimum(qx, qz, x, z, value, gx, gz) {
      if ((!gx && !gz) || !radius) return value;
      const x0 = metres(qx) - cx, z0 = metres(qz) - cz;
      const x1 = x0 + SNAP, z1 = z0 + SNAP, rr = radius * radius;
      const k = -radius / Math.sqrt(gx * gx + gz * gz);
      const dz0 = clamp(0, z0, z1), span = Math.sqrt(Math.max(0, rr - dz0 * dz0));
      let dx = clamp(clamp(gx * k, -span, span), x0, x1);
      const zReach = Math.sqrt(Math.max(0, rr - dx * dx));
      const dz = clamp(gz < 0 ? zReach : -zReach, z0, z1);
      const xReach = Math.sqrt(Math.max(0, rr - dz * dz));
      dx = clamp(gx < 0 ? xReach : -xReach, x0, x1);
      return value + gx * (cx + dx - x) + gz * (cz + dz - z);
    }
    let chuteHeight, lowest;
    function overhead(qx, qz, x, z) {
      const p = world.support(x, feet, z, STEP + EPS, point, qx, qz);
      if (!p) return;
      const a = p.tile.planes, i = p.tile.ceiling[p.index] * 6, den = a[i + 5] * SNAP * 1000;
      const gx = a[i + 3] / den, gz = a[i + 4] / den;
      if (!height) {
        lowest = Math.min(lowest, minimum(qx, qz, x, z, p.ceiling, gx, gz));
        return;
      }
      const gap = minimum(qx, qz, x, z, p.ceiling - p.floor, gx - p.gradeX, gz - p.gradeZ);
      if (gap + EPS < height && !(gap + EPS >= chuteHeight && S.finish(p.tile, p.index, finish).floor === FLOOR.CHUTE)) return false;
    }
    function footprint(x, z, r) {
      cx = x; cz = z; radius = r;
      return r ? world.circle(x, z, r, overhead) : overhead(column(x), column(z), x, z) !== false;
    }
    function headroomOK(x, z, r, feetY, h, chuteH) {
      feet = feetY; height = h; chuteHeight = chuteH;
      return footprint(x, z, r);
    }
    function ceilingOver(x, z, r, feetY) {
      feet = feetY; height = 0; lowest = Infinity;
      footprint(x, z, r);
      return lowest;
    }

    const ladder = {};
    let best;
    function rung(tile, index) {
      const p = S.part(tile, index, part);
      if (p.kind !== PART.LADDER) return;
      let x = (p.x0 + p.x1) / 2, z = (p.z0 + p.z1) / 2;
      // A rung has no stored normal. The wall is the side that is closed
      // at the bottom, even if the opening above is a through passage.
      let nx = 0, nz = 0;
      if (!world.support(x, p.y0, p.z1 + EPS, STEP, point)) nz = 1;
      else if (!world.support(x, p.y0, p.z0 - EPS, STEP, point)) nz = -1;
      else if (!world.support(p.x1 + EPS, p.y0, z, STEP, point)) nx = 1;
      else if (!world.support(p.x0 - EPS, p.y0, z, STEP, point)) nx = -1;
      else return;
      // Tile cuts split a 50 cm rung into two parts. Aim at the centre
      // of the whole ladder, not a different half on each side of a seam.
      if (nz && p.x1 - p.x0 < 0.5) x = p.x0 === metres(tile.x0) ? p.x1 - 0.25 : p.x0 + 0.25;
      if (nx && p.z1 - p.z0 < 0.5) z = p.z0 === metres(tile.z0) ? p.z1 - 0.25 : p.z0 + 0.25;
      const face = (nx > 0 ? p.x1 - cx : nx < 0 ? cx - p.x0 : nz > 0 ? p.z1 - cz : cz - p.z0);
      const along = (cz - z) * nx - (cx - x) * nz;
      if (face < -0.15 || face > 0.85 || Math.abs(along) > 0.65) return;
      const distance = face * face + along * along;
      if (distance >= best) return;
      best = distance;
      ladder.nx = nx; ladder.nz = nz; ladder.face = face; ladder.along = along;
      ladder.bottom = p.y0; ladder.top = p.y1;
    }
    function ladderHere(x, z, feetY) {
      cx = x; cz = z; best = Infinity;
      search(x, z, 0.86, feetY - 0.5 - EPS, feetY + 0.5 + EPS, rung);
      return best < Infinity ? ladder : null;
    }

    function sightline(ax, ay, az, bx, by, bz) {
      if (ay === undefined && by === undefined) ay = by = 1.6;
      const dx = bx - ax, dy = by - ay, dz = bz - az, length = Math.hypot(dx, dy, dz);
      return !length || world.ray(ax, ay, az, dx, dy, dz, length, ray).kind === 'none';
    }
    function lampFieldAt(x, z, eyeY = 1.6) {
      // A retained record. Zone volume is m³, while audio wants a fraction:
      // use a normal-height room in the old 6 m listening disc as reference.
      // No lamp bake, bleed, depth or biome presets yet. A circuit is NOT a
      // fixture hash, and a stair finish is NOT a biome or audio variant.
      const p = world.support(x, eyeY, z, 0, point);
      const volume = p ? S.zone(p.tile, p.zone, zone).volume : 0;
      const floor = p ? S.finish(p.tile, p.index, finish).floor : FLOOR.CARPET;
      return {
        nearLitDist: 12, litWeight: 1, deadWeight: 0, mood: 1, depth: 0,
        ceilH: p ? p.ceiling - p.floor : 2.6, openVolume: clamp(volume / (Math.PI * 36 * 2.6), 0, 1),
        crossOpen: 0, crossMuffled: 0, finish: floor, finishMix: 0, area: 'common', stepHz: 220,
        vari: floor === FLOOR.STAIR ? 7 : floor === FLOOR.CHUTE ? 8 : floor === FLOOR.WATER ? 12 : 0,
        tint: 0, fixtureHash: 0,
      };
    }
    return { supportAt, surfaceKind, pushOut, floorSpan, headroomOK, ceilingOver, ladderHere, sightline, lampFieldAt };
  }

  BodyWorld.spans = spans;
  if (node) module.exports = BodyWorld;
})(typeof globalThis !== 'undefined' ? globalThis : this);
