/* level0/deep/02-finishes.js — the deep level, layer 2: the finish.
 * Owns finishOf: Level 0 has one finish, the yellow office (striped wallpaper, carpet, acoustic
 * tiles under fluorescent troffers); only its fog darkens from depth 6.
 * Needs: Arch (ZONE).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { mood, pitch, dead } = S.Arch.ZONE.common.light;

    // tint 1: the renderer's near-black fog past depth 6.
    function finishOf(depth) {
      return { tint: depth >= 6 ? 1 : 0, mood, pitch, dead };
    }

    Object.assign(S, { finishOf });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['02-finishes'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
