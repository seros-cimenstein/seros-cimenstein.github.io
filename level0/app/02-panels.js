/* Scene controls and panel wall slots. */
'use strict';
(function (win) {
  function install(S) {
    const { L, $ } = S;

    const status = $('scene-status');
    const spacer = $('walk-space');
    const where = $('where');
    const modeBtn = $('mode-toggle');
    const perfOut = $('scene-perf');
    const autoBtn = $('scene-auto');
    const resetBtn = $('scene-reset');
    const rchip = $('rchip');
    const cells = Array.from(document.querySelectorAll('[data-m]'));
    const detOuts = Array.from(document.querySelectorAll('.m-det'));
    const sliders = { yaw: $('rot-yaw'), pitch: $('rot-pitch'), roll: $('rot-roll') };
    const outputs = { yaw: $('rot-yaw-out'), pitch: $('rot-pitch-out'), roll: $('rot-roll-out') };
    const panels = Array.from(document.querySelectorAll('[data-panel]'));
    const roamBtns = Array.from(document.querySelectorAll('[data-roam]'));
    const touchPad = $('touch-pad');
    const camOverlay = $('cam-overlay');
    const camMode = $('cam-mode');
    const camCounter = $('cam-counter');
    const camCaption = $('cam-caption');
    const camFlicker = $('cam-flicker');
    const camGrain = $('cam-grain');
    const roamBar = $('roam-bar');
    const roamHudBtn = $('roam-hud-toggle');
    const roamMuteBtn = $('roam-mute');
    const roamVhsBtn = $('roam-vhs');
    const tapeHud = $('field-recorder');
    const tapeToggle = $('tape-toggle');
    const tapePanel = $('tape-panel');
    const tapeStatus = $('tape-status');
    const tapeRegion = $('tape-region');
    const tapeReading = $('tape-reading');
    const tapeReturn = $('tape-return');
    const tapeA = $('tape-a');
    const tapeB = $('tape-b');
    const tapeRecord = $('tape-record');
    const plateCells = cells.filter((c) => !c.closest('#rchip'));
    const chipCells = cells.filter((c) => c.closest('#rchip'));

    const motionQuery = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    const reducedMotion = () => !!(motionQuery && motionQuery.matches);
    const saveData = !!(navigator.connection && navigator.connection.saveData);
    const coarse = window.matchMedia ? matchMedia('(pointer: coarse)').matches : false;
    // Test tools load the page with ?bench to get window.__l0 (see "Bench hook" below).
    const bench = new URLSearchParams(location.search).has('bench');

    const DEG = L.DEG;
    const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
    const wrap = (a) => ((a + 180) % 360 + 360) % 360 - 180;
    const smooth = (t) => t * t * (3 - 2 * t);
    const lerp = (a, b, t) => a + (b - a) * t;
    const lerpAngle = (a, b, t) => a + wrap(b - a) * t;

    /* ---------- Where each panel hangs ---------- */
    // face: which wall the panel is on, seen from the corridor. wall: the wall plane
    // coordinate (z for N/S, x for W/E). c: position of the panel centre along the wall.
    const FACE = {
      N: { yaw: 180, n: [0, 1], r: [-1, 0] },
      S: { yaw: 0, n: [0, -1], r: [1, 0] },
      W: { yaw: -90, n: [1, 0], r: [0, 1] },
      E: { yaw: 90, n: [-1, 0], r: [0, -1] },
    };
    // dmax: how far back the camera can stand (room depth); maxW: wall space for the panel.
    const SLOTS = {
      plaque: [{ face: 'N', wall: 2, c: 6, dmax: 5.5, maxW: 3.4, room: 'Room 0' }],
      memo: [{ face: 'E', wall: 10, c: 3.6, dmax: 5.5, maxW: 2.8, room: 'Room 0' }],
      matrix: [{ face: 'S', wall: 10, c: 3.8, dmax: 5, maxW: 3, room: 'Room 0 · Matrix' }],
      workhead: [{ face: 'N', wall: 6, c: 12.8, room: 'Room 1 · Work' }],
      project: [
        { face: 'S', wall: 10, c: 15.2 }, { face: 'N', wall: 6, c: 17.8 }, { face: 'S', wall: 10, c: 20.4 },
        { face: 'N', wall: 6, c: 23 }, { face: 'S', wall: 10, c: 25.6 }, { face: 'S', wall: 10, c: 28.4 },
        { face: 'N', wall: 6, c: 31 }, { face: 'S', wall: 10, c: 33.6 }, { face: 'N', wall: 6, c: 36.2 },
        { face: 'S', wall: 10, c: 38.8 }, { face: 'N', wall: 6, c: 41.4 }, { face: 'E', wall: 46, c: 7.8, dmax: 5 },
      ],
      profilehead: [{ face: 'N', wall: 18, c: 40.4, room: 'Room 2 · Profile' }],
      pinned: [
        { face: 'S', wall: 22, c: 37.6, room: 'Room 2 · Profile' }, { face: 'N', wall: 18, c: 34.4, room: 'Room 2 · Profile' },
        { face: 'S', wall: 22, c: 29.4, room: 'Room 2 · Profile' }, { face: 'N', wall: 18, c: 26.2, room: 'Room 2 · Profile' },
      ],
      contact: [{ face: 'W', wall: 6, c: 20, dmax: 5, maxW: 3, room: 'Room 3 · Contact' }],
      footer: [{ face: 'W', wall: 6, c: 13.8, room: 'Room 0?' }],
    };

    Object.assign(S, {
      status, spacer, where, modeBtn, perfOut, autoBtn, resetBtn, rchip, detOuts, sliders, outputs, panels,
      roamBtns, touchPad, camOverlay, camMode, camCounter, camCaption, camFlicker, camGrain, roamBar, roamHudBtn,
      roamMuteBtn, roamVhsBtn, tapeHud, tapeToggle, tapePanel, tapeStatus, tapeRegion, tapeReading, tapeReturn, tapeA,
      tapeB, tapeRecord, plateCells, chipCells, motionQuery, reducedMotion, saveData, coarse, bench, DEG,
      clamp, wrap, smooth, lerp, lerpAngle, FACE, SLOTS,
    });
  }
  (win.WorldParts || (win.WorldParts = {}))['02-panels'] = install;
})(window);
