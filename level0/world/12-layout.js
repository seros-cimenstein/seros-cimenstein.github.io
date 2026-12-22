/* The common floor is not a subdivision into rooms. Reserve the turns and
   their long views first. Loose masses, posts and partitions fill the rest. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./15-enclosure.js') : root.WorldEnclosure,
    node ? require('./40-joins.js') : root.WorldJoins,
    node ? require('./01-base.js') : root.WorldBase);
  root.WorldLayout = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, Enclosure, Joins, { TILE }) {
  const { rect, width, depth, area, grow, overlap, frame, opposite } = D;

  function foundation(p, section) {
    // Continue the ceiling programme across the wing roots. Stopping it
    // at the old row line leaves a straight seam even after the walls jog.
    const plate = p.pads.slice();
    for (const t of p.cell.tabs) if (!t.inset) {
      const r = grow(t, -p.setback);
      r.z1 = t.z1 + p.setback;
      plate.push(r);
    }
    for (const pad of plate) p.floor(pad);
    section.plate(p, plate);
    section.soffits(p);
    for (const t of p.cell.tabs) if (t.inset) {
      const r = grow(t, p.setback);
      p.close(r); p.mask.push([r, 0]);
    }
    for (const g of p.info.gates) {
      const { box } = frame(g.x, g.z, opposite(g.side));
      const half = g.width / 2;
      // Carry the gate datum a metre past the jambs. Otherwise even a
      // shallow wing offset leaves a narrow carpet trench at the seam.
      const r = box(-half, 0, half, p.setback + 4);
      p.close(r); p.floor(r, p.common, 0);
    }
  }

  // Carve the same footprint the mesh sees. Edge tests use doubled q so
  // even a centre exactly on the diagonal is solid, in every orientation.
  function prism(p, kind, corners) {
    const pts = corners.map(({ x, z }) => [x, z]);
    const cross = (a, b, x, z) => (b[0] - a[0]) * (z - 2*a[1]) - (b[1] - a[1]) * (x - 2*a[0]);
    if (cross(pts[0], pts[1], 2*pts[2][0], 2*pts[2][1]) < 0) pts.reverse();
    const xs = corners.map(a => a.x), zs = corners.map(a => a.z);
    const x0 = Math.min(...xs), z0 = Math.min(...zs), x1 = Math.max(...xs), z1 = Math.max(...zs);
    // Keep an air sample on this tile for the cut-face finish and grid.
    const fits = (a, b) => Math.floor((a - 2) / TILE) === Math.floor((b + 1) / TILE);
    if (kind === 'cut' && (!fits(x0, x1) || !fits(z0, z1))) return;
    const y0 = p.info.datum, y1 = y0 + 2600;
    p.info.prisms.push({ kind, pts, y0, y1 });
    for (let z = z0; z < z1; z++) {
      let start, end;
      for (let x = x0; x < x1; x++) {
        if (pts.every((a, i) => cross(a, pts[(i + 1) % pts.length], 2*x + 1, 2*z + 1) >= 0)) {
          start ??= x;
          end = x + 1;
        }
      }
      if (start !== undefined) p.wall(rect(start, z, end, z + 1));
    }
  }

  function slant(p) {
    const draw = p.stream('district.slant');
    if (draw(0, 7)) return;
    const length = draw(11, 24) * 2, shift = draw(2, Math.floor(length / 8)) * 2;
    const alongX = draw(0, 1), r = p.place(draw, alongX ? length : shift + 2, alongX ? shift + 2 : length, 8, 80);
    if (!r) return;
    const apron = grow(r, 4);
    p.taken.push(apron); p.close(apron); p.air(apron);
    const { at } = frame(r.x0, r.z0, alongX ? '+z' : '+x');
    const a = draw(0, 1) ? shift : 0, b = shift - a;
    prism(p, 'slant', [at(0, a), at(length, b), at(length, b + 2), at(0, a + 2)]);
  }

  // Reserve the characteristic space before placing ordinary mass. Grow
  // from a minimum usable bay in both directions; the first obstruction
  // (often an earlier long view) sets the extent, not the tile grid.
  function form(p) {
    const kind = p.info.typology, spine = kind === 'spine', comb = kind === 'comb';
    if (!spine && !comb && kind !== 'pillarGrid') return true;
    const draw = p.stream('layout.' + kind), horizontal = draw(0, 1);
    const length = spine ? 162 : 120, wide = spine ? 64 : comb ? 88 : 120;
    let r, alongX;
    for (alongX of [horizontal, !horizontal]) {
      r = p.place(draw, alongX ? length : wide, alongX ? wide : length, 6, 220);
      if (r) break;
    }
    // A tight plate may have just one clear span between two shafts. Try
    // the edges of the actual reservations rather than another random roll.
    // A column field may straddle a preview if no post breaks its sight.
    if (!r && kind === 'pillarGrid') {
      const views = new Set(p.region.vistas.map(v => v.clear));
      const solid = p.taken.filter(a => !views.has(a));
      const edges = [...solid, ...p.cell.tabs.filter(a => a.inset).map(a => grow(a, p.setback))];
      const xs = [...p.pads.map(a => a.x0), ...edges.map(a => a.x1)];
      const zs = [...p.pads.map(a => a.z0), ...edges.map(a => a.z1)];
      outer: for (const x of xs) for (const z of zs) {
        const a = D.even(x + 7), b = D.even(z + 7), test = rect(a, b, a + length, b + wide);
        const pad = grow(test, 6);
        if (!p.inside(pad) || solid.some(e => overlap(pad, e))) continue;
        r = test;
        break outer;
      }
    }
    if (!r) return false;
    const u = alongX ? 'x' : 'z', v = alongX ? 'z' : 'x';
    function extend(axis, limit) {
      const first = draw(0, 1);
      for (const end of [first, 1 - first]) {
        const key = axis + end, step = end ? 4 : -4;
        while (r[axis + '1'] - r[axis + '0'] < limit) {
          const next = { ...r, [key]: r[key] + step };
          if (!p.fits(next)) break;
          r = next;
        }
      }
    }
    extend(u, spine ? draw(56, 120) * 4 : draw(33, comb ? 77 : 60) * 4);
    extend(v, spine ? draw(24, 43) * 4 : draw(31, comb ? 55 : 60) * 4);
    const a = draw(0, 1), b = draw(0, 1), origin = { [u]: r[u + a], [v]: r[v + b] };
    const { box } = frame(origin.x, origin.z, (b ? '-' : '+') + v, a ? -1 : 1);
    const n = r[u + '1'] - r[u + '0'], d = r[v + '1'] - r[v + '0'];
    const f = p.info.form = { rect: r, axis: u, origin };
    p.taken.push(r); p.close(r);
    if (spine) {
      // A plain side approach has no axial view until its very last
      // step. Carve the long lane and its rooms out of one solid mass.
      const spanQ = 2 * draw(5, 10), entry = 2 * draw(3, 5);
      const w = p.look.id ? Math.min(d - 40, D.even((spanQ + 2 * p.look.dials.corridorQ) / 3)) : spanQ;
      const cut = p.stream('spine.corners');
      const edge = draw(10, (d - w) / 2 - 10) * 2;
      p.mask.push([r, 0]);
      f.run = box(2, edge, n, edge + w);
      f.approach = box(2, 0, entry + 2, edge);
      const lane = p.zone(f.run);
      p.floor(f.approach, lane); p.floor(f.run, lane);
      f.rooms = [];
      for (const side of [0, 1]) {
        const cap = (side ? d - edge - w : edge) - 4;
        for (let start = side ? 2 : entry + 4; start + 16 <= n - 2;) {
          const span = draw(8, Math.min(41, (n - 2 - start) / 2)) * 2;
          const deep = draw(5, cap / 2) * 2, right = start + span;
          const room = side ? box(start, edge + w + 2, right, edge + w + 2 + deep) :
            box(start, edge - deep - 2, right, edge - 2);
          const door = Joins.chance(p, draw, 'door') ? 1 : 0;
          const size = door ? 6 : draw(4, Math.min(13, span / 2 - 2)) * 2;
          const x = start + draw(1, (span - size) / 2 - 1) * 2;
          const lip = side ? edge + w : edge - 2, mouth = box(x, lip, x + size, lip + 2);
          const id = p.zone(room);
          p.floor(room, id); p.floor(mouth, id);
          Joins.record(p, door ? 'door' : 'broad', mouth, v, p.info.datum, 2600, lane, id, { door });
          f.rooms.push({ room, mouth });
          if (deep >= 14 && !cut(0, 5)) {
            const endX = v === 'x' ? +(room.x0 >= mouth.x1) : cut(0, 1);
            const endZ = v === 'z' ? +(room.z0 >= mouth.z1) : cut(0, 1);
            const { at } = frame(room['x' + endX], room['z' + endZ], endZ ? '-z' : '+z', endX ? -1 : 1);
            prism(p, 'cut', [at(0, 0), at(cut(4, 10), 0), at(0, cut(4, 10))]);
          }
          start = right + 2;
        }
      }
    } else {
      // The comb's last teeth break into lines of separate square posts.
      // The cousin of the great chamber has heavier cruciform supports,
      // an uninterrupted high ceiling and two independent column pitches.
      const { datum, section } = p.info;
      const h = comb ? draw(21, 28) * 100 : draw(37, 61) * 100;
      const zone = p.zone(r, undefined, undefined, h);
      p.air(r, datum, datum + h, zone);
      section.spaces.push({ rect: r, floor: 'flat', ceiling: 'flat', height: h });
      const pitch = f.pitch = 2 * draw(8, comb ? 14 : 19);
      const spacing = f.spacing = 2 * draw(9, 18);
      const stem = f.stem = comb ? 2 : draw(2, 3) * 2;
      const maxArm = Math.floor((Math.min(pitch, spacing) - stem - 6) / 4);
      const arm = f.arm = comb ? 0 : draw(1, Math.min(3, maxArm)) * 2;
      const first = f.first = draw(4, 7) * 2;
      const start = f.start = draw(3, 6) * 2;
      f.fins = []; f.posts = [];
      for (let x = start; x + stem + arm + 4 <= n; x += pitch) {
        let z = first;
        if (comb) {
          const tip = D.even(d * draw(27, 66) / 100);
          const fin = box(x, 2, x + stem, tip);
          p.wall(fin); f.fins.push(fin);
          z = tip + draw(4, 8) * 2;
        }
        for (; z + stem + arm + 4 <= d; z += spacing) {
          const post = box(x, z, x + stem, z + stem);
          if (!comb && p.region.vistas.some(v => overlap(v.clear, grow(post, arm)))) continue;
          f.posts.push(post);
          p.wall(box(x, z - arm, x + stem, z + stem + arm));
          if (arm) p.wall(box(x - arm, z, x + stem + arm, z + stem));
        }
      }
    }
    return true;
  }

  // A run of small side recesses cut back into one thick piece of wall.
  // Individual widths and depths vary even inside the same run.
  function recesses(p, draw, r, alongX, face) {
    const length = alongX ? width(r) : depth(r), thick = alongX ? depth(r) : width(r);
    const rhythm = draw(0, 2), side = draw(0, 1);
    for (let u = draw(1, 4) * 2; u + 8 <= length;) {
      const flip = face ?? (rhythm ? draw(0, 1) : side);
      const { box } = frame(!alongX && flip ? r.x1 : r.x0, alongX && flip ? r.z1 : r.z0,
        (flip ? '-' : '+') + (alongX ? 'z' : 'x'));
      const w = draw(Math.min(6, (length - u - 2) / 2), Math.min(15, (length - u - 2) / 2)) * 2;
      const cap = Math.min(15, thick / 2 - 1, Math.floor(224 / w) + 1);
      const d = draw(Math.min(9, cap), cap) * 2;
      const neck = d >= 8 && w >= 8 ? 2 : 0;
      const room = box(u, neck, u + w, d);
      const id = p.zone(room);
      p.floor(room, id);
      if (neck) {
        const a = u + draw(1, w / 2 - 3) * 2;
        p.floor(box(a, 0, a + 4, neck), id);
        // Take an offset wing's carpet step outside the opening too.
        // A level apron leaves a real wall end on both sides of the cut.
        const pad = box(a, -4, a + 4, 0);
        if (p.inside(pad) && p.free(pad) && p.info.section.spaces.some(s =>
          (s.floor === 'raisedWing' || s.floor === 'sunk') && D.contains(s.rect, pad))) {
          p.close(pad); p.floor(pad);
        }
        // On the step out of a deep pocket, keep the ordinary ceiling
        // across a whole bay. The wall end gives the depth away first;
        // a few metres later the ceiling lifts above the raised carpet.
        const bay = box(u, -Math.min(w, 12), u + w, 0);
        if (w <= d - neck && p.info.typology === 'openField' && p.inside(bay) && p.free(bay) &&
          p.info.section.spaces.some(s => s.floor === 'raisedWing' && s.height > 5000 && D.contains(s.rect, bay))) {
          p.ops.push(b => b.solid(bay, p.info.datum + 2600, Infinity));
        }
      }
      u += w + (draw(0, 3) ? draw(1, 4) : draw(6, 14)) * 2;
    }
  }
  // Let the district edge disappear into a room, rather than outlining the
  // whole cell with one continuous wall of constant thickness. Pick a side,
  // then grow shoulders into the unused intervals between actual gate mouths.
  function cheeks(p) {
    const draw = p.stream('gate.bearing');
    for (const g of p.info.gates) for (const sign of [1, -1]) {
      if (g.throat || draw(1, 100) > Math.min(90, 70 * p.load)) continue;
      const { box } = frame(g.x, g.z, opposite(g.side), sign);
      const a = g.width / 2, start = p.setback;
      let deep = draw(7, 21) * 2, wide = draw(4, 15) * 2;
      // Start at an end of the opening, not a random distance back
      // from the seam. The paired pier on the other side can be quite
      // different in length but the two make one continuous mass.
      while (wide >= 6 && deep >= 8) {
        const r = box(a, start, a + wide, start + deep);
        const around = box(a, start, a + wide + 6, start + deep + 6);
        if (p.inside(around) && p.free(around)) {
          p.taken.push(r); p.wall(r); break;
        }
        if (wide > deep || deep < 16) wide -= 4;
        else deep -= 4;
      }
    }
  }
  // In the emptier wings concentrate support and little rooms together
  // at a few deep abutments. The bays cut into either face leave a solid
  // web between them, rather than scattering cubicles across the carpet.
  function banks(p, open) {
    const draw = p.stream('district.abutments');
    const target = area(p.cell.core) * (0.12 + p.info.crowding * 0.001);
    const centre = D.middle(open);
    for (let i = 0, used = 0; i < 100 && used < target; i++) {
      const alongX = draw(0, 1);
      const length = 2 * draw(i < 30 ? 34 : 18, i < 60 ? 66 : 39);
      const thick = 2 * draw(i < 30 ? 25 : 16, i < 60 ? 39 : 24);
      let r, best = -1;
      // Prefer distant sites but don't force all the surviving mass into
      // an exact ring around the floor. A guest gallery can take a corner.
      for (let j = 0; j < 6; j++) {
        const a = p.place(draw, alongX ? length : thick, alongX ? thick : length, 5, 10);
        if (!a) continue;
        const c = D.middle(a);
        const score = Math.max(Math.abs(c.x - centre.x), Math.abs(c.z - centre.z));
        if (score > best) { best = score; r = a; }
      }
      if (!r) continue;
      const { box } = frame(r.x0, r.z0, alongX ? '+z' : '+x');
      const d = Math.min(26, D.even(thick / 2));
      p.close(r); p.mask.push([r, 0]); p.taken.push(r);
      if (draw(0, 4)) recesses(p, draw, box(0, 0, length, d), alongX, 0);
      recesses(p, draw, box(0, thick - d, length, thick), alongX, 1);
      used += area(r);
    }
  }
  function shoulders(p, units) {
    const draw = p.stream('district.shoulder');
    for (let i = 0; i < Math.round(76 * units); i++) {
      const side = draw(0, 3), pad = p.pads[side > 1 ? side - 2 : draw(0, 1)];
      const alongX = side > 1;
      const length = draw(13, 55) * 2, thickness = draw(11, 24) * 2;
      const range = (alongX ? width(pad) : depth(pad)) - length;
      if (range < 16) continue;
      const u = draw(4, range / 2 - 4) * 2;
      const { box } = frame(side === 1 ? pad.x1 : pad.x0, side === 3 ? pad.z1 : pad.z0,
        ['+x', '-x', '+z', '-z'][side]);
      const r = box(u, 0, u + length, thickness);
      const test = box(u - 6, 0, u + length + 6, thickness + 6);
      if (!p.inside(test) || !p.free(test)) continue;
      p.close(r); p.mask.push([r, 0]); p.taken.push(r);
      for (let a = u + draw(1, 7) * 2; a + 12 < u + length;) {
        const end = Math.min(u + length - 2, a + draw(6, 12) * 2);
        const deep = draw(9, Math.min(12, thickness / 2)) * 2;
        const neck = draw(0, 4) === 0 ? 0 : draw(1, 2) * 2;
        const niche = box(a, thickness - deep, end, thickness - neck);
        const id = p.zone(niche);
        p.floor(niche, id);
        if (neck) {
          const mouth = a + draw(1, (end - a) / 2 - 3) * 2;
          p.floor(box(mouth, thickness - neck, mouth + 4, thickness), id);
        }
        a = end + draw(1, 5) * 2;
      }
    }
  }
  // Large, almost empty floors still need weight at their edges. Along
  // the spare stretches of the perimeter, a short deep return can tuck a
  // room into the back of a gate pier without breaking up the field.
  function returns(p) {
    const draw = p.stream('district.returns');
    for (const pad of p.pads.slice(0, 2)) for (const side of ['+x', '-x', pad === p.pads[0] ? '+z' : '-z']) {
      const { box } = frame(side === '-x' ? pad.x1 : pad.x0, side === '-z' ? pad.z1 : pad.z0, side);
      const end = side[1] === 'x' ? depth(pad) : width(pad);
      for (let u = draw(2, 9) * 2; u + 20 <= end;) {
        const w = draw(8, 16) * 2, d = draw(10, 19) * 2;
        const test = box(u - 4, 0, u + w + 4, d + 5);
        if (!p.inside(test) || !p.free(test)) { u += 4; continue; }
        const pier = box(u, 0, u + w, d);
        p.taken.push(pier); p.close(pier); p.mask.push([pier, 0]);
        if (draw(0, 4)) {
          const neck = 2 * draw(1, 3), deep = 2 * draw(8, Math.min(12, d / 2 - 1));
          const room = box(u + 2, d - deep, u + w - 2, d - neck);
          const id = p.zone(room), mouth = u + 2 * draw(2, w / 2 - 4);
          p.floor(room, id); p.floor(box(mouth, d - neck, mouth + 4, d), id);
          const approach = box(u, d, u + w, d + 4);
          p.close(approach); p.floor(approach);
        }
        u += w + draw(3, 13) * 2;
      }
    }
  }
  // A projecting tongue belongs to the lower district but reaches into
  // the upper one. Give the wider tongues their own mass and changes of
  // height. They otherwise read as a row of identical empty bays.
  function bays(p) {
    const draw = p.stream('district.bays');
    for (const t of p.cell.tabs) {
      if (t.inset) continue;
      const pad = grow(t, -p.setback - 6);
      if (width(pad) < 30 || depth(pad) < 12) continue;
      for (let u = pad.x0 + draw(2, 7) * 2; u < pad.x1 - 12;) {
        const end = Math.min(pad.x1, u + draw(8, 21) * 2);
        const wide = draw(0, 1);
        const offset = draw(0, Math.floor((depth(pad) - 12) / 2)) * 2;
        const r = rect(u, pad.z0 + offset, wide ? end : u + draw(1, 5) * 2, pad.z1);
        if (p.free(grow(r, 3))) {
          if (wide && depth(r) > 14) {
            p.close(r); p.mask.push([r, 0]);
            recesses(p, draw, r, width(r) >= depth(r));
          } else p.wall(r);
          p.taken.push(r);
        }
        const bay = rect(r.x1, r.z0, Math.min(pad.x1, r.x1 + draw(5, 16) * 2), r.z1);
        // Half a metre clear, or a sliver of the old ceiling hangs
        // between this roof and the next one.
        if (!p.info.section.calm && width(bay) >= 8 && p.free(rect(r.x1, r.z0 - 2, bay.x1 + 2, r.z1 + 2)) && !draw(0, 2)) {
          const roof = draw(0, 1) ? draw(32, 45) * 100 : draw(19, 23) * 100;
          p.close(bay); p.air(bay, p.info.datum, p.info.datum + roof, p.zone(bay));
        }
        u = bay.x1 + draw(2, 5) * 2;
      }
    }
  }
  function cores(p, units) {
    const draw = p.stream('district.mass'), density = p.info.crowding;
    const n = Math.round(units * (11 + density / 7));
    for (let i = 0; i < n; i++) {
      const length = draw(15, 59) * 2, thick = draw(8, 24) * 2, alongX = draw(0, 1);
      const r = p.place(draw, alongX ? length : thick, alongX ? thick : length, density > 60 ? 5 : 7);
      if (!r) continue;
      p.close(r); p.mask.push([r, 0]);
      if (draw(0, 4) < (p.info.typology === 'lanes' ? 5 : 4)) recesses(p, draw, r, alongX);
      // Turn off the narrow end of the bearing mass. Keep the long
      // edges open: they may already contain the mouths of alcoves.
      if (draw(0, 2)) {
        const flip = draw(0, 1);
        const { box } = frame(alongX && flip ? r.x1 : r.x0, !alongX && flip ? r.z1 : r.z0,
          (flip ? '-' : '+') + (alongX ? 'x' : 'z'));
        const x = draw(-12, thick / 2 - 3) * 2;
        const arm = box(x, -draw(3, 15) * 2, draw(Math.max(x / 2 + 3, 3), thick / 2 + 9) * 2, 0);
        if (p.fits(arm, 6)) { p.taken.push(arm); p.wall(arm); }
      }
      p.taken.push(r);
    }
  }

  // Rates per hundred opportunities, columns in D.kinds order. Thickets
  // roll per column field. A fin draws a single grammar or stays plain;
  // a late entry in the list isn't starved by earlier, more common ones.
  const odds = {
    blinder: [15, 11,  9, 22,  4,  7],
    nested:  [ 6, 14, 10, 17,  4,  9],
    zigzag:  [ 8, 14, 11,  8, 23,  4],
    twin:    [ 9, 23,  9, 10, 24,  4],
    sliver:  [14, 23,  9, 16, 10,  6],
    stub:    [12,  5, 23,  7, 11, 17],
    thicket: [24, 15, 17,  9, 38, 54]
  };
  function supports(p, roll, units) {
    const draw = p.stream('district.support');
    const n = Math.round(units * draw(1, 3));
    for (let i = 0; i < n; i++) {
      const plus = p.look.id ? p.look.dials.pillar === 'plus' : draw(0, 2) === 0, broken = roll('thicket');
      const pitch = 2 * (plus ? draw(13, 22) : draw(broken ? 5 : 9, 17));
      const x0 = p.cell.bounds.x0 + draw(12, 72) * 2, z0 = p.cell.bounds.z0 + draw(12, 72) * 2;
      const x1 = x0 + draw(4, 10) * pitch, z1 = z0 + draw(2, 7) * pitch;
      const stem = plus ? draw(2, 4) * 2 : draw(1, 2) * 2;
      const arm = plus ? draw(1, 3) * 2 : 0;
      const posts = [];
      for (let z = z0; z < z1; z += pitch) for (let x = x0; x < x1; x += pitch) {
        if (broken && draw(0, 3) === 0) continue;
        const a = x + (broken && draw(0, 5) === 0 ? 4 : 0);
        const box = rect(a, z, a + stem, z + stem), r = grow(box, arm);
        if (!p.fits(r, 6)) continue;
        p.taken.push(r); posts.push(r);
        p.wall(rect(box.x0, r.z0, box.x1, r.z1));
        if (plus) p.wall(rect(r.x0, box.z0, r.x1, box.z1));
      }
      if (broken && posts.length >= 3) p.info.grammars.push({ kind: 'thicket', pitch, posts });
    }
  }

  function partitions(p, roll, units) {
    const draw = p.stream('district.fins'), lanes = p.info.typology === 'lanes';
    const n = Math.round(units * ((lanes ? 28 : 14) + p.info.crowding / 3));
    const grain = draw(0, 1);
    for (let i = 0; i < n; i++) {
      const alongX = lanes && draw(0, 4) ? grain : draw(0, 1);
      const kind = roll(), gap = draw(3, 7) * 2;
      const minimum = kind === 'nested' ? gap + 9 : kind === 'zigzag' || kind === 'blinder' ? 15 : 7;
      const length = draw(Math.max(minimum, lanes ? 18 : 7), i < n / 3 ? 57 : 30) * 2;
      const thick = kind === 'nested' ? 4 * gap + 6 : kind === 'twin' ? gap * 2 + 6 :
        kind === 'zigzag' ? draw(12, 23) * 2 : kind === 'blinder' || kind === 'sliver' ? gap + 4 :
          kind === 'stub' ? 2 : draw(0, 2) ? 2 : draw(4, 13) * 2;
      // The jump apron consumes four quarters beyond the stub. Leave
      // two more for a solid soffit between it and an adjoining gallery.
      const r = p.place(draw, alongX ? length : thick, alongX ? thick : length, kind === 'stub' ? 6 : 5, 12);
      if (!r) continue;
      p.taken.push(r);
      const { box } = frame(r.x0, r.z0, alongX ? '+z' : '+x');
      const fin = (a, b, c, d) => p.wall(box(a, b, c, d));
      const item = { kind, rect: r };
      if (kind) p.info.grammars.push(item);
      if (kind === 'twin') {
        for (let k = 0; k < 3; k++) {
          const v = k * (gap + 2);
          fin(k === 1 ? 0 : draw(0, 3) * 2, v, length - (k ? 0 : 4), v + 2);
          if (k < 2) {
            const lane = box(0, v + 2, length, v + 2 + gap);
            p.close(lane); p.air(lane, undefined, undefined, p.zone(lane));
          }
        }
      } else if (kind === 'nested') {
        for (const inset of [0, gap + 2]) {
          fin(inset, inset, length - inset, inset + 2);
          fin(inset, thick - inset - 2, length - inset, thick - inset);
          const side = inset ? length - inset - 2 : 0;
          fin(side, inset, side + 2, thick - inset);
        }
      } else if (kind === 'zigzag') {
        const count = Math.min(6, Math.floor(length / 9));
        for (let j = 0; j < count; j++) {
          const u = 2 * Math.floor((length - 2) * j / (2 * (count - 1)));
          fin(u, j % 2 ? 0 : gap, u + 2, j % 2 ? thick - gap : thick);
        }
      } else if (kind === 'blinder') {
        const start = draw(4, (length - 16) / 2) * 2;
        fin(0, 0, start, 2); fin(start + 8, 0, length, 2);
        fin(start - 6, thick - 2, start + 14, thick);
      } else if (kind === 'sliver') {
        fin(0, 0, length, 2); fin(0, 0, 2, thick); fin(0, thick - 2, length, thick);
        const room = box(2, 2, length, thick - 2);
        p.close(room); p.air(room, undefined, undefined, p.zone(room));
        if (draw(0, 1)) fin(length - 2, 6, length, thick - 2);
      } else if (kind === 'stub') {
        // Level the take-off and landing. The wall rises by the intended
        // amount even if the district floor slopes across its length.
        const apron = grow(r, 4);
        item.height = draw(36, 57) * 10;
        p.taken.push(apron);
        p.close(apron); p.air(apron);
        p.mask.push([r, 0]);
        p.ops.push(b => b.solid(r, -Infinity, p.info.datum + item.height));
      } else {
        fin(0, 0, length, 2);
        if (thick > 2) {
          const x = draw(0, 1) ? length - 2 : 0;
          fin(x, 2, x + 2, thick);
        }
      }
    }
  }
  // In the troughs of the crowding field leave a broad sweep of carpet.
  // It can overlap the approach to an existing turn or the lower floor of
  // a gallery. Keep the changes of height and let the few posts run across
  // it, but concentrate later walls away from its centre.
  function field(p) {
    if (p.info.crowding >= 50) return;
    const draw = p.stream('district.field'), b = p.cell.core;
    const span = 136 - p.info.crowding;
    const w = 2 * draw(span - 6, span + 42), d = 2 * draw(span - 6, span + 42);
    const x = p.cell.x + draw(-19, 19) * 2, z = p.cell.z + draw(-19, 19) * 2;
    return rect(Math.max(x - w / 2, b.x0), Math.max(z - d / 2, b.z0),
      Math.min(x + w / 2, b.x1), Math.min(z + d / 2, b.z1));
  }
  // Let the original run govern the rest of the plate. Clip the rows
  // against all earlier reservations; do not restart the rhythm at a
  // pocket, street or gallery. Leave a gap to turn around every free end.
  function extendOrder(p) {
    const { form, typology, bounds, crowding } = p.info;
    const lanes = typology === 'lanes', comb = typology === 'comb', grid = typology === 'pillarGrid';
    if (!lanes && !comb && !grid) return;
    const draw = p.stream('district.order');
    const axis = form?.axis || (draw(0, 1) ? 'z' : 'x'), v = axis === 'x' ? 'z' : 'x';
    const origin = form?.origin || { x: bounds.x0, z: bounds.z0 };
    const spacing = form?.pitch || (p.look.id ? p.look.dials.corridorQ + 2 : draw(5, 9) * 2);
    const step = form?.spacing || 2;
    const sign = form && origin[v] === form.rect[v + '1'] ? -1 : 1;
    const { box } = frame(origin.x, origin.z, (sign > 0 ? '+' : '-') + v);
    const offset = !form ? 0 : origin[axis] === form.rect[axis + '1'] ? -form.start - form.stem : form.start;
    const first = Math.floor((bounds[axis + '0'] - origin[axis] - offset) / spacing) * spacing + offset;
    const end = bounds[axis + '1'] - origin[axis];
    const near = sign * (bounds[v + (sign > 0 ? 0 : 1)] - origin[v]);
    const far = sign * (bounds[v + (sign > 0 ? 1 : 0)] - origin[v]);
    const stem = form?.stem || 2, arm = form?.arm || 0;
    const rows = p.info.order = { axis, spacing, runs: [], posts: [] };
    const start = form?.first || 0;
    for (let x = first; x < end; x += spacing) {
      const tip = near + (far - near) * draw(35, 65) / 100;
      for (let z = Math.floor((near - start) / step) * step + start; z < far; z += step) {
        if (grid || comb && z > tip) {
          const post = box(x, z, x + stem, z + stem), r = grow(post, arm);
          // Keep the rows legible over both halves of a combined grid.
          // A full metre is enough to pass the post on a narrow shoulder.
          if (!p.fits(r, grid && p.cell.merged ? 4 : 5)) continue;
          p.wall(box(x, z - arm, x + stem, z + stem + arm));
          if (arm) p.wall(box(x - arm, z, x + stem + arm, z + stem));
          rows.posts.push(post); p.taken.push(r);
        } else {
          const cap = Math.min(far, z + draw(24, 66) * 2);
          let stop = z;
          while (stop + 6 <= cap && p.fits(box(x, stop, x + 2, stop + 6), 5)) stop += 6;
          if (stop - z < 18) continue;
          const run = box(x, z, x + 2, stop);
          p.wall(run); p.taken.push(run); rows.runs.push(run);
          z = stop + draw(4, crowding < 30 ? 16 : 8) * 2;
        }
      }
    }
  }

  function fill(p) {
    const draw = p.stream('district.grammar');
    const index = D.kinds.indexOf(p.info.typology);
    // Most partitions are just walls. The wings dealt the walls that
    // make no sense get the whole vocabulary, the others an odd word.
    const odd = p.info.event === 'walls';
    function roll(kind) {
      if (!odd && draw(0, 5)) return;
      let ticket = draw(1, 100);
      if (kind) return ticket <= odds[kind][index];
      return Object.keys(odds).find(k => k !== 'thicket' && (ticket -= odds[k][index]) <= 0);
    }
    const areaUnits = area(p.info.bounds) / 200000, units = areaUnits * p.load;
    bays(p);
    cheeks(p);
    Enclosure.threshold(p);
    // Spend the available floor on large cores and rhythms first. The
    // compact short piers fill the residue, not the other way around.
    // A sparse district has an empty middle, not thin edges.
    // Concentrate its surviving mass at the perimeter. In dense districts
    // leave space for the fine combs by reducing the core setbacks instead.
    const open = field(p);
    const keep = p.taken.length;
    if (open) p.taken.push(open);
    shoulders(p, areaUnits * (0.65 + p.load / 2));
    returns(p);
    cores(p, areaUnits * (0.55 + p.load));
    if (open) {
      p.taken.splice(keep, 1);
      p.indexReservations();
    }
    if (p.info.typology === 'lanes') extendOrder(p);
    supports(p, roll, areaUnits * (0.25 + p.load / 2));
    partitions(p, roll, Math.max(areaUnits * 0.34, units));
    slant(p);
    if (open) {
      p.taken.push(open);
      p.open.add(open);
    }
    // Long, isolated screens in the dense wings. Spend the open floor
    // before the buttresses fill it: an edge-on post is not a partition.
    if (p.info.crowding >= 85) {
      const screen = p.stream('district.screens');
      const count = Math.round(areaUnits * (p.info.crowding - 80) * 2);
      for (let i = 0; i < count; i++) {
        const length = 2 * screen(9, 20), along = screen(0, 1);
        const wall = p.place(screen, along ? length : 2, along ? 2 : length, 5, 28);
        if (wall) { p.taken.push(wall); p.wall(wall); }
      }
    }
    Enclosure.infill(p, recesses);
    // New voids consume floor formerly available for support. Fit short
    // load-bearing blocks in the remaining shoulders of the denser wings.
    // Keep the centre of sparse plates, all flights and sight strips free.
    const foot = p.stream('district.buttress'), bounds = p.info.bounds;
    // Density, not the number of spare holes in a reservation map,
    // sets the final support budget. Quiet floors keep their clear middle.
    const target = area(p.cell.core) * (0.06 + p.info.crowding * 0.00165);
    let used = 0;
    for (let z = bounds.z0 + foot(0, 5) * 2; z < bounds.z1 - 8 && used < target; z += 10) {
      for (let x = bounds.x0 + foot(0, 5) * 2; x < bounds.x1 - 8 && used < target; x += 10) {
        const r = rect(x, z, x + 8, z + 8);
        if (!p.fits(r, 4)) continue;
        for (const edge of ['x0', 'x1', 'z0', 'z1']) {
          const step = edge[1] === '0' ? -2 : 2;
          for (let i = 0; i < 6; i++) {
            r[edge] += step;
            if (!p.fits(r, 4)) { r[edge] -= step; break; }
          }
        }
        p.taken.push(r); p.wall(r);
        used += area(r);
      }
    }
  }
  function divide(p) {
    p.indexReservations();
    // Let the field order the plate. Later cores and pockets fit around
    // the same rows that pass through the large original room.
    if (p.info.typology === 'pillarGrid' || p.info.typology === 'comb') extendOrder(p);
    // Counterweight the large, open landings of a combined forecourt.
    // Its abutments have small rooms on both sides, like the quiet fields.
    const { site, great } = p.region;
    if (p.cell.merged && site.district === p.info.index &&
      ['court', 'lowPlaza', 'stairHall'].includes(site.kind)) banks(p, great);
    Enclosure.divide(p, recesses);
    // Deep abutments belong to the first order of mass, not the
    // leftovers between folded stairs on a sparse floor.
    const open = field(p);
    if (open) banks(p, open);
  }
  return { foundation, form, bearing: p => Enclosure.bearing(p, recesses), divide, fill };
});
