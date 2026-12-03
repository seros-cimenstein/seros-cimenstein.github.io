// Walking physics for the /?lab building: floor support, body collision and headroom against
// the boxes of laid-out cells. Pure (no three.js, no DOM).
//
// Floors are layered (mezzanine decks over halls, split-level wings), so every query takes the
// feet height y: the floor under a body is the highest walkable top it can step onto from y.
// cellsAround(x, z, pad) returns the laid-out cells ({ phys, steps }) overlapping the square.

export const STEP_UP = 0.45;            // highest top a body steps onto from its feet
const CLIMB = 0.35;                     // solids topping out this far above the floor are walked over

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function createPhysics(cellsAround) {
  // Highest step/floor top under (x, z) within STEP_UP of the feet; the lowest top under the
  // point when all are higher; 0 over no box at all.
  function floorAt(x, z, y) {
    let best = -Infinity, low = Infinity;
    const lim = y + STEP_UP + 1e-6;
    for (const C of cellsAround(x, z, 0.6)) for (const b of C.steps) {
      if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1) continue;
      if (b.y1 <= lim) { if (b.y1 > best) best = b.y1; } else if (b.y1 < low) low = b.y1;
    }
    return best > -Infinity ? best : low < Infinity ? low : 0;
  }

  // h: body height above the floor; anything whose underside is at or above it passes overhead.
  // The floor is the higher of the one left and the one stepped onto, so a body takes a stair
  // whose next-but-one tread its leading edge already reaches.
  function move(x, z, nx, nz, r, h, y) {
    const f = Math.max(floorAt(x, z, y), floorAt(nx, nz, y)), r2 = r * r;
    let px = nx, pz = nz;
    const list = [];
    for (const C of cellsAround(nx, nz, r + 0.7)) for (const b of C.phys) {
      if (b.y1 <= f + CLIMB || b.y0 >= f + h) continue;
      if (b.x1 < nx - r - 1 || b.x0 > nx + r + 1 || b.z1 < nz - r - 1 || b.z0 > nz + r + 1) continue;
      list.push(b);
    }
    for (let it = 0; it < 3; it++) {
      let hit = false;
      for (const b of list) {
        if (b.tog && !b.tog.on) continue;
        if (px + r < b.x0 || px - r > b.x1 || pz + r < b.z0 || pz - r > b.z1) continue;
        const cx = clamp(px, b.x0, b.x1), cz = clamp(pz, b.z0, b.z1);
        const dx = px - cx, dz = pz - cz, d2 = dx * dx + dz * dz;
        if (d2 >= r2) continue;
        hit = true;
        if (d2 > 1e-10) { const d = Math.sqrt(d2), k = (r - d) / d; px += dx * k; pz += dz * k; } else {
          const ex = [b.x0 - r - px, b.x1 + r - px], ez = [b.z0 - r - pz, b.z1 + r - pz];
          const mx = Math.abs(ex[0]) < Math.abs(ex[1]) ? ex[0] : ex[1], mz = Math.abs(ez[0]) < Math.abs(ez[1]) ? ez[0] : ez[1];
          if (Math.abs(mx) < Math.abs(mz)) px += mx; else pz += mz;
        }
      }
      if (!hit) break;
    }
    return { x: px, z: pz };
  }

  // Lowest underside of a solid over the footprint, measured from the floor (Infinity when
  // clear): desk and table tops a crouching body can get under. Things that start at step
  // height or lower are walls to move(), not roofs; so is anything starting at or below the
  // feet, such as the deck a body has just walked off (the footprint still overlaps it).
  function headroomAt(x, z, r, y) {
    const f = floorAt(x, z, y), base = Math.max(f, y) + CLIMB, r2 = r * r;
    let top = Infinity;
    for (const C of cellsAround(x, z, r + 0.7)) for (const b of C.phys) {
      if (b.tog && !b.tog.on) continue;
      if (b.y0 <= base || b.y0 - f >= top) continue;
      const cx = clamp(x, b.x0, b.x1), cz = clamp(z, b.z0, b.z1);
      if ((x - cx) * (x - cx) + (z - cz) * (z - cz) < r2) top = b.y0 - f;
    }
    return top;
  }

  return { floorAt, move, headroomAt };
}
