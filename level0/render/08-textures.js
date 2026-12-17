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

    // Wing finishes have their own stream: adding a material must not move a
    // single fleck of the original carpet or any of the light-map stains.
    const grain = rng(0x6a319a34);
    const fleck = rng(0x17ba9e);
    const textures = {
      wallpaper: WALL, carpet: CARPET, tile: CEILING,
      'ivory-cloth': makeTexture(64, [0.95, 0.92, 0.83], (x, y) => {
        // Ivory cloth: paired pinstripes, a broad satin band and cross threads.
        const u = x & 31;
        return (u === 0 || u === 3 ? 0.83 : u < 12 ? 0.94 : 1) + 0.038 * grain() - 0.025 * (y & 1);
      }),
      'peach-plaster': makeTexture(64, [1, 0.54, 0.39], (x, y) =>
        0.83 + 0.15 * stain[y * 64 + x] + 0.14 * grain() - (grain() < 0.08 ? 0.16 : 0)),
      'cream-sheet': makeTexture(64, [.94,.87,.69], (x,y) =>
        .92 + .06 * stain[y*64+x] + .06 * fleck() - (x % 32 === 0 ? .035 : 0)),

      'plum-tile': carpet([0.49, 0.235, 0.41], (x, y) => {
        // Half-metre tiles, quarter-turned so adjacent ribs catch light differently.
        const across = (x ^ y) & 8, u = (across ? x : y) & 7;
        return (across ? 1.03 : 0.89) + 0.08 * grain() - (u === 0 ? 0.17 : (u & 1) * 0.09);
      }, (x, y) => 0.18 * (grain() - 0.5) + (((((x ^ y) & 32) ? x : y) & 3) < 2 ? 0.105 : -0.105)),
      'teal-twill': carpet([0.225, 0.465, 0.43], (x, y) => {
        // Broken lozenges woven over alternating runs of diagonal twill.
        const a = (x + y) & 15, b = (x - y) & 15;
        return 0.93 + 0.1 * grain() + (a === 0 || b === 0 ? -0.21 : a === 2 || b === 2 ? 0.13 : 0);
      }, (x, y) => 0.21 * (grain() - 0.5) + (((x + (x & 8 ? y : -y)) & 3) === 0 ? -0.135 : 0.045)),
      // Grey-green sheet with restrained weld seams and embedded pale chips.
      'greygreen-sheet': carpet([.43,.51,.445], (x,y) => .9 + .12*fleck() - (x === 0 ? .11 : 0)
        + .06*stain[y*128+x*2], () => {
          const p = fleck();
          return p < .045 ? .32 : p > .94 ? -.24 : (p-.5)*.055;
        }),
    };

    // Separate the two-metre pattern from the close pile, so fine threads
    // fade out before the nap changes and woven bands at walking distance.
    function carpet(base, pattern, thread) {
      const rug = makeTexture(32, base, pattern);
      rug.thread = new Float32Array(128 * 128);
      for (let i = 0; i < rug.thread.length; i++) rug.thread[i] = thread(i & 127, i >> 7);
      return rug;
    }

    // Independent streams keep every other material stable when a pattern changes.
    const black = rng(0xb10e0000), navy = rng(0xb10e0001), white = rng(0xb10e0002), taupe = rng(0xb10e0003);
    textures['black-panel'] = makeTexture(64, [0.07, 0.065, 0.07], x =>
      x < 5 ? 4.5 : x === 5 ? 0.5 : 0.95 + 0.07 * black());
    textures['navy-panel'] = makeTexture(64, [0.07, 0.10, 0.20], x =>
      x < 4 ? 1 : x === 4 ? 0.6 : 0.94 + 0.08 * navy());
    // A metal mullion, not a brighter shade of the blue panel.
    const panel = textures['navy-panel'];
    for (let c = 0; c < 3; c++) {
      const metal = [0.42, 0.40, 0.38][c];
      panel.mean[c] += (metal - panel.tex[c]) / 16;
      for (let i = c; i < panel.tex.length; i += 3) if ((i / 3 & 63) < 4) panel.tex[i] = metal;
    }
    textures['white-paint'] = makeTexture(64, [0.90, 0.90, 0.88], (x, y) =>
      0.97 + 0.04 * white() - 0.015 * (y & 1));
    textures['taupe-paint'] = makeTexture(64, [0.58, 0.53, 0.47], () => 0.96 + 0.05 * taupe());
    const cream = rng(0xb10e0004), tiles = Array.from({ length: 16 }, () => cream() < 0.06);
    textures['cream-tile'] = makeTexture(64, [0.86, 0.82, 0.70], (x, y) => {
      if ((x & 15) < 2 || (y & 15) < 2) return 0.63;
      return tiles[(y >> 4) * 4 + (x >> 4)] ? 0.92 : 0.97 + 0.05 * cream();
    });

    const vein = rng(0xb10e0005), runner = rng(0xb10e0006);
    textures['red-vein'] = carpet([0.65, 0.065, 0.075], (x, y) =>
      ((x + y) & 15) === 0 || ((x - y * 2) & 31) === 3 ? 0.45 : 0.95 + 0.1 * vein(),
      () => 0.2 * (vein() - 0.5));
    textures['pale-runner'] = carpet([0.66, 0.64, 0.58], (x, y) =>
      ((x + y) & 7) === 0 || ((x - y) & 7) === 0 ? 0.82 : 0.96 + 0.07 * runner(),
      () => 0.16 * (runner() - 0.5));
    const plank = rng(0xb10e0007), boards = Array.from({ length: 16 }, () => 0.80 + 0.40 * plank());
    const ends = boards.map(() => plank() * 16 | 0);
    textures['dark-plank'] = carpet([0.15, 0.105, 0.076], (x, y) => {
      const i = x >> 2, u = (y + ends[i]) & 15;
      return boards[2*i + (((y + ends[i]) >> 4) & 1)] * (!(x & 3) || !u ? 0.86 : 1);
    }, (x, y) => !(x & 15) || !((y + ends[x >> 4]*4) & 63) ? -0.6 : 0.035 * (plank() - 0.5));
    const pale = rng(0xb10e0008), plaster = rng(0xb10e0009);
    textures['pale-tile'] = carpet([0.74, 0.73, 0.68], (x, y) =>
      (x & 7) === 0 || (y & 7) === 0 ? 0.78 : 0.97 + 0.04 * pale(),
      () => 0.05 * (pale() - 0.5));
    textures.plaster = makeTexture(32, [0.90, 0.89, 0.86], () => 0.97 + 0.03 * plaster());

    const brick = rng(0xb10e000a), render = rng(0xb10e000b), concrete = rng(0xb10e000c), soffit = rng(0xb10e000d);
    const bricks = Array.from({ length: 16 }, () => 0.88 + 0.2 * brick());
    textures.brick = makeTexture(64, [0.50, 0.20, 0.14], (x, y) => {
      const u = (x + ((y & 8) << 1)) & 63; // half a brick on alternate courses
      return !(u & 31) || !(y & 7) ? 1.8 : bricks[(y >> 3) * 2 + (u >> 5)];
    });
    textures['pale-render'] = makeTexture(64, [0.74, 0.72, 0.66], (x, y) =>
      0.95 + 0.06 * render() + 0.05 * stain[y * 64 + x]);
    textures.concrete = carpet([0.42, 0.42, 0.41], (x, y) =>
      !x || !y ? 0.8 : 0.9 + 0.1 * concrete() + 0.08 * stain[y * 128 + x * 2],
      () => 0.08 * (concrete() - 0.5));
    textures.soffit = makeTexture(32, [0.20, 0.20, 0.21], () => 0.95 + 0.06 * soffit());

    const steel = rng(0xb10e000e), stripe = rng(0xb10e000f), roof = rng(0xb10e0010);
    textures['steel-panel'] = makeTexture(64, [0.50, 0.52, 0.54], (x, y) => {
      if (x < 4) return x < 2 ? 0.4 : 1.14;
      if ((x === 5 || x === 60) && (y & 31) === 4) return 0.6;
      return 0.98 + 0.04 * steel();
    });
    textures['green-stripe'] = carpet([0.20, 0.42, 0.26], (x, y) =>
      ((y & 15) < 8 ? 1.22 : 0.9) + 0.06 * stripe(), () => 0.12 * (stripe() - 0.5));
    textures['open-roof'] = makeTexture(32, [0.07, 0.07, 0.075], (x, y) => {
      if (y >= 20 && y <= 22) return [2.2, 4.3, 1.6][y - 20];
      if (y === 23 || y === 24) return 0.14;
      const u = x & 15;
      if (u < 2) return u ? 1.6 : 2.5;
      return u < 4 ? 0.12 : 0.52 + 0.04 * roof();
    });

    const mosaic = rng(0xb10e0011), glaze = rng(0xb10e0012), paint = rng(0xb10e0013), stone = rng(0xb10e0014);
    const squares = Array.from({ length: 8 * 8 }, () => glaze() < 0.15 ? 1.55 : 0.82 + 0.24 * glaze());
    textures.mosaic = carpet([0.45, 0.70, 0.82], () => mosaic() < 0.18 ? 1.35 : 0.95 + 0.08 * mosaic(),
      (x, y) => !(x & 3) || !(y & 3) ? -0.24 : 0.08);
    textures['mosaic-wall'] = makeTexture(64, [0.45, 0.70, 0.82], (x, y) =>
      !(x & 7) || !(y & 7) ? 0.54 : squares[(y >> 3) * 8 + (x >> 3)]);
    textures['gallery-white'] = makeTexture(64, [0.93, 0.92, 0.92], () => 0.97 + 0.03 * paint());
    textures.terrazzo = carpet([0.80, 0.78, 0.76], () => 0.95 + 0.05 * stone(), () => {
      const p = stone();
      return p < 0.05 ? 0.25 : p < 0.10 ? -0.2 : 0;
    });

    // Fine joints disappear between pixel centres at walking distance.
    // Average them into successively smaller repeats before sampling.
    for (const name of ['black-panel', 'navy-panel', 'steel-panel', 'cream-tile', 'brick', 'mosaic-wall']) {
      const wall = textures[name];
      wall.mips = [wall.tex];
      for (let n = wall.size >> 1; n; n >>= 1) {
        const src = wall.mips.at(-1), dst = new Float32Array(n * n * 3);
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 3; c++) {
          const i = (y * 2 * n + x) * 6 + c, j = i + 6 * n;
          dst[(y * n + x) * 3 + c] = (src[i] + src[i+3] + src[j] + src[j+3]) * 0.25;
        }
        wall.mips.push(dst);
      }
    }

    const { BIOMES } = S.Arch;
    function texture(name) {
      if (!Object.hasOwn(textures, name)) throw Error('biome texture missing: ' + name);
      return textures[name];
    }
    const WALLS = BIOMES.map(b => texture(b.wall)), FLOORS = BIOMES.map(b => texture(b.floor));
    const DADOS = BIOMES.map(b => b.dado && texture(b.dado.tex)), CEILS = BIOMES.map(b => texture(b.ceiling));
    // Preserve the v18 double literals: rounding the skirt to float32 changes tour pixels.
    const SKIRT_H = Float64Array.from(BIOMES, b => b.skirt.h);
    const SKIRT_RGB = Float64Array.from(BIOMES.flatMap(b => b.skirt.rgb));
    const DADO_H = Float32Array.from(BIOMES, b => b.dado ? b.dado.h : 0);
    const GLOSS = Float32Array.from(BIOMES, b => b.gloss);
    const FIXTURE = Uint8Array.from(BIOMES, b => ['troffer', 'downlight', 'strip'].indexOf(b.fixture));
    const CEIL_KIND = Uint8Array.from(BIOMES, b => ['tile', 'plaster', 'soffit', 'open-roof'].indexOf(b.ceiling));

    function sampleMap(map, x, z) {
      let gx = x * LR - 0.5, gz = z * LR - 0.5;
      if (gx < 0) gx = 0; else if (gx > WL - 1.001) gx = WL - 1.001;
      if (gz < 0) gz = 0; else if (gz > WL - 1.001) gz = WL - 1.001;
      const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, k = j * WL + i;
      const a = map[k], b = map[k + 1], c = map[k + WL], d = map[k + WL + 1];
      return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
    }

    Object.assign(S, { WALL, CARPET, CEILING, STAIN_N, stain, sampleMap,
      WALLS, FLOORS, DADOS, CEILS, SKIRT_H, SKIRT_RGB, DADO_H, GLOSS, FIXTURE, CEIL_KIND });
  }
  (root.Level0Parts || (root.Level0Parts = {}))['08-textures'] = install;
})(window);
