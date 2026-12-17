'use strict';

// Generates the surface textures from a seeded RNG and samples the window light maps.
(function (root) {
  function install(S) {
    const { LR, rng, WL } = S;

    /* ---------- Procedural textures (generated once, a few KB) ---------- */
    const rand = rng(0x5eed1234);
    function makeTexture(size, base, shade) {
      const tex = new Float32Array(size * size * 3);
      let sum = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const m = shade(x, y);
          const i = (y * size + x) * 3;
          tex[i] = base[0] * m; tex[i + 1] = base[1] * m; tex[i + 2] = base[2] * m;
          sum += m;
        }
      }
      const mean = sum / (size * size);
      return { tex, size, mask: size - 1, mean: [base[0] * mean, base[1] * mean, base[2] * mean] };
    }

    // Wallpaper: 64 texels per 0.5 m. Pinstripes with a faint stacked chevron between them.
    const fibre = new Float32Array(64);
    for (let i = 0; i < 64; i++) fibre[i] = rand();
    const WALL = makeTexture(64, [0.86, 0.74, 0.40], (x, y) => {
      let m = 0.97 + 0.035 * fibre[x] + 0.02 * rand();
      if (x === 0 || x === 1) m *= 0.84;
      else if (x === 2 || x === 63) m *= 0.93;
      else if (x === 32) m *= 0.95;
      const cx = x < 32 ? 16 : 48;
      const ly = (y + (x < 32 ? 0 : 16)) & 31;
      const dx = Math.abs(x - cx);
      if (ly >= 10 && ly <= 16 && (dx === ly - 10 || dx === ly - 11)) m *= 0.955;
      return m;
    });

    // Carpet: 32 texels per 0.5 m, mottled loop pile.
    const pile = new Float32Array(32 * 32);
    for (let i = 0; i < pile.length; i++) pile[i] = rand();
    const CARPET = makeTexture(32, [0.6, 0.48, 0.25], (x, y) => {
      const n = pile[y * 32 + x] * 0.5 +
        (pile[y * 32 + ((x + 1) & 31)] + pile[((y + 1) & 31) * 32 + x] + pile[y * 32 + ((x + 31) & 31)]) / 6;
      return 0.8 + 0.34 * n;
    });

    // Ceiling: 32 texels per 0.5 m acoustic tile with a metal T-bar on two edges.
    const CEILING = makeTexture(32, [0.82, 0.79, 0.67], (x, y) => {
      if (x === 0 || y === 0) return 0.62;
      if (x === 1 || y === 1) return 0.8;
      return rand() < 0.07 ? 0.86 : 0.97 + 0.03 * rand();
    });

    // Low-frequency damp/stain noise, tiles every 8 m (so it also tiles across 16 m chunks).
    const STAIN_N = 64;
    const stain = new Float32Array(STAIN_N * STAIN_N);
    (function () {
      const g = 8;
      const grid = new Float32Array(g * g);
      for (let i = 0; i < grid.length; i++) grid[i] = rand();
      const fine = new Float32Array(16 * 16);
      for (let i = 0; i < fine.length; i++) fine[i] = rand();
      const smooth = (t) => t * t * (3 - 2 * t);
      const sample = (arr, n, u, v) => {
        const x0 = Math.floor(u), y0 = Math.floor(v);
        const fx = smooth(u - x0), fy = smooth(v - y0);
        const a = arr[(y0 % n) * n + (x0 % n)], b = arr[(y0 % n) * n + ((x0 + 1) % n)];
        const c = arr[((y0 + 1) % n) * n + (x0 % n)], d = arr[((y0 + 1) % n) * n + ((x0 + 1) % n)];
        return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
      };
      for (let y = 0; y < STAIN_N; y++) {
        for (let x = 0; x < STAIN_N; x++) {
          const n = 0.7 * sample(grid, g, x / 8, y / 8) + 0.3 * sample(fine, 16, x / 4, y / 4);
          stain[y * STAIN_N + x] = Math.min(1, Math.max(0, (n - 0.25) * 1.6));
        }
      }
    })();

    function sampleMap(map, x, z) {
      let gx = x * LR - 0.5, gz = z * LR - 0.5;
      if (gx < 0) gx = 0; else if (gx > WL - 1.001) gx = WL - 1.001;
      if (gz < 0) gz = 0; else if (gz > WL - 1.001) gz = WL - 1.001;
      const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, k = j * WL + i;
      const a = map[k], b = map[k + 1], c = map[k + WL], d = map[k + WL + 1];
      return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
    }

    Object.assign(S, { WALL, CARPET, CEILING, STAIN_N, stain, sampleMap });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['08-textures'] = install;
})(window);
