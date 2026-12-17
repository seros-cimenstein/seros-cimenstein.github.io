/* Level 0 renderer: an endless floor plan in 16 m chunks (a fixed core plus seeded
 * procedural chunks), a per-cell ceiling height field (doors, low runs, over-tall rooms),
 * procedural textures, baked lighting and a Canvas2D ray caster.
 * No DOM access here; world.js drives it.
 *
 * World: x and z span the floor plan (1 unit = 1 m), y is up. Camera space: x right,
 * y up, z forward. The view matrix maps world directions into camera space:
 *
 *   R = Rz(roll) · Rx(pitch) · Ry(−yaw)      (Rx, Ry, Rz are the standard axis rotations)
 *
 * Yaw is the camera's heading (0° looks along +z, 90° along +x), so the world-to-camera
 * transform uses its inverse, Ry(−yaw). Positive pitch looks up; roll tilts the horizon.
 * Each pixel's ray is d = Rᵀ · (sx, sy, f).
 */
'use strict';

window.Level0 = (function () {
  const Arch = window.Arch;
  if (!Arch) throw new Error('render.js: load arch.js first');
  const CEIL = 2.6;
  const EYE = 1.6;
  const MAX_DIST = 36;
  const CS = 16;            // chunk size in cells (metres)
  const SEG_SLOTS = 24;     // wall surfaces per cell: thickness faces, caps and seam faces (measured max 22)
  const SEG_STRIDE = SEG_SLOTS * 4;
  const LR = 4;             // light samples per metre
  const CL = CS * LR;       // light samples per chunk side

  const S = { Arch, CEIL, CS, MAX_DIST, SEG_SLOTS, SEG_STRIDE, LR, CL };
  // Install hot-path dependencies first so consumers close over consts. Only
  // circular edges (such as the window's bake callbacks) need a deferred link.
  const parts = [
    '01-chunks', '02-deep-plan', '03-store', '04-window',
    '08-textures', '09-tone', '11-figures', '10-raycaster', '06-queries', '07-lighting',
  ];
  const links = parts.map((name) => {
    const install = window.Level0Parts && window.Level0Parts[name];
    if (typeof install !== 'function') throw new Error(`render.js: load ${name}.js first`);
    return install(S);
  });
  for (const link of links) if (link) link();

  const { CORE_W, CORE_H, DEG, R, setRotation, makeTarget, render, isSolid, supportAt, visible, focus, bakeStep,
    baked, setSeed, seed, killLamp, setPlanSource, edgeFor, invalidate, invalidateBake, refresh,
    refreshChunk, prefetch, prebakeStep, depthOf, getPlanVersion, ceilAt, floorAt, lampFieldAt,
    floorSlope, tiltedAt, segPush, overheadBlocked, propPush, segBlocks, hasSeg, visible3, chunk, renderPixels,
    probeRay, windowState, sampleMap, wFloor, getColFallbacks, windowDigest, windowParts,
    preStats, lightStats, winStats, isCached, isBaked, previewChunk, setRayReach, setFogReach,
    crumbMark, crumbErase, crumbClear, showCrumbs, figureSet, figureClear, figureSeen } = S;

  return {
    CEIL, EYE, CS, MW: CORE_W, MH: CORE_H, DEG, R, setRotation, makeTarget, render,
    isSolid, supportAt, visible, focus, bakeStep, baked, setSeed, seed, killLamp,
    setPlanSource, edgeFor, invalidate, invalidateBake, refresh, refreshChunk, prefetch, prebakeStep, depthOf, planVersion: () => getPlanVersion(),
    // Breadcrumbs on the carpet, one heap a cell: drawn by the floor shading, kept by world cell.
    crumbMark, crumbErase, crumbClear, showCrumbs,
    // People: bodies from shared/figure.js (Figure.place), traced after the world (11-figures.js);
    // figureSeen(id) counts the pixels of one drawn since it was last asked.
    figureSet, figureClear, figureSeen,
    figureAvailable:S.figureAvailable,
    ceilAt, floorAt, heightAt: (x, z, feetY) => ceilAt(x, z, feetY) - floorAt(x, z, feetY), lampFieldAt, floorSlope, tiltedAt, segPush, overheadBlocked, propPush, segBlocks,
    hasSeg, visible3,
    acousticPath:S.acousticPath, loadedSupport:S.loadedSupport, airLeg:S.airLeg,
    windowStorey: () => windowState.ws,
    // View distance in metres (8 to MAX_DIST): where rays stop, with the haze matched to it.
    setDrawDistance: (d) => { setRayReach(d); setFogReach(Math.min(MAX_DIST, Math.max(8, d))); },
    MAX_DIST,
    // For tools and tests: the generator's view of one chunk.
    chunkInfo: (cx, cz) => {
      const ch = chunk(cx, cz);
      return { solid: ch.solid, lamp: ch.lamp, vari: ch.vari, tint: ch.tint, ce: ch.ce,
        kind: ch.kind || (ch.core ? 'core' : ''), mood: ch.mood, fl: ch.fl, flGx: ch.flGx, flGz: ch.flGz,
        ceGx: ch.ceGx, ceGz: ch.ceGz, segN: ch.segN, seg: ch.seg, segLean: ch.segLean,
        boundedN: ch.boundedN || null, quantum: ch.quantum || null, baked: ch.baked, props: ch.props || null, open: ch.open };
    },
    renderPixels: (t, e, M, y0, y1, kf, lens) => renderPixels(t, e, M, y0, y1, kf, lens),
    probeRay,
    windowOrigin: () => [windowState.wox, windowState.woz],
    windowChunk: () => [windowState.wcx, windowState.wcz],
    lightAt: (x, z) => sampleMap(wFloor, x - windowState.wox, z - windowState.woz),
    colFallbacks: () => getColFallbacks(),
    windowDigest, windowParts,
    prewarmStats: () => ({ hit: preStats.hit, miss: preStats.miss }),
    lightStats: () => ({ camera: lightStats[0], inner: lightStats[1], outer: lightStats[2] }),
    windowStats: () => Object.assign({}, winStats),
    isCached, isBaked, previewChunk,
  };
})();
