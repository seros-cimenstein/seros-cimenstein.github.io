/* The world's side of Body.using(world), shared with people and mode changes.
   BodyWorld.raycaster(L, Storeys) implements it for the old building. Positions,
   radii, heights and offsets are world metres; y is up, feetY is not eye height.

   supportAt(x,z,feetY) -> {floorY,ceilY,solid,slope,flGx,flGz,storey}. The floor
     can be above the feet (a step or obstacle) or far below (a drop). Gradients
     are rise/run; slope is their length. Storey is an integer. The previous
     sample must survive a second query: the body compares two floors. Extra
     fields such as the ray-caster's vari are private to surfaceKind.
   surfaceKind(support) -> 'carpet', 'stair', 'chute' or 'water' for that sample.
   pushOut(x,z,r,feetY,h,step,profile='body') -> [x,z,overlap] after resolving a
     vertical cylinder; step is the highest passable riser. overlap is 1 for a
     remaining wall penetration, 0 otherwise. 'person' uses the full radius on
     fittings. 'wall' only tests walls (centre against solid, radius against
     partitions), returning the original point and a 0/1 hit. Radius 0 probes
     just the point: omit feetY to test the current layer, also supplying h to
     require standing clearance there. The seed change omits both feetY and h.
   floorSpan(x0,z0,x,z,feetY,h,maxStep,step,shoeR=0) -> fraction [0,1] of a move
     with continuous support within +/-maxStep of feetY and clearance h (probe
     support 0.3 m above feetY). With shoeR also test the shoe against walls,
     using riser allowance step. This sweep may reuse pushOut's scratch space.
   headroomOK(x,z,r,feetY,h,chuteH) -> boolean: can a body stand on the floor
     over this footprint? Cap the required height at chuteH on a chute.
   ceilingOver(x,z,r,feetY) -> lowest ceiling elevation for jumping, or Infinity.
   ladderHere(x,z,feetY) -> null or {nx,nz,face,along,bottom,top}: unit normal
     towards the upper opening, signed distance to the rungs, lateral offset
     and lower/upper floor elevations. Push and ladder results are scratch;
     consume before the next push/sweep or ladder query respectively.
   sightline(ax,ay,az,bx,by,bz) -> boolean, true if unobstructed. Pass undefined
     for both elevations for the tour's plan-only test.
   lampFieldAt(x,z,eyeY) -> retained snapshot (Roam caches it): nearLitDist and
     ceilH in metres, litWeight, deadWeight, mood, depth, openVolume, crossOpen,
     crossMuffled, finish, finishMix, area (sound preset), stepHz, vari, tint,
     fixtureHash. Keep the numeric audio variant distinct from surfaceKind.
*/
(function () {
  'use strict';

  function raycaster(L, Storeys) {
    const CHUTE = Storeys ? Storeys.CHUTE : 8;
    const WATER = Storeys?.WATER ?? 12, STAIR = Storeys?.STAIR ?? 7;
    const supportAt = (x, z, feetY) => L.supportAt(x, z, feetY);
    const surfaceKind = s => s.vari === CHUTE ? 'chute' : s.vari === WATER ? 'water' : s.vari === STAIR ? 'stair' : 'carpet';
    const lampFieldAt = (x, z, eyeY) => L.lampFieldAt(x, z, eyeY);
    const sightline = (ax, ay, az, bx, by, bz) => ay === undefined && by === undefined
      ? L.visible(ax, az, bx, bz) : L.visible3(ax, ay, az, bx, by, bz);

    // The intro also excludes low rooms; the seed-change probe tests only solid.
    function blocked(i, j, feetY, h) {
      return L.isSolid(i, j, feetY) || (feetY === undefined && h !== undefined && L.heightAt(i + 0.5, j + 0.5) < h);
    }

    const pushed = [0, 0, 0];
    function result(x, z, overlap) {
      pushed[0] = x; pushed[1] = z; pushed[2] = overlap;
      return pushed;
    }

    function pushOut(x, z, r, feetY, h, step, profile = 'body') {
      if (r === 0) return result(x, z, +blocked(Math.floor(x), Math.floor(z), feetY, h));
      const probe = profile === 'wall', person = profile === 'person';
      if (probe && L.isSolid(x, z, feetY)) return result(x, z, 1);
      // Preserve each solver's pass count, distance arithmetic and centre tolerance.
      const passes = probe ? 0 : person ? 2 : 3;
      for (let it = 0; it < passes; it++) {
        let moved = false;
        const cx = Math.floor(x), cz = Math.floor(z);
        for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
          if (!blocked(i, j, feetY, h)) continue;
          const px = x < i ? i : x > i + 1 ? i + 1 : x, pz = z < j ? j : z > j + 1 ? j + 1 : z;
          const dx = x - px, dz = z - pz;
          const distance = person ? Math.hypot(dx, dz) : dx * dx + dz * dz;
          if (distance >= (person ? r : r * r)) continue;
          if (distance > (person ? 1e-9 : 1e-12)) {
            const d = person ? distance : Math.sqrt(distance), push = r - d;
            x += dx / d * push; z += dz / d * push;
          } else {
            const l = x - i, rr = i + 1 - x, t = z - j, b = j + 1 - z, m = Math.min(l, rr, t, b);
            if (m === l) x = i - r; else if (m === rr) x = i + 1 + r; else if (m === t) z = j - r; else z = j + 1 + r;
          }
          moved = true;
        }
        if (!moved) break;
      }
      const q = L.segPush(x, z, r, feetY, person || probe ? h : h + 0.05, step);
      if (probe) return result(x, z, +(q[2] === 1 || Math.abs(q[0] - x) + Math.abs(q[1] - z) > 1e-6));
      const p = L.propPush(q[0], q[1], person ? r : 0.14, feetY + 0.05, feetY + h);
      return result(p[0], p[1], q[2] ?? 0);
    }

    // A cell wall can catch the edge of the shoe even when its centre is on carpet.
    function shoeClear(x, z, r, feet, h, step) {
      if (pushOut(x, z, r, feet, h, step, 'wall')[2]) return false;
      const ix = Math.floor(x), iz = Math.floor(z);
      const nx = x - ix < r ? ix - 1 : ix + 1 - x < r ? ix + 1 : ix;
      const nz = z - iz < r ? iz - 1 : iz + 1 - z < r ? iz + 1 : iz;
      if (nx !== ix && L.isSolid(nx, iz, feet) || nz !== iz && L.isSolid(ix, nz, feet)) return false;
      if (nx === ix || nz === iz) return true;
      const dx = x - Math.max(nx, Math.min(nx + 1, x)), dz = z - Math.max(nz, Math.min(nz + 1, z));
      return dx * dx + dz * dz >= r * r || !L.isSolid(nx, nz, feet);
    }

    const gridT = (a, d) => d > 0 ? (Math.floor(a) + 1 - a) / d :
      d < 0 ? (Math.ceil(a) - 1 - a) / d : Infinity;

    function supported(x, z, feet, h, maxStep, step, shoeR) {
      if (shoeR && !shoeClear(x, z, shoeR, feet, h, step)) return false;
      const s = supportAt(x, z, feet + 0.3);
      return !s.solid && Math.abs(s.floorY - feet) <= maxStep && s.ceilY - s.floorY >= h;
    }

    // Include every grid crossing: a stride can clip a pit corner between probes.
    function floorSpan(x0, z0, x, z, feet, h, maxStep, step, shoeR = 0) {
      const dx = x - x0, dz = z - z0, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05));
      let tx = gridT(x0, dx), tz = gridT(z0, dz);
      for (let i = 1, prev = 0; i <= n;) {
        const t = Math.min(i / n, tx, tz);
        if (t === tx || t === tz || prev !== (i - 1) / n) {
          const mid = (prev + t) / 2;
          if (!supported(mid === 1 ? x : x0 + dx * mid, mid === 1 ? z : z0 + dz * mid, feet, h, maxStep, step, shoeR)) return prev;
        }
        if (!supported(t === 1 ? x : x0 + dx * t, t === 1 ? z : z0 + dz * t, feet, h, maxStep, step, shoeR)) return prev;
        if (t === tx) tx += 1 / Math.abs(dx);
        if (t === tz) tz += 1 / Math.abs(dz);
        if (t === i / n) i++;
        prev = t;
      }
      return 1;
    }

    // Centre and four cardinal points, in the original probe order.
    const dx = [0, 1, -1, 0, 0], dz = [0, 0, 0, 1, -1];
    function headroomOK(x, z, r, feetY, h, chuteH) {
      for (let i = 0; i < 5; i++) {
        const sup = supportAt(x + r * dx[i], z + r * dz[i], feetY);
        if (sup.solid) continue;
        const need = surfaceKind(sup) === 'chute' ? Math.min(h, chuteH) : h;
        if (sup.ceilY - sup.floorY < need) return false;
      }
      return !(L.overheadBlocked && L.overheadBlocked(x, z, r - 0.04, feetY, h));
    }

    function ceilingOver(x, z, r, feetY) {
      let c = Infinity;
      for (let i = 0; i < 5; i++) {
        const sup = supportAt(x + r * dx[i], z + r * dz[i], feetY);
        if (!sup.solid) c = Math.min(c, sup.ceilY);
      }
      return c;
    }

    const ladder = { nx: 0, nz: 0, face: 0, along: 0, bottom: 0, top: 0 };
    function ladderHere(x, z, feetY) {
      if (!Storeys) return null;
      const pcx = Math.floor(x / L.CS), cz = Math.floor(z / L.CS);
      const s0 = Storeys.storeyFromY(feetY);
      const lx = x - pcx * L.CS, lz = z - cz * L.CS;
      for (let i = 0; i < 3; i++) {
        const s = i === 0 ? s0 : i === 1 ? s0 - 1 : s0 + 1;
        const st = Storeys.connectorAt(pcx + s * Storeys.STOREY_SPAN, cz, L.seed());
        if (!st || !st.ladder) continue;
        const lad = st.ladder;
        const bottom = lad.bottomStorey * Storeys.STOREY_H;
        const top = lad.topStorey * Storeys.STOREY_H;
        if (feetY < bottom - 0.5 || feetY > top + 0.5) return null;
        const { nx, nz, u } = lad;
        const face = u - st.local(lx, lz)[0];
        const along = (lx - lad.x) * -nz + (lz - lad.z) * nx;
        if (Math.abs(along) > 0.65 || face < -0.15 || face > 0.85) return null;
        ladder.nx = nx; ladder.nz = nz; ladder.face = face; ladder.along = along;
        ladder.bottom = bottom; ladder.top = top;
        return ladder;
      }
      return null;
    }

    return { supportAt, surfaceKind, pushOut, floorSpan, headroomOK, ceilingOver, ladderHere, sightline, lampFieldAt };
  }

  const BodyWorld = { raycaster };
  if (typeof window !== 'undefined') window.BodyWorld = BodyWorld;
  if (typeof module !== 'undefined') module.exports = BodyWorld;
})();
