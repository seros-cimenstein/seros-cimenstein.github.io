/* Roam's camcorder signal. Operates in place on a rendered RGBA target. */
(function () {
  'use strict';

  const gR = new Uint8Array(256), gG = new Uint8Array(256), gB = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const y = 0.018 + 0.962 * (i / 255) ** 1.18;
    gR[i] = Math.round(255 * Math.min(1, 1.02 * y ** 0.96));
    gG[i] = Math.round(255 * y);
    gB[i] = Math.round(255 * 0.95 * y ** 1.10);
  }

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const unit = 1 / 0x100000000;
  const fp = 16; // Keep four fractional bits in the signed Y/Cb/Cr rows.
  const defaults = {};

  function hash(n) {
    n = Math.imul(n ^ n >>> 16, 0x85ebca6b);
    n = Math.imul(n ^ n >>> 13, 0xc2b2ae35);
    return n ^ n >>> 16;
  }

  // Per-pixel noise reads a fixed random table at a per-row hashed offset: as random to the
  // eye as a hash per pixel, at a fraction of the cost.
  const NOISE = new Int32Array(8192);
  for (let i = 0; i < NOISE.length; i++) NOISE[i] = hash(i * 0x9e3779b1 + 0x7f4a7c15);

  function scratch(w, h) {
    const n = ((w + 3) >> 2) * ((h + 3) >> 2);
    return {
      w, h, x0: -1, x1: -1,
      glow: new Float32Array(n), glowTmp: new Float32Array(n),
      glowRows: new Uint8Array((h + 3) >> 2),
      rowY: new Int16Array(w), rowCb: new Int16Array(w), rowCr: new Int16Array(w),
      disp: new Int8Array(w),
    };
  }

  // A rolling sum with replicated edges, along rows or columns.
  function blur(src, dst, lines, len, lineStep, step, r, scale) {
    for (let j = 0; j < lines; j++) {
      const base = j * lineStep;
      let sum = src[base] * (r + 1);
      for (let k = 1; k <= r; k++) sum += src[base + Math.min(k, len - 1) * step];
      for (let i = 0, at = base; i < len; i++, at += step) {
        dst[at] = sum * scale;
        sum += src[base + Math.min(len - 1, i + r + 1) * step] - src[base + Math.max(0, i - r) * step];
      }
    }
  }

  function lumaOf(p) {
    return (77 * (p & 255) + 150 * (p >>> 8 & 255) + 29 * (p >>> 16 & 255)) >> 8;
  }

  function collect(px, w, h, x0, vis, glow, gw, gh) {
    glow.fill(0, 0, gw * gh);
    const full = vis & ~3;
    let meter = 0;
    // Meter the first pixel of each 4x4 block, and collect every highlight.
    for (let y = 0, at = x0; y < h; y++, at += w) {
      let cell = (y >> 2) * gw;
      const sample = (y & 3) === 0 ? -1 : 0;
      for (let x = 0; x < full; x += 4, cell++) {
        const i = at + x, a = lumaOf(px[i]);
        meter += a & sample;
        glow[cell] += Math.max(0, a - 200) + Math.max(0, lumaOf(px[i + 1]) - 200) +
          Math.max(0, lumaOf(px[i + 2]) - 200) + Math.max(0, lumaOf(px[i + 3]) - 200);
      }
      if (full < vis) {
        meter += lumaOf(px[at + full]) & sample;
        for (let x = full; x < vis; x++) glow[cell] += Math.max(0, lumaOf(px[at + x]) - 200);
      }
    }
    return meter / (gw * gh * 255);
  }

  function fillDecoded(v, from, to, p, gain) {
    const luma = lumaOf(p);
    v.rowY.fill(Math.imul(luma, gain) >> 8, from, to);
    v.rowCb.fill(((p >>> 16 & 255) - luma) << 4, from, to);
    v.rowCr.fill(((p & 255) - luma) << 4, from, to);
  }

  // A row with no glare only needs to decode the shifted source. Clamp
  // once at the two ends, rather than clamping every source pixel.
  function decodeDry(px, at, v, x0, x1, off, gain) {
    const { rowY, rowCb, rowCr } = v;
    const lo = clamp(x0 + off, x0, x1), hi = clamp(x1 + off, lo, x1);
    if (lo !== x0) fillDecoded(v, x0, lo, px[at + x0], gain);
    const src = (at - off) | 0;
    for (let x = lo | 0; x < hi; x = (x + 1) | 0) {
      const p = px[(src + x) | 0] | 0, luma = lumaOf(p);
      rowY[x] = Math.imul(luma, gain) >> 8;
      rowCb[x] = ((p >>> 16 & 255) - luma) << 4;
      rowCr[x] = ((p & 255) - luma) << 4;
    }
    if (hi !== x1) fillDecoded(v, hi, x1, px[at + x1 - 1], gain);
  }

  function decode(px, at, v, x0, last, off, gain, g0, g1, fy, gw) {
    const { glow, rowY, rowCb, rowCr } = v;
    // Sample the centres of the 4x4 cells. Read one new bloom sample
    // every four pixels and interpolate the rest with an increment.
    const bloom = 255 * 0.85 * fp;
    let left = ((glow[g0] + (glow[g1] - glow[g0]) * fy) * bloom + 0.5) | 0;
    let gl = left << 3, dg = 0;
    for (let x = x0 | 0, gx = 0; x <= last; x = (x + 1) | 0) {
      if (((x - x0) & 3) === 2) {
        if (gx < gw - 1) gx++;
        const right = ((glow[g0 + gx] + (glow[g1 + gx] - glow[g0 + gx]) * fy) * bloom + 0.5) | 0;
        const step = right - left;
        gl = (left << 3) + step;
        dg = step << 1;
        left = right;
      }
      const src = x - off;
      const p = px[at + (src < x0 ? x0 : src > last ? last : src)] | 0;
      const luma = lumaOf(p), light = gl >> 3;
      rowY[x] = (Math.imul(luma, gain) >> 8) + light;
      rowCb[x] = (((p >>> 16 & 255) - luma) << 4) - (225 * light >> 10);
      rowCr[x] = (((p & 255) - luma) << 4) + (102 * light >> 10);
      gl += dg;
    }
  }

  const clip = x => x < 0 ? 0 : x > 255 ? 255 : x;

  // One sweep per row: luma [1 2 1]/4, the delayed chroma box (a fractional K/3 delay
  // interpolates two consecutive box sums; an integral one has thirds = 0), edge dispersion,
  // grain, snow, recombination and the grade. Fixed point until the final lookup.
  function encode(px, at, v, x0, last, radius, lag, thirds, invK3, key, noiseY, noiseC, snow) {
    const { rowY, rowCb, rowCr, disp } = v;
    let cbSum = rowCb[x0] * (radius + 1), crSum = rowCr[x0] * (radius + 1);
    for (let k = 1; k <= radius; k++) { cbSum += rowCb[x0 + k]; crSum += rowCr[x0 + k]; }
    let cbPrev = cbSum, crPrev = crSum, yPrev = rowY[x0], yHere = yPrev;
    // The row's snow mix is folded into all of the signal coefficients.
    const kept = 1 - snow;
    const keepY = (4096 * kept + 0.5) | 0, keepC = (4096 * 0.86 * kept + 0.5) | 0;
    const spread = (256 * 0.86 * kept + 0.5) | 0, yAmp = (128 * noiseY * kept + 0.5) | 0;
    const cAmp = (256 * noiseC * kept + 0.5) | 0, snowAmp = (256 * snow + 0.5) | 0;
    let cbNoise = 0, crNoise = 0;
    const base = key >>> 13;
    for (let x = x0 | 0, centre = (x0 - lag) | 0; x <= last; x = (x + 1) | 0, centre = (centre + 1) | 0) {
      const yNext = rowY[x < last ? x + 1 : last];
      const luma = (yPrev + 2 * yHere + yNext) >> 2;
      yPrev = yHere; yHere = yNext;
      const sCb = (Math.imul(3 * cbSum + Math.imul(thirds, cbPrev - cbSum), invK3) + 16384) >> 15;
      const sCr = (Math.imul(3 * crSum + Math.imul(thirds, crPrev - crSum), invK3) + 16384) >> 15;
      if (centre >= x0) {
        const right = centre + radius + 1, left = centre - radius;
        const add = right < last ? right : last, sub = left > x0 ? left : x0;
        cbPrev = cbSum; crPrev = crSum;
        cbSum += rowCb[add] - rowCb[sub]; crSum += rowCr[add] - rowCr[sub];
      }
      const n = NOISE[(base + x) & 8191];
      if (((x - x0) & 7) === 0) {
        cbNoise = Math.imul((n >>> 8 & 1) * 2 - 1, cAmp);
        crNoise = Math.imul((n >>> 9 & 1) * 2 - 1, cAmp);
      }
      const edge = Math.imul(disp[x], spread);
      const cb = (Math.imul(sCb, keepC) >> 8) - edge + cbNoise;
      const cr = (Math.imul(sCr, keepC) >> 8) + edge + crNoise;
      // 358/256 is 1.4: bright parts of the signal carry less grain.
      const level = luma >> 4, headroom = 358 - (level < 255 ? level : 255);
      const grain = Math.imul((n & 15) * 2 - 15, yAmp);
      const Y = (Math.imul(luma, keepY) >> 8) + (Math.imul(grain, headroom) >> 8) +
        Math.imul(n >>> 16 & 255, snowAmp) + 128;
      let r = (Y + cr) >> 8, b = (Y + cb) >> 8;
      // Reconstruct green from Y, Cb and Cr; 437/65536 approximates 1/150.
      let g = (Y - (Math.imul(77 * cr + 29 * cb, 437) >> 16)) >> 8;
      if ((r | g | b) & ~255) { r = clip(r); g = clip(g); b = clip(b); }
      px[at + x] = 0xff000000 | gB[b] << 16 | gG[g] << 8 | gR[r];
    }
  }

  function apply(T, s = defaults) {
    const { w, h, px } = T;
    const x0 = clamp(Math.ceil(s.x0 ?? 0), 0, w), x1 = clamp(Math.ceil(s.x1 ?? w), 0, w);
    const vis = x1 - x0;
    if (vis < 16 || !h) return 0.4;
    let v = T.vhs;
    if (!v || v.w !== w || v.h !== h) v = T.vhs = scratch(w, h);
    const { glow, glowTmp, glowRows, disp } = v;
    const gw = (vis + 3) >> 2, gh = (h + 3) >> 2;
    const meter = collect(px, w, h, x0, vis, glow, gw, gh);
    blur(glow, glowTmp, gh, gw, gw, 1, 3, 1 / 7);
    blur(glowTmp, glow, gh, gw, gw, 1, 3, 1 / 7);
    blur(glow, glowTmp, gw, gh, 1, gw, 1, 1 / 3);
    blur(glowTmp, glow, gw, gh, 1, gw, 1, 1 / (3 * 16 * 55));
    for (let y = 0, base = 0; y < gh; y++, base += gw) {
      const lastCell = base + gw;
      let cell = base;
      while (cell < lastCell && glow[cell] <= 0) cell++;
      glowRows[y] = cell < lastCell ? 1 : 0;
    }

    if (v.x0 !== x0 || v.x1 !== x1) {
      for (let x = x0; x < x1; x++) {
        const u = 2 * (x - x0) / (vis - 1) - 1;
        disp[x] = Math.round(1.5 * u * Math.abs(u));
      }
      v.x0 = x0;
      v.x1 = x1;
    }

    const still = s.still, seed = s.seed | 0, frame = still ? 0 : s.frame | 0;
    const tick = hash(seed ^ Math.imul(frame, 0x9e3779b1));
    const gain = s.gain ?? 1, wear = s.wear ?? 0.08;
    const yawRate = s.yawRate ?? 0, speed = Math.abs(yawRate);
    const jit = still ? 0 : 2 * (0.35 + 1.1 * wear + 0.004 * speed);
    const comb = !still && speed > 25 ? Math.round(clamp(yawRate / 60 * vis * (s.kf ?? 0.5) * Math.PI / 180, -12, 12)) : 0;
    const head = h >= 8 ? h - Math.max(3, Math.round(0.015 * h)) : h;
    const rollRows = h >= 8 && !still && s.roll > 0 ? Math.round(0.08 * h) : 0;
    const rollStart = rollRows ? Math.round(h * (0.85 - 0.06 * (s.rollAge | 0)) - rollRows / 2) : h;
    const rollEnd = rollStart + rollRows;
    const noiseY = (0.35 + 0.9 * wear) * (0.5 + 0.5 * gain), noiseC = 1 + 3 * wear;
    const K = Math.max(3, Math.round(vis / 48) | 1), radius = K >> 1;
    const lag = (K / 3) | 0, thirds = K % 3, invK3 = Math.round(32768 / (3 * K));
    const last = x1 - 1, gainFixed = Math.round(gain * 4096);

    for (let y = 0, at = 0; y < h; y++, at += w) {
      const key = hash(tick ^ Math.imul(y, 0x632be59b));
      let off = Math.round(((key >>> 0) * unit - 0.5) * jit) + (y & 1) * comb;
      let snow = 0;
      if (y >= head) off += 6 + (key & 7);
      if (y >= rollStart && y < rollEnd) { off += 10 + (key >>> 3 & 31); snow = 0.35; }

      const gy = (y - 1.5) * 0.25, iy = Math.floor(gy), fy = gy - iy;
      const g0 = clamp(iy, 0, gh - 1), g1 = clamp(iy + 1, 0, gh - 1);
      if (glowRows[g0] || glowRows[g1]) decode(px, at, v, x0, last, off, gainFixed, g0 * gw, g1 * gw, fy, gw);
      else decodeDry(px, at, v, x0, x1, off, gainFixed);
      encode(px, at, v, x0, last, radius, lag, thirds, invK3, key, noiseY, noiseC, snow);
    }
    return meter;
  }

  const VHS = { apply };
  if (typeof window !== 'undefined') window.VHS = VHS;
  if (typeof module !== 'undefined') module.exports = VHS;
})();
