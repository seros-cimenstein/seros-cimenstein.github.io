/* Shared seed math, material presets and ray-caster cell coordinates. */
'use strict';

(function (root, factory) {
  const api = factory();
  root.Arch = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function hash(a, b, c, d) {
    let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1) ^ Math.imul(d | 0, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return (h ^ (h >>> 15)) >>> 0;
  }
  function rng(s) {
    let x = s | 0;
    return () => {
      x = (x + 0x6d2b79f5) | 0;
      let t = Math.imul(x ^ (x >>> 15), 1 | x);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Lamp grid pitch (m), individual failures (%) and room lighting thresholds (%).
  const ZONE = { common: { light: { mood: 1, pitch: 3, dead: 4 } } };

  // Indices are the finish codes shared by the planner, renderer and sound field.
  const classic = {
    id: 'classic',
    wall: 'wallpaper', dado: null, skirt: { h: 0.09, rgb: [0.42, 0.33, 0.18] },
    floor: 'carpet', floorAxis: false, gloss: 0, ceiling: 'tile', fixture: 'troffer',
    light: { bias: [0, 0], lamp: null, fog: null, power: 1 },
    sound: { area: 'common', damping: 0, stepHz: 220 },
  };
  const BIOMES = Object.freeze([
    classic,
    { ...classic, id: 'cleared-office', wall: 'ivory-cloth', floor: 'plum-tile',
      light: { ...classic.light, bias: [5, 8] }, sound: { area: 'common', damping: 1, stepHz: 145 } },
    { ...classic, id: 'offset-bays', wall: 'peach-plaster', floor: 'teal-twill',
      light: { ...classic.light, bias: [2, 10] }, sound: { area: 'common', damping: 0.6, stepHz: 182 } },
    { ...classic, id: 'approach-hall', wall: 'cream-sheet', floor: 'greygreen-sheet',
      light: { ...classic.light, bias: [-4, -4] }, sound: { area: 'common', damping: 0.2, stepHz: 310 } },
    { ...classic, id: 'red-runner', wall: 'black-panel', skirt: { h: 0.22, rgb: [0.86, 0.84, 0.78] },
      floor: 'red-vein', ceiling: 'plaster', fixture: 'downlight',
      light: { bias: [6, 14], lamp: [1.05, 0.82, 0.62], fog: [0.10, 0.045, 0.04], power: 0.55 },
      sound: { area: 'hotel', damping: 1, stepHz: 140 } },
    { ...classic, id: 'blue-passage', wall: 'navy-panel', skirt: { h: 0.09, rgb: [0.05, 0.07, 0.13] },
      floor: 'pale-runner', ceiling: 'plaster', fixture: 'downlight',
      light: { bias: [10, 16], lamp: [0.92, 0.97, 1.06], fog: [0.05, 0.065, 0.11], power: 0.55 },
      sound: { area: 'hotel', damping: 0.8, stepHz: 160 } },
    { ...classic, id: 'white-box', wall: 'white-paint', skirt: { h: 0.09, rgb: [0.80, 0.80, 0.78] },
      floor: 'dark-plank', gloss: 0.35,
      light: { bias: [-6, -8], lamp: [1.0, 1.0, 0.98], fog: [0.16, 0.16, 0.15], power: 1 },
      sound: { area: 'white', damping: 0, stepHz: 330 } },
    { ...classic, id: 'service', wall: 'taupe-paint', dado: { tex: 'cream-tile', h: 1.2 },
      skirt: { h: 0.09, rgb: [0.30, 0.29, 0.26] }, floor: 'pale-tile', gloss: 0.18,
      light: { bias: [4, 6], lamp: [0.98, 1.0, 0.93], fog: [0.13, 0.135, 0.10], power: 1, fill: 0.115 },
      sound: { area: 'service', damping: 0, stepHz: 340 } },
    { ...classic, id: 'school', wall: 'pale-render', dado: { tex: 'brick', h: 1.9 },
      skirt: { h: 0.20, rgb: [0.62, 0.60, 0.56] }, floor: 'concrete', ceiling: 'soffit',
      light: { bias: [18, 22], lamp: [0.80, 0.90, 1.10], fog: [0.045, 0.06, 0.09], power: 0.8 },
      sound: { area: 'common', damping: 0, stepHz: 320 } },
    { ...classic, id: 'green-concourse', wall: 'steel-panel', skirt: { h: 0.09, rgb: [0.22, 0.23, 0.24] },
      floor: 'green-stripe', floorAxis: true, ceiling: 'open-roof', fixture: 'strip',
      light: { bias: [2, 6], lamp: [0.93, 1.03, 0.95], fog: [0.07, 0.10, 0.08], power: 0.8 },
      sound: { area: 'service', damping: 0, stepHz: 330 } },
    { ...classic, id: 'pool', wall: 'white-paint', dado: { tex: 'mosaic-wall', h: 1.1 },
      skirt: { h: 0.09, rgb: [0.40, 0.56, 0.66] }, floor: 'mosaic', gloss: 0.12, ceiling: 'open-roof', fixture: 'strip',
      light: { bias: [0, 8], lamp: [0.94, 1.02, 1.05], fog: [0.10, 0.14, 0.15], power: 1.12 },
      sound: { area: 'pool', damping: 0, stepHz: 360 } },
    { ...classic, id: 'pink-galleries', wall: 'gallery-rose', skirt: { h: 0.09, rgb: [0.70, 0.66, 0.68] },
      floor: 'terrazzo', gloss: 0.25, ceiling: 'open-roof', fixture: 'strip',
      light: { bias: [-4, 0], lamp: [1.02, 0.98, 1.0], fog: [0.14, 0.12, 0.13], power: 1 },
      sound: { area: 'white', damping: 0, stepHz: 330 } },
  ]);

  // The classic renderer packs the storey into the chunk x coordinate.
  const STOREY_SPAN = 4096, STOREY_H = 3.5;
  const storeyOf = (cx) => Math.round(cx / STOREY_SPAN);
  const physCx = (cx) => cx - storeyOf(cx) * STOREY_SPAN;

  const CS = 16;
  const OPEN_UP = 1, OPEN_DN = 2, OPEN_PLENUM = 4;
  // Stair cells (STAIR) cut their floor plane into treads (20 risers per storey); chute cells
  // (CHUTE) are steep one-way angled descents that slide the body down into a lower room.
  const STAIR = 7, CHUTE = 8, WATER = 12, STAIR_RISE = STOREY_H / 20;
  // Water is level across the basin and its lower treads. The solid floor stays below it.
  const WATER_Y = -0.30;
  const storeyFromY = (y) => Math.floor((y + 0.35) / STOREY_H);
  const coreDepth = (cx, cz) => Math.max(0, -cx, cx - 2, -cz, cz - 1);
  function depthAt(cx, cz) {
    const s = storeyOf(cx);
    return s ? Math.max(3, coreDepth(cx - s * STOREY_SPAN, cz)) : coreDepth(cx, cz);
  }
  // No procedural edge override. The collar copies actual guard openings.
  function deepEdgeOpenings() { return false; }

  return {
    hash, rng,
    ZONE, BIOMES,
    level0: {
      CS, coreDepth, depthAt, deepEdgeOpenings,
      STOREY_SPAN, STOREY_H, OPEN_UP, OPEN_DN, OPEN_PLENUM,
      STAIR, CHUTE, WATER, WATER_Y, STAIR_RISE, storeyOf, physCx, storeyFromY,
    },
  };
});
