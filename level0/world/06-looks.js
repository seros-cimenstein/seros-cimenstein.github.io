/* A finish belongs to a wing, on every storey. IDs are Arch.BIOMES
   indices (0 = classic). Tile size, lamp pitch and corridor width are
   in quarter metres. The ceiling bias uses the district section bands. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase,
    node ? require('../../shared/arch.js') : root.Arch);
  root.WorldLooks = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function ({ rng }, { BIOMES }) {
  // Tile, cells between lamps, favourite edge, passage width, height, supports.
  const bias = {
    classic:          [4, 3, 'wallEnd',    16, 'ordinary', 'square'],
    'cleared-office': [4, 3, 'row',        14, 'ordinary', 'square'],
    'offset-bays':    [5, 3, 'dogleg',     18, 'high',     'plus'],
    'approach-hall':  [4, 4, 'throat',     20, 'high',     'square'],
    'red-runner':     [3, 4, 'narrowLane', 10, 'low',      'square'],
    'blue-passage':   [4, 4, 'throat',     12, 'ordinary', 'square'],
    'white-box':      [5, 3, 'broad',      28, 'hall',     'square'],
    service:          [3, 4, 'dogleg',     10, 'low',      'square'],
    school:           [5, 4, 'row',        22, 'high',     'plus'],
    'green-concourse': [6, 3, 'broad',     32, 'hall',     'plus'],
    pool:             [4, 3, 'wallEnd',    16, 'low',      'square'],
    'pink-galleries': [5, 3, 'row',        24, 'hall',     'plus']
  };
  const looks = BIOMES.map(({ id: name, ceiling, fixture, light }, id) => {
    const [tileQ, cells, edgeJoin, corridorQ, ceilingBand, pillar] = bias[name];
    return { id, name, ceilingKind: ceiling, tileQ, lightPitchQ: cells * tileQ, fixture, edgeJoin,
      power: light.power, dials: { corridorQ, ceilingBand, pillar } };
  });
  // Regional entrance lottery, in Arch.BIOMES order. All off: a wing that
  // only swaps its wallpaper is still the yellow building underneath. Give
  // a look its weight back once it has its own light and its own rooms.
  const weights = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const weight = weights.reduce((a, b) => a + b, 0);
  const hall = looks.findIndex(l => l.name === 'approach-hall');
  const runner = looks.findIndex(l => l.name === 'red-runner');

  function assign(region) {
    const { seed, rx, rz, districts, site, home } = region;
    const draw = rng(seed, 'region.finishes', rx, rz);
    for (const c of districts) { c.look = 0; c.widenQ = 0; }
    if (!weight) return;
    // Grow a connected wing through actual openings. Keep the great room
    // and the bare CV echo yellow. A sheet-floored approach can lead into
    // the fitted wing; it has no independent lottery weight.
    const touches = (c, group) => c.gates.some(g =>
      g.rx === rx && g.rz === rz && group.includes(districts[g.district]));
    const external = g => g.rx !== rx || g.rz !== rz;
    const mouths = home && home.waysOut.map(g => districts[g.district]);
    const cells = districts.filter(c => {
      if (c.index === site.district) return false;
      if (!home) return c.lesser !== 'cvEcho';
      const a = c.bounds, b = home.bounds;
      return !mouths.includes(c) && (a.x1 <= b.x0 || a.x0 >= b.x1 || a.z1 <= b.z0 || a.z0 >= b.z1);
    });
    let starts = cells.filter(c => touches(c, cells));
    if (!starts.length) return;
    if (home) {
      // Leave the whole ring touching the collar ordinary. Anchor a
      // wing just beyond it, at the nearest available gate layer.
      let front = mouths;
      while (!starts.some(c => touches(c, front))) {
        front = districts.filter(c => front.includes(c) || touches(c, front));
      }
      starts = starts.filter(c => touches(c, front));
    } else {
      // Draw from regional entrances. A merged plate already covers two
      // bays, so count it once even if it serves several approaches.
      const entries = starts.flatMap(c => {
        const gates = c.gates.filter(external);
        return c.merged && gates.length ? [c] : gates.map(() => c);
      });
      if (entries.length) starts = entries;
    }
    const wing = [starts[draw(0, starts.length - 1)]];
    const count = draw(0, 4) ? 3 : 4;
    while (wing.length < count) {
      const next = cells.filter(c => !wing.includes(c) && touches(c, wing));
      if (!next.length) break;
      wing.push(next[draw(0, next.length - 1)]);
    }
    if (!home) {
      // A merged hall can occupy two bays. Beyond home, aim for one
      // fifth of the remaining plan area, not a fixed count of cells.
      // Trim only the newest bay so the wing stays connected.
      const area = districts.map(() => 0);
      for (const e of region.edges) if (e.index !== site.district) {
        area[e.index] += (e.x1-e.x0)*(e.z1-e.z0);
      }
      const target = area.reduce((a,b) => a+b);
      let excess = wing.reduce((n,c) => n + 5*area[c.index], 0) - target;
      while (wing.length > 2 && 2*excess > 5*area[wing.at(-1).index]) {
        excess -= 5*area[wing.pop().index];
      }
    }
    let ticket = draw(1, weight);
    const id = weights.findIndex(w => (ticket -= w) <= 0);
    // Keep one detail drifting: a half metre wider per bay, or narrower
    // when approached from the far end. The shared gate itself never moves.
    wing.forEach((c,i) => { c.look = id; c.widenQ = i * 2; });
    if (wing.length >= 3 && !draw(0, 2)) {
      // A wing running in from the next region starts on a red runner
      // instead of ending in a sheet-floored hall. Don't split a fork:
      // the other bays must still form a contiguous fitted interior.
      const inside = wing.slice(1);
      if (wing[0].gates.some(external) && !wing.at(-1).gates.some(external) &&
          inside.every((c,i) => !i || touches(c, inside.slice(0,i)))) {
        wing[0].look = runner;
      } else wing.at(-1).look = hall;
    }
  }

  function of(district) {
    const look = looks[district.look];
    if (!district.widenQ) return look;
    return { ...look, dials: { ...look.dials, corridorQ: look.dials.corridorQ + district.widenQ } };
  }

  return { assign, of, weight };
});
