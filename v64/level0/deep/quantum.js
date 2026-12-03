/* quantum.js — the deep level as a quantum system. A region is one 16 x 16 m chunk at
 * depth >= 3, and its state spans K = 6 architectural eigenlayouts with Dirichlet-box
 * mode energies. Observation collapses a definite plan; phase evolution and pure
 * dephasing move the state. The renderer sees only the plans it is about to show.
 * No DOM, timers, or network. Deterministic from (seed, observation log); see REFOCUS.md.
 * Units: real seconds (hbar = 1); energies are omega0 * (m^2 + n^2) rad/s.
 *
 * The entry. The code lives in this folder's layer parts (01-contract.js .. 13-system.js).
 * Each part registers one installer: in Node it is the part's module.exports (required here
 * by relative path), in the browser root.QuantumParts[name] (the parts load as classic
 * scripts before this file; see parts.json). This file seeds the shared object S with Arch,
 * runs every installer in PARTS order, then every returned link(), and builds the public API
 * from S.
 */
'use strict';

(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('../../shared/arch.js') : root.Arch,
    typeof module === 'object' && module.exports ? (name) => require('./' + name + '.js')
      : (name) => root.QuantumParts && root.QuantumParts[name]);
  root.Quantum = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Arch, part) {
  if (!Arch) throw new Error('quantum.js: load arch.js first');
  const PARTS = ['01-contract', '02-finishes', '04-walls', '05-skeleton', '06-relief', '07-faces-lights', '08-reach',
    '09-linalg', '10-camera', '11-layout', '12-state', '13-system'];
  const S = { Arch };
  const links = [];
  for (const name of PARTS) {
    const install = part(name);
    if (typeof install !== 'function') throw new Error('quantum.js: load level0/deep/' + name + '.js first');
    links.push(install(S));
  }
  for (const link of links) link();
  const { create, restore, layoutHash, edgeOpenings, camera, boxVisible, eigSym, unitary, CS, NC, DEFAULTS, VERSION, RELIEF_KINDS } = S;

  return {
    create, restore, layoutHash, edgeOpenings, camera, boxVisible, eigSym, unitary,
    CS, NC, DEFAULTS, VERSION, RELIEF_KINDS,
  };
});
