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
    for (const pad of p.pads) p.floor(pad);
    section.plate(p);
    section.soffits(p);
    for (const t of p.cell.tabs) {
      if (t.inset) {
        const r = grow(t, p.setback);
        p.close(r); p.mask.push([r, 0]);
      } else {
        const r = grow(t, -p.setback);
        r.z1 = t.z1 + p.setback;
        p.floor(r);
      }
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
      if (g.throat || !draw(0, 3)) continue;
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
  function shoulders(p, units) {
    const draw = p.stream('district.shoulder');
    for (let i = 0; i < Math.round(56 * units); i++) {
      const side = draw(0, 3), pad = p.pads[side > 1 ? side - 2 : draw(0, 1)];
      const alongX = side > 1;
      const length = draw(13, 48) * 2, thickness = draw(9, 21) * 2;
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
    const n = Math.round(units * (6 + density / 8));
    for (let i = 0; i < n; i++) {
      const length = draw(15, 59) * 2, thick = draw(6, 24) * 2, alongX = draw(0, 1);
      const r = p.place(draw, alongX ? length : thick, alongX ? thick : length, 7);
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
  function fill(p) {
    const draw = p.stream('district.grammar');
    const index = ['openField', 'lanes', 'splitLevel'].indexOf(p.info.typology);
    const roll = kind => draw(0, 99) < odds[kind][index];
    const units = area(p.info.bounds) / 200000;
    bays(p);
    cheeks(p);
    Enclosure.threshold(p, recesses);
    Enclosure.divide(p, recesses);
    shoulders(p, units); cores(p, units); supports(p, roll, units); partitions(p, roll, units);
  }
  return { foundation, bearing: p => Enclosure.bearing(p, recesses), fill };
});
