/* The page as a building. Native scroll walks a camera through the Level 0 floor plan;
 * every content panel (real HTML) hangs on a wall and is projected with the same camera
 * matrix and focal length the ray caster uses.
 *
 * Modes (chosen by the inline script in index.html, switchable with the Walk/Still button):
 *   world: fixed full-screen canvas, panels projected with matrix3d, scroll = walking.
 *   still: normal page flow over the canvas; one still render of the section in view.
 * Rendering only happens on scroll/input: a low-resolution frame while moving, then a
 * full-resolution still in short slices. Nothing runs while idle.
 */
'use strict';

// index.html waits for this promise before it judges whether the start failed.
window.Level0Started = (async function () {
  const root = document.documentElement;
  if (!root.classList.contains('world') && !root.classList.contains('still')) return;

  const L = window.Level0;
  const Gait = window.Gait, Body = window.Body;
  const canvas = document.getElementById('scene');
  const ctx = L && canvas && canvas.getContext && canvas.getContext('2d', { alpha: false });
  if (!ctx || !Gait || !Body || typeof ImageData === 'undefined') { root.classList.remove('world', 'still'); return; }

  const $ = (id) => document.getElementById(id);
  // Installers initialize these shared fields in the original order.
  const state = {
    noteDraw: null,   // ?bench profiler: records the moving frame's render+paint cost
    inWorld2: false,  // beyond the switch in the collar
    looped: undefined, view: undefined, stops: undefined, segs: undefined,
    mode: undefined, stillStop: undefined, lastScrollY: undefined, dwellStop: undefined,
    roam: undefined, blend: undefined, decals: undefined, matrixShown: undefined,
    noclip: undefined, fast: undefined, fastCanvas: undefined, visible: undefined,
    baked: undefined, stale: undefined, raf: undefined, stillJob: undefined,
    stillScan: undefined, lastField: undefined, stepsAtStop: undefined, grainBuilt: undefined,
    resizing: undefined,
  };
  const S = { root, L, Gait, Body, canvas, ctx, $, st: state };
  const parts = window.WorldParts;
  const links = [];
  for (const name of [
    '01-collar', '02-panels', '03-paths', '04-camera', '05-projection', '06-hud',
    '07-frames', '08-modes', '09-roam', '10-input', '11-bench', '12-settings', '13-trail', '14-sketch', '16-people',
  ]) {
    const install = parts && parts[name];
    if (typeof install !== 'function') throw new Error('world.js: load ' + name + '.js first');
    const link = install(S);
    if (link) links.push(link);
  }
  for (const link of links) link();

  const {
    status, where, modeBtn, rchip, roamBtns, layout, stopScroll, computeCamera, buildDecals, activateDecals,
    projectPanels, syncHud, resizeTarget, pumpBake, scanStill, syncModeBtn, syncSeed, anchorPanel,
  } = S;

  /* ---------- Start ---------- */
  await S.restoreWorldCheckpoint(S.L.seed());
  try { localStorage.removeItem('level0-mode'); } catch (e) { /* private mode */ }
  document.querySelectorAll('[data-scene-ui]').forEach((el) => { el.hidden = false; });
  rchip.hidden = false;
  for (const b of roamBtns) b.hidden = false;
  syncSeed();
  where.hidden = false;
  modeBtn.hidden = false;
  status.textContent = 'Preparing the room…';
  status.dataset.kind = 'preparing';
  status.hidden = false;
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  layout();
  buildDecals();
  if (state.mode === 'world') {
    const sel = anchorPanel[location.hash];
    const p = sel && document.querySelector(sel);
    const st = p && state.stops.find((s) => s.panel === p);
    window.scrollTo(0, st ? stopScroll(st) : 0);
  } else {
    state.stillStop = state.stops[0];
    scanStill();
  }
  if (state.mode === 'world') activateDecals();
  syncModeBtn();
  computeCamera();
  projectPanels();
  syncHud();
  root.classList.add('scene-ready');
  resizeTarget();
  if (S.benchAPI) window.__l0 = S.benchAPI;

  pumpBake();
})();
