'use strict';

// Builds tone, tint and fog tables.
(function (root) {
  function install(S) {
    const { MAX_DIST } = S;

    /* ---------- Tone curve ---------- */
    const TONE = new Uint8ClampedArray(1024);
    for (let i = 0; i < 1024; i++) {
      const x = i / 256;
      TONE[i] = 255 * Math.pow(1 - Math.exp(-1.9 * x), 0.92);
    }
    const FOG = [0.17, 0.14, 0.065];
    const LAMP_TINT = [1.0, 0.985, 0.9];
    const DIM_LAMP = 0.35;
    const TINT_LUT = [
      [1.0, 0.985, 0.9, 0.17, 0.14, 0.065],
      [1.0, 0.985, 0.9, 0.03, 0.026, 0.018],
    ];
    const FOG_RES = 32; // LUT entries per metre
    const FOG_N = MAX_DIST * FOG_RES + 1;
    const FOG_LUT = new Float32Array(FOG_N);
    for (let i = 0; i < FOG_N; i++) FOG_LUT[i] = Math.exp(-(i / FOG_RES) * 0.055);
    // Texture offsets carried by the classical carpet and ceiling variants.
    const VAR_CARPET = [0.21, 0.37];
    const VAR_CEIL = [0.25, 0.17];

    Object.assign(S, { TONE, FOG, LAMP_TINT, DIM_LAMP, TINT_LUT, FOG_RES, FOG_N, FOG_LUT,
      VAR_CARPET, VAR_CEIL });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['09-tone'] = install;
})(window);
