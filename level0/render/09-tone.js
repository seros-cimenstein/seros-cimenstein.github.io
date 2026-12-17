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
    const DEEP_DIM_LAMP = 0.45;
    // Palette keys from finishOf: 0 is the protected tour, 1 and 2 the same warm finish
    // with different distance haze. Local exposure is set by the bake, not by fog.
    const TINT_LUT = [
      [1.0, 0.985, 0.9, 0.17, 0.14, 0.065],
      [1.03, 0.975, 0.925, 0.13, 0.106, 0.047],
      [1.03, 0.975, 0.925, 0.18, 0.148, 0.068],
    ];
    // Full-member rooms use key 2 + finish index. Other rooms keep their depth haze.
    for (const { light } of S.Arch.BIOMES.slice(1)) {
      TINT_LUT.push(light.lamp ? [...light.lamp, ...light.fog] : TINT_LUT[2].slice());
    }
    const FOG_RES = 32; // LUT entries per metre
    const FOG_N = MAX_DIST * FOG_RES + 1;
    const FOG_LUT = new Float32Array(FOG_N);
    // Rays stop at the view distance d (at most MAX_DIST); the haze thickens to match, so the
    // cut-off is as far into the fog at 18 m as it is at 36 m.
    function setFogReach(d) {
      const k = 0.055 * MAX_DIST / d;
      for (let i = 0; i < FOG_N; i++) FOG_LUT[i] = Math.exp(-(i / FOG_RES) * k);
    }
    setFogReach(MAX_DIST);
    // Texture offsets carried by the classical carpet and ceiling variants.
    const VAR_CARPET = [0.21, 0.37];
    const VAR_CEIL = [0.25, 0.17];

    Object.assign(S, { TONE, FOG, LAMP_TINT, DIM_LAMP, DEEP_DIM_LAMP, TINT_LUT, FOG_RES, FOG_N, FOG_LUT,
      VAR_CARPET, VAR_CEIL, setFogReach });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['09-tone'] = install;
})(window);
