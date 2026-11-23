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
    '01-chunks', '02-deep-plan', '03-store', '04-window', '05-furniture',
    '08-textures', '09-tone', '10-raycaster', '06-queries', '07-lighting',
  ];
  const links = parts.map((name) => {
    const install = window.Level0Parts && window.Level0Parts[name];
    if (typeof install !== 'function') throw new Error(`render.js: load ${name}.js first`);
    return install(S);
  });
  for (const link of links) if (link) link();

  const { CORE_W, CORE_H, DEG, R, setRotation, makeTarget, render, isSolid, visible, focus, bakeStep,
    baked, setSeed, seed, killLamp, setPlanSource, edgeFor, invalidate, invalidateBake, refresh,
    refreshChunk, prefetch, prebakeStep, depthOf, getPlanVersion, ceilAt, floorAt, lampFieldAt,
    floorSlope, tiltedAt, segPush, segBlocks, deadEndAt, hasSeg, visible3, chunk, renderPixels,
    probeRay, windowState, windowProps, sampleMap, wFloor, getColFallbacks, windowDigest, windowParts,
    preStats, lightStats, winStats, isCached, isBaked, previewChunk } = S;

  return {
    CEIL, EYE, CS, MW: CORE_W, MH: CORE_H, DEG, R, setRotation, makeTarget, render,
    isSolid, visible, focus, bakeStep, baked, setSeed, seed, killLamp,
    setPlanSource, edgeFor, invalidate, invalidateBake, refresh, refreshChunk, prefetch, prebakeStep, depthOf, planVersion: () => getPlanVersion(),
    ceilAt, floorAt, heightAt: (x, z) => ceilAt(x, z) - floorAt(x, z), lampFieldAt, floorSlope, tiltedAt, segPush, segBlocks,
    deadEndAt,
    hasSeg, visible3,
    // For tools and tests: the generator's view of one chunk. kind, op, opAt, opDir, opRect
    // and band are diagnostics (local cell coordinates); opAt/opRect/band mark the error and
    // the corridor, for evidence captures and README numbers.
    chunkInfo: (cx, cz) => { const ch = chunk(cx, cz); return { solid: ch.solid, lamp: ch.lamp, vari: ch.vari, tint: ch.tint, uv: ch.uv, ce: ch.ce, dark: ch.dark, kind: ch.kind || (ch.core ? 'core' : ''), zone: ch.zone || '', op: ch.op || '', mood: ch.mood, fl: ch.fl, flGx: ch.flGx, flGz: ch.flGz, ceGx: ch.ceGx, ceGz: ch.ceGz, segN: ch.segN, seg: ch.seg, segLean: ch.segLean, segMat: ch.segMat || null, boundedN: ch.boundedN || null, opAt: ch.opAt || null, opDir: ch.opDir || null, opRect: ch.opRect || null, band: ch.band || null, bandNS: ch.bandNS || null, corridor: ch.corridor || '', opEntry: ch.opEntry || null, lean: ch.lean || null, bounded: ch.bounded || null, ill: ch.ill || null, props: ch.props || null, quantum: ch.quantum || null, baked: ch.baked }; },
    renderPixels: (t, e, M, y0, y1, kf, lens) => renderPixels(t, e, M, y0, y1, kf, lens),
    probeRay,
    windowOrigin: () => [windowState.wox, windowState.woz],
    windowChunk: () => [windowState.wcx, windowState.wcz],
    // Test-only furniture views: how many boxes this window carries, their material
    // histogram, and the baked floor light at a world point (for "never unlit" checks).
    windowProps,
    lightAt: (x, z) => sampleMap(wFloor, x - windowState.wox, z - windowState.woz),
    colFallbacks: () => getColFallbacks(),
    windowDigest, windowParts,
    prewarmStats: () => ({ hit: preStats.hit, miss: preStats.miss }),
    lightStats: () => ({ camera: lightStats[0], inner: lightStats[1], outer: lightStats[2] }),
    windowStats: () => Object.assign({}, winStats),
    isCached, isBaked, previewChunk,
  };
})();
