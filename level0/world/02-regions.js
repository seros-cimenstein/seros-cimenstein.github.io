/* Layer 1. Only the lattice: no rooms, typologies or structures yet. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./01-base.js') : root.WorldBase);
  root.WorldRegions = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function ({ REGION, rng, snap }) {
  const pitch = REGION / 4, jitter = snap(7.5);
  const regionIndex = (q) => Math.floor((q + REGION / 2) / REGION);

  // Use integer steps of length 1 or 5. Fit a segment through the site inside
  // the region, with enough room on both sides for an approach.
  function axis(bounds, site, dx, dz, draw) {
    const step = dx && dz ? 5 : 1;
    function room(x, z) {
      const a = x > 0 ? bounds.x1 - site.x : site.x - bounds.x0;
      const b = z > 0 ? bounds.z1 - site.z : site.z - bounds.z0;
      return Math.floor(Math.min(a / Math.abs(x), b / Math.abs(z)));
    }
    const back = room(-dx, -dz), front = room(dx, dz);
    const n = draw(snap(150) / step, Math.min(snap(400) / step, back + front));
    const margin = snap(40) / step;
    const start = draw(Math.max(margin, n - front), Math.min(back, n - margin));
    const at = (i) => ({ x: site.x + i * dx, z: site.z + i * dz });
    return { a: at(-start), b: at(n - start) };
  }

  function region(seed, rx, rz) {
    const x = rx * REGION, z = rz * REGION, half = REGION / 2;
    const bounds = { x0: x - half, z0: z - half, x1: x + half, z1: z + half };
    const draw = rng(seed, 'region.districts', rx, rz);
    const districts = [];
    // A seed stays within 7.5 m of each pitch centre. Neighbours are at
    // least 97 m apart; even a pitch corner has a seed within 90 m.
    const offset = (i) => i * pitch + pitch / 2 + draw(-jitter, jitter);
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
      districts.push({ x: bounds.x0 + offset(i), z: bounds.z0 + offset(j) });
    }
    const place = rng(seed, 'region.site', rx, rz);
    const site = { x: x + place(-snap(120), snap(120)), z: z + place(-snap(120), snap(120)) };
    const line = rng(seed, 'region.axes', rx, rz);
    const [dx, dz] = [[1, 0], [0, 1], [3, 4], [4, 3], [-3, 4], [-4, 3]][line(0, 5)];
    const axes = [axis(bounds, site, dx, dz, line)];
    if (line(0, 1)) axes.push(axis(bounds, site, -dz, dx, line));
    return { rx, rz, bounds, districts, site, axes };
  }

  // Assign whole columns, clipped to their owning region. Doubled coordinates
  // test the column centre exactly; ties go to the first seed in row order.
  function districtAt(region, qx, qz) {
    let best = Infinity, index = -1;
    for (let i = 0; i < region.districts.length; i++) {
      const p = region.districts[i];
      const dx = 2 * (qx - p.x) + 1, dz = 2 * (qz - p.z) + 1;
      const distance = dx * dx + dz * dz;
      if (distance < best) { best = distance; index = i; }
    }
    return index;
  }

  return { regionIndex, region, districtAt };
});
