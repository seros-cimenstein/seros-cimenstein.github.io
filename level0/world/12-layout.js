/* The common floor is not a subdivision into rooms. Reserve the turns and
   their long views first. Loose masses, posts and partitions fill the rest. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./10-district.js') : root.WorldDistrict,
    node ? require('./15-enclosure.js') : root.WorldEnclosure);
  root.WorldLayout = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (D, Enclosure) {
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
      const r = box(-half, 0, half, p.setback);
      p.close(r); p.floor(r, p.common, 0);
    }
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
    const target = area(p.cell.core) * Math.min(0.32, 0.025 + p.info.crowding * 0.008);
    const centre = D.middle(open);
    for (let i = 0, used = 0; i < 85 && used < target; i++) {
      const alongX = draw(0, 1);
      const length = 2 * draw(i < 30 ? 34 : 23, 66), thick = 2 * draw(i < 30 ? 25 : 18, 39);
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
        if (width(bay) >= 8 && p.free(bay) && !draw(0, 2)) {
          const roof = draw(0, 1) ? draw(32, 45) * 100 : draw(19, 23) * 100;
          p.close(bay); p.air(bay, p.info.datum, p.info.datum + roof, p.zone(bay));
        }
        u = bay.x1 + draw(2, 5) * 2;
      }
    }
  }
  function cores(p, units) {
    const draw = p.stream('district.mass'), density = p.info.crowding;
    const n = Math.round(units * (9 + density / 7));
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

  // Rates per hundred, in open field, lanes and pockets, split level.
  // A grammar is applied to a whole fragment, not to each column.
  const odds = {
    blinder: [19, 32, 20], nested: [7, 20, 10], zigzag: [12, 35, 13], twin: [15, 43, 18],
    sliver: [24, 55, 28], thicket: [24, 15, 17], stub: [9, 6, 14]
  };
  function supports(p, roll, units) {
    const draw = p.stream('district.support');
    const n = Math.round(units * draw(1, 3));
    for (let i = 0; i < n; i++) {
      const plus = draw(0, 2) === 0, broken = roll('thicket');
      const pitch = 2 * (plus ? draw(13, 22) : draw(broken ? 5 : 9, 17));
      const x0 = p.cell.bounds.x0 + draw(12, 72) * 2, z0 = p.cell.bounds.z0 + draw(12, 72) * 2;
      const x1 = x0 + draw(4, 10) * pitch, z1 = z0 + draw(2, 7) * pitch;
      const stem = plus ? draw(2, 4) * 2 : draw(1, 2) * 2;
      const arm = plus ? draw(1, 3) * 2 : 0;
      for (let z = z0; z < z1; z += pitch) for (let x = x0; x < x1; x += pitch) {
        if (broken && draw(0, 3) === 0) continue;
        const a = x + (broken && draw(0, 5) === 0 ? 4 : 0);
        const box = rect(a, z, a + stem, z + stem), r = grow(box, arm);
        if (!p.fits(r, 6)) continue;
        p.taken.push(r);
        p.wall(rect(box.x0, r.z0, box.x1, r.z1));
        if (plus) p.wall(rect(r.x0, box.z0, r.x1, box.z1));
      }
    }
  }

  function partitions(p, roll, units) {
    const draw = p.stream('district.fins'), lanes = p.info.typology === 'lanes';
    const n = Math.round(units * ((lanes ? 28 : 14) + p.info.crowding / 3));
    const grain = draw(0, 1);
    for (let i = 0; i < n; i++) {
      const alongX = lanes && draw(0, 4) ? grain : draw(0, 1);
      const length = draw(lanes ? 18 : 7, i < n / 3 ? 57 : 30) * 2;
      const kind = ['twin', 'nested', 'zigzag', 'blinder', 'sliver', 'stub'].find(roll);
      const gap = draw(3, 7) * 2;
      const thick = kind === 'nested' ? 4 * gap + 6 : kind === 'twin' ? gap * 2 + 6 :
        kind === 'zigzag' ? draw(12, 23) * 2 : kind === 'blinder' || kind === 'sliver' ? gap + 4 :
          kind === 'stub' ? 2 : draw(0, 2) ? 2 : draw(4, 13) * 2;
      const r = p.place(draw, alongX ? length : thick, alongX ? thick : length, 5, 12);
      if (!r) continue;
      p.taken.push(r);
      const { box } = frame(r.x0, r.z0, alongX ? '+z' : '+x');
      const fin = (a, b, c, d) => p.wall(box(a, b, c, d));
      if (kind === 'twin') {
        for (let k = 0; k < 3; k++) {
          const v = k * (gap + 2);
          fin(k === 1 ? 0 : draw(0, 3) * 2, v, length - (k ? 0 : 4), v + 2);
          if (k < 2) {
            const lane = box(0, v + 2, length, v + 2 + gap);
            p.close(lane); p.air(lane, undefined, undefined, p.zone(lane));
          }
        }
      } else if (kind === 'nested' && length > 2 * gap + 16) {
        for (const inset of [0, gap + 2]) {
          fin(inset, inset, length - inset, inset + 2);
          fin(inset, thick - inset - 2, length - inset, thick - inset);
          const side = inset ? length - inset - 2 : 0;
          fin(side, inset, side + 2, thick - inset);
        }
      } else if (kind === 'zigzag' && length >= 26) {
        const count = Math.min(6, Math.floor(length / 9));
        for (let j = 0; j < count; j++) {
          const u = 2 * Math.floor((length - 2) * j / (2 * (count - 1)));
          fin(u, j % 2 ? 0 : gap, u + 2, j % 2 ? thick - gap : thick);
        }
      } else if (kind === 'blinder' && length >= 30) {
        const start = draw(4, (length - 16) / 2) * 2;
        fin(0, 0, start, 2); fin(start + 8, 0, length, 2);
        fin(start - 6, thick - 2, start + 14, thick);
      } else if (kind === 'sliver') {
        fin(0, 0, length, 2); fin(0, 0, 2, thick); fin(0, thick - 2, length, thick);
        const room = box(2, 2, length, thick - 2);
        p.close(room); p.air(room, undefined, undefined, p.zone(room));
        if (draw(0, 1)) fin(length - 2, 6, length, thick - 2);
      } else if (kind === 'stub') {
        const top = p.info.datum + draw(36, 57) * 10;
        if (!p.info.section.spaces.some(s => overlap(s.rect, r))) p.ops.push(b => b.solid(r, -Infinity, top));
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
  function fill(p) {
    const draw = p.stream('district.grammar');
    const index = ['openField', 'lanes', 'splitLevel'].indexOf(p.info.typology);
    const roll = kind => draw(0, 99) < odds[kind][index];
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
    if (open) banks(p, open);
    const keep = p.taken.length;
    if (open) p.taken.push(open);
    shoulders(p, areaUnits * (0.65 + p.load / 2));
    if (p.info.crowding > 10) returns(p);
    cores(p, areaUnits * (0.55 + p.load));
    if (open) p.taken.splice(keep, 1);
    supports(p, roll, areaUnits * (0.25 + p.load / 2));
    partitions(p, roll, Math.max(areaUnits * 0.34, units));
    if (open) p.taken.push(open);
    Enclosure.infill(p, recesses);
  }
  return { foundation, bearing: p => Enclosure.bearing(p, recesses),
    divide: p => Enclosure.divide(p, recesses), fill };
});
