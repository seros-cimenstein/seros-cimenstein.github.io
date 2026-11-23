/* Scene controls, panel wall slots and drawing specifications. */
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
    const dpad = $('dpad');
    const camOverlay = $('cam-overlay');
    const camMode = $('cam-mode');
    const camCounter = $('cam-counter');
    const camCaption = $('cam-caption');
    const camFlicker = $('cam-flicker');
    const camGrain = $('cam-grain');
    const roamBar = $('roam-bar');
    const roamHudBtn = $('roam-hud-toggle');
    const roamMuteBtn = $('roam-mute');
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

    // Clark's drawings: decorative SVGs at fixed world sizes, in wall gaps between slots.
    // file: level0/drawings/<file>.svg (px size of its viewBox); width and top are metres.
    const DECAL_SIZE = {
      map: [640, 430], 'wall-wasnt': [420, 300], rooms: [360, 300], arch: [420, 360],
      tally: [360, 200], loop: [400, 320], figure: [240, 360], 'mural-a': [800, 840], 'mural-b': [800, 840],
      // The eerie set (level0/drawings/eerie-manifest.json).
      'same-room': [600, 629], 'note-came-back': [560, 280], 'figure-tall': [400, 580],
      'eyes-lamp': [440, 330], 'measure': [720, 450], 'spiral': [440, 440], 'tally-wall': [560, 400],
      'calendar': [440, 340], 'plans-moving': [620, 320], 'deep-fin': [480, 160],
      'deep-exit': [480, 250], 'deep-where': [440, 280], 'loop-came-back': [420, 300],
      'map-again': [640, 430], 'string-1m': [340, 44], 'tag-q': [80, 110], 'tag-see': [170, 110],
      'margin-circle': [240, 150], 'margin-underline': [320, 40], 'margin-again': [220, 90],
      'margin-before': [380, 70], 'margin-q': [160, 120],
    };
    // Drawings for the generated level, by distance from the core, and their base widths (m).
    const DEEP_NEAR = ['deep-where', 'margin-q', 'deep-fin'];
    const DEEP_FAR = ['deep-fin', 'deep-exit', 'deep-where', 'deep-where', 'spiral', 'deep-fin'];
    const ROAM_FILES = ['spiral', 'note-came-back'];
    const DEEP_W = {
      'deep-where': 1.32, 'deep-fin': 1.44, 'deep-exit': 1.44, 'margin-q': 0.48, spiral: 1.32,
      'note-came-back': 1.68,
    };
    // Pieces that only download when the camera comes within 22 m (the rest load with Walk mode).
    const LAZY = new Set(['measure', 'spiral', 'tally-wall', 'calendar', 'plans-moving', 'deep-exit', 'margin-again', 'margin-before']);
    const DECALS = [
      { file: 'map', face: 'N', wall: 2, c: 3.1, width: 2.0, top: 2.25 },
      { file: 'wall-wasnt', face: 'N', wall: 2, c: 8.85, width: 1.25, top: 1.95 },
      { file: 'rooms', face: 'N', wall: 6, c: 15.3, width: 1.05, top: 1.95 },
      { file: 'arch', face: 'N', wall: 6, c: 20.4, width: 1.3, top: 2.25 },
      { file: 'tally', face: 'N', wall: 6, c: 25.4, width: 0.95, top: 1.0 },
      { file: 'loop', face: 'N', wall: 6, c: 33.6, width: 1.2, top: 2.15 },
      { file: 'figure', face: 'N', wall: 6, c: 38.8, width: 0.7, top: 1.8 },
      { file: 'wall-wasnt', face: 'S', wall: 10, c: 23, width: 1.15, top: 2.0 },
      { file: 'tally', face: 'S', wall: 10, c: 31, width: 0.9, top: 0.9 },
      { file: 'arch', face: 'S', wall: 10, c: 36.2, width: 1.2, top: 2.15 },
      { file: 'loop', face: 'N', wall: 18, c: 37.4, width: 1.15, top: 2.1 },
      { file: 'rooms', face: 'N', wall: 18, c: 30.3, width: 1.0, top: 1.9 },
      { file: 'tally', face: 'N', wall: 18, c: 22, width: 0.9, top: 1.0 },
      { file: 'figure', face: 'S', wall: 23, c: 33, width: 0.8, top: 1.95 },
      { file: 'arch', face: 'S', wall: 22, c: 25, width: 1.2, top: 2.15 },
      { file: 'mural-a', face: 'W', wall: 6, c: 11.3, width: 2.2, top: 2.45 },
      { file: 'mural-b', face: 'W', wall: 6, c: 16.3, width: 2.2, top: 2.45 },
      { file: 'wall-wasnt', face: 'E', wall: 10, c: 12, width: 1.15, top: 1.95 },
      { file: 'tally', face: 'E', wall: 10, c: 15.6, width: 0.9, top: 1.0 },
      // The eerie set. Room 0: two quiet margin notes by the west doorway, nothing near the CV.
      { file: 'margin-before', face: 'W', wall: 2, c: 6.75, width: 1.14, top: 2.3 },
      { file: 'margin-q', face: 'W', wall: 2, c: 8.6, width: 0.42, top: 1.45 },
      // Corridor A: an evidence board. Red strings run from one paper to the next (their ends
      // and pins tuck behind the papers), with tags hanging off them; margins beside drawings.
      { file: 'string-1m', face: 'S', wall: 10, c: 17.8, width: 4.4, height: 0.13, top: 1.565, tilt: -7 },
      { file: 'tag-q', face: 'S', wall: 10, c: 17.55, width: 0.24, top: 1.5 },
      { file: 'string-1m', face: 'N', wall: 6, c: 20.4, width: 4.2, height: 0.13, top: 1.665, tilt: 8 },
      { file: 'margin-circle', face: 'N', wall: 6, c: 26.4, width: 0.6, top: 1.95 },
      { file: 'margin-again', face: 'S', wall: 10, c: 35.15, width: 0.62, top: 2.35 },
      { file: 'eyes-lamp', face: 'S', wall: 10, c: 31.5, width: 1.3, top: 2.55 },      // under the dead lamp at (31, 7)
      { file: 'calendar', face: 'W', wall: 27, c: 3, width: 1.2, top: 2.05 },        // the alcove, a side room
      { file: 'plans-moving', face: 'N', wall: 6, c: 44.2, width: 1.8, top: 2.1 },
      { file: 'spiral', face: 'E', wall: 46, c: 14, width: 1.3, top: 2.15 },        // the connector
      // Corridor B, deeper into the tour: the big walls.
      { file: 'eyes-lamp', face: 'N', wall: 18, c: 13.5, width: 1.32, top: 2.55 },   // under the dead lamp at (13, 19)
      { file: 'figure-tall', face: 'S', wall: 22, c: 13.5, width: 1.56, top: 2.57 },    // too tall: up to the ceiling
      { file: 'same-room', face: 'N', wall: 18, c: 17.6, width: 1.8, top: 2.5 },
      { file: 'measure', face: 'S', wall: 22, c: 17, width: 2.16, top: 2.28 },
      { file: 'tally-wall', face: 'S', wall: 22, c: 21.2, width: 1.68, top: 1.6 },
      { file: 'margin-underline', face: 'N', wall: 18, c: 30.3, width: 0.96, top: 1.02 },
      { file: 'string-1m', face: 'N', wall: 18, c: 30.3, width: 6.8, height: 0.13, top: 1.515, tilt: 3 },
      { file: 'tag-q', face: 'N', wall: 18, c: 29.2, width: 0.24, top: 1.42 },
      // Corridor C, at the loop seam back into Room 0.
      { file: 'note-came-back', face: 'E', wall: 10, c: 16.95, width: 1.6, top: 2.05 },
    ];
    // After the loop: these replace the originals, only while out of view.
    DECALS[0].after = 'map-again';
    DECALS[1].after = 'loop-came-back';

    Object.assign(S, {
      status, spacer, where, modeBtn, perfOut, autoBtn, resetBtn, rchip, detOuts, sliders, outputs, panels,
      roamBtns, dpad, camOverlay, camMode, camCounter, camCaption, camFlicker, camGrain, roamBar, roamHudBtn,
      roamMuteBtn, tapeHud, tapeToggle, tapePanel, tapeStatus, tapeRegion, tapeReading, tapeReturn, tapeA,
      tapeB, tapeRecord, plateCells, chipCells, motionQuery, reducedMotion, saveData, coarse, bench, DEG,
      clamp, wrap, smooth, lerp, lerpAngle, FACE, SLOTS, DECAL_SIZE, DEEP_NEAR, DEEP_FAR, ROAM_FILES, DEEP_W,
      LAZY, DECALS,
    });
  }
  (win.WorldParts || (win.WorldParts = {}))['02-panels'] = install;
})(window);
