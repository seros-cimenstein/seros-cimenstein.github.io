/* Use with Body.using(). Both sides own the whole middle leg, so a foot
   sweep or sight ray can cross the cut without changing solvers mid-query. */
'use strict';

(function (root) {
  const node = typeof module === 'object' && module.exports;
  const BodyWorld = node ? require('./body-world-spans.js') : root.BodyWorld;
  const Seam = node ? require('../world/70-seam.js') : root.Level0Seam;

  function router(old, spans = BodyWorld.spans(root.WorldTiles.world())) {
    const at = (x, z, y) => Seam.side(x, y, z) === 'old' ? old : spans;
    // Keep the owner of the span adapter's two scratch samples. The body
    // can ask for an earlier surface after it has crossed the plane.
    const spanSamples = new WeakSet();
    return {
      supportAt(x, z, y = 0) {
        const w = at(x, z, y), sample = w.supportAt(x, z, y);
        if (w === spans) spanSamples.add(sample);
        return sample;
      },
      surfaceKind(s) { return (spanSamples.has(s) ? spans : old).surfaceKind(s); },
      pushOut(x, z, r, y, h, step, profile) { return at(x, z, y).pushOut(x, z, r, y, h, step, profile); },
      floorSpan(x0, z0, x, z, y, h, maxStep, step, shoeR) {
        return at(x0, z0, y).floorSpan(x0, z0, x, z, y, h, maxStep, step, shoeR);
      },
      headroomOK(x, z, r, y, h, chuteH) { return at(x, z, y).headroomOK(x, z, r, y, h, chuteH); },
      ceilingOver(x, z, r, y) { return at(x, z, y).ceilingOver(x, z, r, y); },
      ladderHere(x, z, y) { return at(x, z, y).ladderHere(x, z, y); },
      sightline(ax, ay, az, bx, by, bz) { return at(ax, az, ay).sightline(ax, ay, az, bx, by, bz); },
      lampFieldAt(x, z, y) { return at(x, z, y).lampFieldAt(x, z, y); },
    };
  }
  BodyWorld.router = router;
  if (node) module.exports = BodyWorld;
})(typeof globalThis !== 'undefined' ? globalThis : this);
