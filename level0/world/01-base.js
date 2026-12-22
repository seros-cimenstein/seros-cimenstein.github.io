/* World plan coordinates are integer quarter metres. Convert at the edges only. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('../../shared/arch.js') : root.Arch);
  root.WorldBase = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Arch) {
  const VERSION = 2, SNAP = 0.25;
  const snap = (m) => Math.round(m / SNAP);
  const column = (m) => Math.floor(m / SNAP); // Also for negative coordinates.
  const metres = (q) => q * SNAP;
  const TILE = snap(32), BAND = snap(28), REGION = snap(448); // 14 tiles, 4 district pitches.

  function hash(seed, layer, x, z, salt = 0) {
    let key = Arch.hash(seed, VERSION, layer.length, salt);
    for (let i = 0; i < layer.length; i++) key = Arch.hash(key, layer.charCodeAt(i), i, VERSION);
    // Mix the two coordinates in separate rounds. Arch.hash combines its
    // inputs with XOR, so (x,z) and (-x,-z) can otherwise collide exactly.
    return Arch.hash(Arch.hash(key, x, 0, VERSION), z, 1, VERSION);
  }

  // Inclusive bounds. Each caller gets its own stream; no shared draw order.
  function rng(seed, layer, x, z, salt) {
    const draw = Arch.rng(hash(seed, layer, x, z, salt));
    return (lo, hi) => lo + Math.floor(draw() * (hi - lo + 1));
  }

  return { VERSION, SNAP, TILE, BAND, REGION, snap, column, metres, hash, rng };
});
