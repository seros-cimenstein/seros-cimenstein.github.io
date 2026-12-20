/* Floor finish IDs in WorldSpans zones and per-column overrides. */
'use strict';

(function (root, factory) {
  const node = typeof module === 'object' && module.exports;
  const api = factory(node ? require('./03-spans.js') : root.WorldSpans);
  root.WorldKinds = api;
  if (node) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (S) {
  const FLOOR = Object.freeze({ CARPET: 0, STAIR: 1, CHUTE: 2, WATER: 3 });
  return { FLOOR, PART: S.Part };
});
