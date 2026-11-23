// Procedural surfaces: every room asks for its own wallpaper/floor/ceiling by spec
// { fam, seed, c: [[h, s, l], ...] } and gets a tileable sRGB canvas texture.
// Textures are cached by spec key and reference counted, so a cell that streams out
// releases what it alone was using.

function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hsl = ([h, s, l], a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
const shade = ([h, s, l], dl, ds = 0) => [h, Math.max(0, Math.min(100, s + ds)), Math.max(0, Math.min(100, l + dl))];

export function createSurfaces(THREE) {
  const cache = new Map();

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function toTex(c) {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }

  // Draw with wrap-around copies so every mark stays seamless.
  function wrap(w, h, x, y, r, fn) {
    for (let ox = -w; ox <= w; ox += w) for (let oy = -h; oy <= h; oy += h) {
      if (x + ox + r < 0 || x + ox - r > w || y + oy + r < 0 || y + oy - r > h) continue;
      fn(x + ox, y + oy);
    }
  }
  // One shared noise tile, overlaid at a seeded offset: grain without a pixel readback per texture.
  let noise = null;
  function noiseTile() {
    if (noise) return noise;
    noise = canvas(256, 256);
    const g = noise.getContext('2d'), d = g.createImageData(256, 256), a = d.data, R = rng(0x5eed);
    for (let i = 0; i < a.length; i += 4) { const n = R() * 255; a[i] = n; a[i + 1] = n; a[i + 2] = n * 0.92 + 10; a[i + 3] = 255; }
    g.putImageData(d, 0, 0);
    return noise;
  }
  function grain(g, w, h, R, amt) {
    const t = noiseTile(), ox = Math.floor(R() * 256), oy = Math.floor(R() * 256);
    g.save();
    g.globalCompositeOperation = 'overlay';
    g.globalAlpha = Math.min(1, amt / 250);
    for (let x = -ox; x < w; x += 256) for (let y = -oy; y < h; y += 256) g.drawImage(t, x, y);
    g.restore();
  }
  // Many small marks, batched into one path per style (fillStyle parsing per mark is the slow part).
  function speckle(g, w, h, R, n, styles, s0, s1) {
    const paths = styles.map(() => new Path2D());
    for (let k = 0; k < n; k++) {
      const p = paths[Math.floor(R() * styles.length)];
      p.rect(R() * w, R() * h, s0 + R() * (s1 - s0), s0 + R() * (s1 - s0));
    }
    styles.forEach((st, k) => { g.fillStyle = st; g.fill(paths[k]); });
  }
  function blotches(g, w, h, R, n, rmin, rmax, col, alpha) {
    for (let i = 0; i < n; i++) {
      const x = R() * w, y = R() * h, r = rmin + R() * (rmax - rmin), a = alpha * (0.4 + 0.6 * R());
      wrap(w, h, x, y, r, (cx, cy) => {
        const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        gr.addColorStop(0, hsl(col, a));
        gr.addColorStop(1, hsl(col, 0));
        g.fillStyle = gr;
        g.fillRect(cx - r, cy - r, 2 * r, 2 * r);
      });
    }
  }
  function age(g, w, h, R, c) {
    blotches(g, w, h, R, 10, w * 0.12, w * 0.35, shade(c, 12), 0.1);
    blotches(g, w, h, R, 7, w * 0.08, w * 0.25, shade(c, -25), 0.07);
    grain(g, w, h, R, 14);
  }

  // ---- wall families ------------------------------------------------------------------------
  const FAM = {
    stripe(g, w, h, R, [a, b]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      const n = 2 + Math.floor(R() * 5), p = w / n, sw = p * (0.2 + R() * 0.4);
      for (let i = 0; i < n; i++) {
        g.fillStyle = hsl(b); g.fillRect(i * p, 0, sw, h);
        g.fillStyle = hsl(shade(b, -12), 0.5); g.fillRect(i * p + sw, 0, 2, h);
      }
      age(g, w, h, R, a);
    },
    pinstripe(g, w, h, R, [a, b]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      const n = 6 + Math.floor(R() * 12), p = w / n, lw = 1 + Math.floor(R() * 3), dbl = R() < 0.4;
      g.fillStyle = hsl(b, 0.8);
      for (let i = 0; i < n; i++) { g.fillRect(i * p, 0, lw, h); if (dbl) g.fillRect(i * p + lw + 3, 0, 1, h); }
      age(g, w, h, R, a);
    },
    chevron(g, w, h, R, [a, b]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      const rows = 3 + Math.floor(R() * 4), cols = 2 + Math.floor(R() * 3), ph = h / rows, pw = w / cols;
      g.strokeStyle = hsl(b, 0.7); g.lineWidth = 3 + R() * 6;
      for (let r = -1; r <= rows; r++) {
        g.beginPath();
        for (let c = 0; c <= cols; c++) { g.lineTo(c * pw, r * ph); g.lineTo(c * pw + pw / 2, r * ph + ph * 0.45); }
        g.stroke();
      }
      age(g, w, h, R, a);
    },
    damask(g, w, h, R, [a, b]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      g.strokeStyle = hsl(b, 0.45); g.lineWidth = 2 + R() * 2;
      const k = 2 + Math.floor(R() * 2), p = w / k;
      for (let i = -1; i <= k; i++) {
        g.beginPath(); g.moveTo(i * p, 0); g.lineTo(i * p + w, h); g.stroke();
        g.beginPath(); g.moveTo(i * p + w, 0); g.lineTo(i * p, h); g.stroke();
      }
      g.fillStyle = hsl(b, 0.35);
      const ew = p * (0.15 + R() * 0.15), eh = p * (0.25 + R() * 0.15);
      for (let i = 0; i <= k; i++) for (let j = 0; j <= k; j++) {
        for (const [x, y] of [[i * p, j * p], [i * p + p / 2, j * p + p / 2]]) {
          g.beginPath(); g.ellipse(x, y, ew, eh, 0, 0, Math.PI * 2); g.fill();
          g.beginPath(); g.ellipse(x, y, eh * 0.6, ew * 0.4, 0, 0, Math.PI * 2); g.fill();
        }
      }
      age(g, w, h, R, a);
    },
    diamond(g, w, h, R, [a, b, c]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      const k = 2 + Math.floor(R() * 3), p = w / k;
      g.fillStyle = hsl(b, 0.8);
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
        const x = i * p + p / 2, y = j * p + p / 2;
        g.beginPath(); g.moveTo(x, y - p / 2); g.lineTo(x + p / 2, y); g.lineTo(x, y + p / 2); g.lineTo(x - p / 2, y); g.closePath(); g.fill();
      }
      g.strokeStyle = hsl(c, 0.5); g.lineWidth = 1.5;
      for (let i = -k; i <= 2 * k; i++) {
        g.beginPath(); g.moveTo(i * p, 0); g.lineTo(i * p + h, h); g.stroke();
        g.beginPath(); g.moveTo(i * p, 0); g.lineTo(i * p - h, h); g.stroke();
      }
      age(g, w, h, R, a);
    },
    dots(g, w, h, R, [a, b]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      const k = 3 + Math.floor(R() * 5), p = w / k, r = p * (0.08 + R() * 0.18);
      g.fillStyle = hsl(b, 0.85);
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
        g.beginPath(); g.arc(i * p + (j & 1 ? p / 2 : 0), j * p + p / 2, r, 0, Math.PI * 2); g.fill();
      }
      g.beginPath(); g.arc(w, p / 2 + p, r, 0, Math.PI * 2); g.fill();
      age(g, w, h, R, a);
    },
    floral(g, w, h, R, [a, b, c]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      const k = 2 + Math.floor(R() * 3), p = w / k, pr = p * (0.1 + R() * 0.08), np = 4 + Math.floor(R() * 4);
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
        const x = i * p + (j & 1 ? p / 2 : 0) + p / 4, y = j * p + p / 3;
        g.strokeStyle = hsl(c, 0.6); g.lineWidth = 2;
        g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + pr, y + pr * 2, x - pr * 0.5, y + pr * 3.5); g.stroke();
        g.fillStyle = hsl(b, 0.75);
        for (let q = 0; q < np; q++) {
          const an = q / np * Math.PI * 2;
          g.beginPath(); g.ellipse(x + Math.cos(an) * pr, y + Math.sin(an) * pr, pr * 0.7, pr * 0.35, an, 0, Math.PI * 2); g.fill();
        }
        g.fillStyle = hsl(c, 0.8); g.beginPath(); g.arc(x, y, pr * 0.35, 0, Math.PI * 2); g.fill();
      }
      age(g, w, h, R, a);
    },
    plaid(g, w, h, R, [a, b, c]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      const k = 2 + Math.floor(R() * 2), p = w / k, bw = p * (0.2 + R() * 0.25);
      for (let i = 0; i < k; i++) {
        g.fillStyle = hsl(b, 0.35); g.fillRect(i * p, 0, bw, h); g.fillRect(0, i * p, w, bw);
        g.fillStyle = hsl(c, 0.5); g.fillRect(i * p + bw + 4, 0, 2, h); g.fillRect(0, i * p + bw + 4, w, 2);
      }
      age(g, w, h, R, a);
    },
    bands(g, w, h, R, [a, b]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      g.fillStyle = hsl(b); g.fillRect(0, 0, w / 2, h);
      g.fillStyle = hsl(shade(a, -20), 0.6); g.fillRect(w / 2 - 2, 0, 4, h); g.fillRect(w - 2, 0, 4, h);
      age(g, w, h, R, a);
    },
    paint(g, w, h, R, [a]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      blotches(g, w, h, R, 22, 20, 80, shade(a, 8), 0.12);
      blotches(g, w, h, R, 12, 15, 60, shade(a, -15), 0.07);
      grain(g, w, h, R, 10);
    },
    panel(g, w, h, R, [a]) {
      const n = 4 + Math.floor(R() * 5), p = w / n;
      for (let i = 0; i < n; i++) {
        g.fillStyle = hsl(shade(a, (R() - 0.5) * 8)); g.fillRect(i * p, 0, p, h);
        g.strokeStyle = hsl(shade(a, -12), 0.25); g.lineWidth = 1;
        for (let k = 0; k < 10; k++) { const x = i * p + R() * p; g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + 3, h / 3, x - 3, h * 2 / 3, x, h); g.stroke(); }
        g.fillStyle = hsl(shade(a, -30), 0.8); g.fillRect(i * p, 0, 2, h);
      }
      grain(g, w, h, R, 12);
    },
    tile(g, w, h, R, [a, b]) {
      const n = 2 + Math.floor(R() * 3), p = w / n;
      g.fillStyle = hsl(b); g.fillRect(0, 0, w, h);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        g.fillStyle = hsl(shade(a, (R() - 0.5) * 6)); g.fillRect(i * p + 2, j * p + 2, p - 4, p - 4);
        g.fillStyle = hsl(shade(a, 12), 0.25); g.fillRect(i * p + 4, j * p + 4, p * 0.4, 3);
      }
      blotches(g, w, h, R, 6, 20, 60, shade(a, -20), 0.08);
      grain(g, w, h, R, 8);
    },
    brick(g, w, h, R, [a, b]) {
      g.fillStyle = hsl(b); g.fillRect(0, 0, w, h);
      const rows = 8, bh = h / rows, cols = 2, bw = w / cols;
      for (let r = 0; r < rows; r++) for (let c = -1; c < cols + 1; c++) {
        const x = c * bw + (r & 1 ? bw / 2 : 0);
        g.fillStyle = hsl(shade(a, (R() - 0.5) * 8)); g.fillRect(x + 3, r * bh + 3, bw - 6, bh - 6);
      }
      age(g, w, h, R, a);
    },
    block(g, w, h, R, [a]) {
      g.fillStyle = hsl(shade(a, -14)); g.fillRect(0, 0, w, h);
      const rows = 4, bh = h / rows, bw = w / 2;
      for (let r = 0; r < rows; r++) for (let c = -1; c < 3; c++) {
        const x = c * bw + (r & 1 ? bw / 2 : 0);
        g.fillStyle = hsl(shade(a, (R() - 0.5) * 5)); g.fillRect(x + 4, r * bh + 4, bw - 8, bh - 8);
      }
      for (let k = 0; k < 600; k++) { g.fillStyle = hsl(shade(a, -18), 0.3); g.fillRect(R() * w, R() * h, 2, 2); }
      grain(g, w, h, R, 16);
    },
    flock(g, w, h, R, [a, b]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      const k = 3 + Math.floor(R() * 3), p = w / k, s = p * 0.22;
      g.fillStyle = hsl(b, 0.7);
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
        const x = i * p + (j & 1 ? p / 2 : 0) + p / 4, y = j * p + p / 2;
        g.beginPath(); g.moveTo(x, y - s * 1.4); g.quadraticCurveTo(x + s, y - s * 0.3, x, y + s); g.quadraticCurveTo(x - s, y - s * 0.3, x, y - s * 1.4); g.fill();
        g.fillRect(x - s, y + s * 0.2, s * 2, s * 0.25);
        g.beginPath(); g.arc(x - s, y, s * 0.35, 0, Math.PI * 2); g.arc(x + s, y, s * 0.35, 0, Math.PI * 2); g.fill();
      }
      age(g, w, h, R, a);
    },

    // ---- floors ----------------------------------------------------------------------------
    carpet(g, w, h, R, [a, b]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      speckle(g, w, h, R, 4500, [hsl(shade(a, 10), 0.3), hsl(shade(b || a, -10), 0.3)], 1, 3);
      blotches(g, w, h, R, 14, 20, 70, shade(a, -18), 0.12);
      grain(g, w, h, R, 22);
    },
    carpetPat(g, w, h, R, [a, b, c]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      const k = 2 + Math.floor(R() * 3), p = w / k, mode = Math.floor(R() * 3);
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
        const x = i * p + p / 2, y = j * p + p / 2;
        g.fillStyle = hsl(b, 0.7); g.strokeStyle = hsl(c, 0.8); g.lineWidth = 3;
        if (mode === 0) { g.beginPath(); g.arc(x, y, p * 0.3, 0, Math.PI * 2); g.fill(); g.stroke(); }
        else if (mode === 1) { g.beginPath(); g.moveTo(x, y - p * 0.4); g.lineTo(x + p * 0.4, y); g.lineTo(x, y + p * 0.4); g.lineTo(x - p * 0.4, y); g.closePath(); g.fill(); g.stroke(); }
        else { g.fillRect(x - p * 0.35, y - p * 0.08, p * 0.7, p * 0.16); g.fillRect(x - p * 0.08, y - p * 0.35, p * 0.16, p * 0.7); }
      }
      speckle(g, w, h, R, 7000, [-15, -7, 0, 7, 15].map((d) => hsl(shade(a, d), 0.2)), 2, 2);
      grain(g, w, h, R, 22);
    },
    lino(g, w, h, R, [a, b]) {
      const n = 2, p = w / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { g.fillStyle = hsl((i + j) & 1 ? b : a); g.fillRect(i * p, j * p, p, p); }
      g.fillStyle = 'rgba(0,0,0,0.25)';
      for (let i = 0; i <= n; i++) { g.fillRect(i * p - 1, 0, 2, h); g.fillRect(0, i * p - 1, w, 2); }
      blotches(g, w, h, R, 10, 20, 60, shade(a, -30), 0.08);
      grain(g, w, h, R, 10);
    },
    terrazzo(g, w, h, R, [a, b, c]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      for (let k = 0; k < 900; k++) {
        const x = R() * w, y = R() * h, r = 1 + R() * 4;
        g.fillStyle = hsl(R() < 0.5 ? b : c, 0.8);
        wrap(w, h, x, y, r, (cx, cy) => { g.beginPath(); g.ellipse(cx, cy, r, r * (0.5 + R() * 0.5), R() * 3, 0, Math.PI * 2); g.fill(); });
      }
      grain(g, w, h, R, 8);
    },
    concrete(g, w, h, R, [a]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      blotches(g, w, h, R, 30, 10, 80, shade(a, -12), 0.15);
      blotches(g, w, h, R, 15, 10, 50, shade(a, 10), 0.12);
      g.strokeStyle = hsl(shade(a, -30), 0.35); g.lineWidth = 1;
      for (let k = 0; k < 3; k++) {
        let x = R() * w, y = R() * h; g.beginPath(); g.moveTo(x, y);
        for (let s = 0; s < 12; s++) { x += (R() - 0.5) * 30; y += (R() - 0.2) * 20; g.lineTo(x, y); }
        g.stroke();
      }
      grain(g, w, h, R, 20);
    },
    parquet(g, w, h, R, [a]) {
      const n = 4, p = w / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const vert = (i + j) & 1;
        for (let k = 0; k < 4; k++) {
          g.fillStyle = hsl(shade(a, (R() - 0.5) * 14));
          if (vert) g.fillRect(i * p + k * p / 4, j * p, p / 4, p); else g.fillRect(i * p, j * p + k * p / 4, p, p / 4);
          g.fillStyle = hsl(shade(a, -25), 0.6);
          if (vert) g.fillRect(i * p + k * p / 4, j * p, 1, p); else g.fillRect(i * p, j * p + k * p / 4, p, 1);
        }
      }
      grain(g, w, h, R, 14);
    },

    // ---- ceilings --------------------------------------------------------------------------
    acoustic(g, w, h, R, [a]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      speckle(g, w, h, R, 1400, [0, 0.33, 0.66, 1].map((f) => hsl(shade(a, -20 - f * 20), 0.35 + f * 0.3)), 1, 2.5);
      g.fillStyle = hsl(shade(a, -35)); g.fillRect(0, 0, w, 4); g.fillRect(0, 0, 4, h);
      g.fillStyle = hsl(shade(a, 6)); g.fillRect(4, 4, w - 4, 2); g.fillRect(4, 4, 2, h - 4);
      blotches(g, w, h, R, 2, 20, 70, [32, 45, 40], R() < 0.4 ? 0.25 : 0.05);
      grain(g, w, h, R, 10);
    },
    plaster(g, w, h, R, [a]) {
      g.fillStyle = hsl(a); g.fillRect(0, 0, w, h);
      blotches(g, w, h, R, 25, 10, 50, shade(a, -10), 0.1);
      speckle(g, w, h, R, 3000, [-10, -4, 4, 10].map((d) => hsl(shade(a, d), 0.3)), 2, 2);
      grain(g, w, h, R, 8);
    },
    slat(g, w, h, R, [a]) {
      const n = 8, p = h / n;
      for (let i = 0; i < n; i++) {
        g.fillStyle = hsl(shade(a, (R() - 0.5) * 10)); g.fillRect(0, i * p, w, p);
        g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(0, i * p, w, 3);
      }
      grain(g, w, h, R, 12);
    },
    door(g, w, h, R, [a]) {
      FAM.panel(g, w, h, R, [a]);
      g.strokeStyle = hsl(shade(a, -20), 0.5); g.lineWidth = 4;
      g.strokeRect(w * 0.15, h * 0.08, w * 0.7, h * 0.36);
      g.strokeRect(w * 0.15, h * 0.52, w * 0.7, h * 0.4);
    },
  };

  function key(spec) { return spec.fam + '|' + spec.seed + '|' + spec.c.map((c) => c.join(',')).join(';'); }
  function build(spec) {
    const W = spec.fam === 'door' ? 128 : 256, H = spec.fam === 'door' ? 256 : 256;
    const c = canvas(W, H), g = c.getContext('2d');
    (FAM[spec.fam] || FAM.paint)(g, W, H, rng(spec.seed), spec.c);
    return toTex(c);
  }
  function get(spec) {
    const k = key(spec);
    let e = cache.get(k);
    if (!e) { e = { tex: build(spec), refs: 0 }; cache.set(k, e); }
    e.refs++;
    return e.tex;
  }
  function release(spec) {
    const k = key(spec), e = cache.get(k);
    if (!e) return;
    if (--e.refs <= 0) { e.tex.dispose(); cache.delete(k); }
  }
  const whiteC = canvas(4, 4), wg = whiteC.getContext('2d');
  wg.fillStyle = '#fff'; wg.fillRect(0, 0, 4, 4);
  const white = toTex(whiteC);
  return { get, release, key, white, size: () => cache.size, families: Object.keys(FAM) };
}
