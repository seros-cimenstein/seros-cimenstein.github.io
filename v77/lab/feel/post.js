// Camcorder post: scene -> HalfFloat target at internal scale, camcorder AGC (centre-weighted
// log-luminance metering, asymmetric adaptation), a cheap two-level bloom (1/4, 1/8) and one
// camcorder pass to the screen (YIQ chroma smear, tape jitter/wobble, grain, scanlines, lifted
// blacks, vignette, green cast, focus blur, trauma tear, manual sRGB encode).

const VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// Shared AGC constants and the exposure decode from the 1x1 adapt target.
const AGC = /* glsl */`
uniform sampler2D tAdapt;
uniform float uKey, uMinE, uMaxE, uGainStart, uFixedE;
float exposureNow() {
  if (uFixedE > 0.0) return uFixedE;
  float cur = texture2D(tAdapt, vec2(0.5)).x;
  return clamp(uKey / exp2(cur), uMinE, uMaxE);
}
float gainUp(float E) { return clamp(log2(E / uGainStart) / log2(uMaxE / uGainStart), 0.0, 1.0); }
`;

// Metering: centre-weighted average luminance (an averaging photocell, like a camcorder; a log
// mean would let one black doorway dominate) into a 64x64 mip chain. Hot panels are capped.
const LUM_FRAG = /* glsl */`
uniform sampler2D tScene;
uniform vec2 uTexel;   // one lum texel in uv
varying vec2 vUv;
void main() {
  vec2 q = uTexel * 0.25;
  vec3 c = texture2D(tScene, vUv + vec2(-q.x, -q.y)).rgb + texture2D(tScene, vUv + vec2(q.x, -q.y)).rgb
         + texture2D(tScene, vUv + vec2(-q.x, q.y)).rgb + texture2D(tScene, vUv + vec2(q.x, q.y)).rgb;
  float L = dot(c * 0.25, vec3(0.2126, 0.7152, 0.0722));
  vec2 d = (vUv - 0.5) * vec2(1.3, 1.0);
  float w = mix(0.3, 1.0, exp(-dot(d, d) * 6.0));
  gl_FragColor = vec4(min(L, 4.0) * w, w, 0.0, 1.0);
}
`;

// Adaptation: to bright tau 0.22 s (~0.6 s to settle), to dark only after 0.3 s, tau 0.75 s (~2 s).
const ADAPT_FRAG = /* glsl */`
uniform sampler2D tLum, tPrev;
uniform float uDt, uReset, uLumLod;
varying vec2 vUv;
void main() {
  vec4 m = textureLod(tLum, vec2(0.5), uLumLod);
  float target = clamp(log2(max(m.x / max(m.y, 1e-4), 1e-4)), -14.0, 6.0);
  vec4 prev = texture2D(tPrev, vec2(0.5));
  float cur = prev.x, lag = prev.y;
  if (uReset > 0.5) { cur = target; lag = 0.0; }
  else if (target >= cur) { lag = 0.0; cur += (target - cur) * (1.0 - exp(-uDt / 0.22)); }
  else {
    lag = min(lag + uDt, 10.0);
    if (lag > 0.3) cur += (target - cur) * (1.0 - exp(-uDt / 0.75));
  }
  gl_FragColor = vec4(cur, lag, target, 1.0);
}
`;

// Bright pass: 4x4 box downsample (4 bilinear taps) of the exposed image, soft-knee threshold.
const BRIGHT_FRAG = /* glsl */`
uniform sampler2D tScene;
uniform vec2 uSrcTexel;
uniform float uThreshold, uKnee;
varying vec2 vUv;
${AGC}
void main() {
  vec2 o = uSrcTexel;
  vec3 c = texture2D(tScene, vUv + vec2(-o.x, -o.y)).rgb + texture2D(tScene, vUv + vec2(o.x, -o.y)).rgb
         + texture2D(tScene, vUv + vec2(-o.x, o.y)).rgb + texture2D(tScene, vUv + vec2(o.x, o.y)).rgb;
  c = min(c * 0.25 * exposureNow(), vec3(16.0));
  float l = max(c.r, max(c.g, c.b));
  float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  gl_FragColor = vec4(c * (max(soft, l - uThreshold) / max(l, 1e-4)), 1.0);
}
`;

// Few-tap blur / downsample: centre + 4 diagonal bilinear taps at uOff texels.
const BLUR_FRAG = /* glsl */`
uniform sampler2D tSrc;
uniform vec2 uSrcTexel;
uniform float uOff;
varying vec2 vUv;
void main() {
  vec2 o = uSrcTexel * uOff;
  vec3 c = texture2D(tSrc, vUv).rgb
         + texture2D(tSrc, vUv + vec2(o.x, o.y)).rgb + texture2D(tSrc, vUv + vec2(-o.x, o.y)).rgb
         + texture2D(tSrc, vUv + vec2(o.x, -o.y)).rgb + texture2D(tSrc, vUv + vec2(-o.x, -o.y)).rgb;
  gl_FragColor = vec4(c * 0.2, 1.0);
}
`;

// 1x1 probe so JS can read the AGC state back (8-bit, always readable): exposure as log2 in RG, gain in B.
const PROBE_FRAG = /* glsl */`
${AGC}
varying vec2 vUv;
void main() {
  float E = exposureNow();
  float x = clamp((log2(E) + 4.0) / 8.0, 0.0, 1.0) * 255.0;
  gl_FragColor = vec4(floor(x) / 255.0, fract(x), gainUp(E), 1.0);
}
`;

const CAM_FRAG = /* glsl */`
precision highp float;
uniform sampler2D tScene, tB4, tB8;
uniform vec2 uRes, uScenePx;
uniform float uTime, uFocus, uTrauma, uDarkGain, uBloom;
varying vec2 vUv;
${AGC}

const mat3 RGB2YIQ = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
const mat3 YIQ2RGB = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);

float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
// Camcorder knee: linear to 0.72, then a soft shoulder that clips at 1.
vec3 knee(vec3 x) {
  const float k = 0.72;
  vec3 hi = k + (1.0 - k) * (1.0 - exp(-(x - k) / (1.0 - k)));
  return mix(x, hi, step(k, x));
}
vec3 toSRGB(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 video(vec3 lin, float E) { return toSRGB(knee(lin * E)); }

void main() {
  float E = exposureNow();
  float dg = max(uDarkGain, gainUp(E));
  float tf = floor(uTime * 30.0);              // 30 Hz tape clock
  vec2 uv = vUv;

  // Per-line jitter (240 video lines), tape wobble; both a little worse when gained up.
  float line = floor(uv.y * 240.0);
  uv.x += (h21(vec2(line, tf)) - 0.5) * (0.0008 + 0.0012 * dg);
  uv.x += sin(uv.y * 9.0 + uTime * 1.3) * 0.0005 + sin(uv.y * 37.0 - uTime * 2.7) * 0.00015;

  // Trauma: a brief horizontal tear in one band of lines.
  if (uTrauma > 0.05) {
    float on = step(h21(vec2(tf, 3.0)), uTrauma * uTrauma * 1.4);
    float y0 = h21(vec2(tf, 7.0)), hh = 0.012 + 0.03 * h21(vec2(tf, 9.0));
    float d = abs(uv.y - y0);
    uv.x += on * step(d, hh) * (1.0 - d / hh) * (h21(vec2(tf, 5.0)) - 0.3) * 0.035 * uTrauma;
  }

  // Centre sample, with focus blur (8-tap ring) mixed in while the lens hunts.
  vec3 c0 = texture2D(tScene, uv).rgb;
  if (uFocus > 0.01) {
    vec2 r = vec2(uRes.y / uRes.x, 1.0) * (0.0015 + 0.0055 * uFocus);
    vec3 acc = c0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.7853982 + 0.3;
      float k = mod(float(i), 2.0) < 0.5 ? 1.0 : 0.55;
      acc += texture2D(tScene, uv + vec2(cos(a), sin(a)) * r * k).rgb;
    }
    c0 = mix(c0, acc / 9.0, clamp(uFocus * 1.6, 0.0, 1.0));
  }
  vec3 bloom = texture2D(tB4, uv).rgb * 0.55 + texture2D(tB8, uv).rgb * 0.8;
  vec3 g = toSRGB(knee(c0 * E + bloom * uBloom));

  // Luma: kept sharp (light unsharp mask against the 4 neighbours).
  vec2 sp = uScenePx;
  vec3 nb = (texture2D(tScene, uv + vec2(sp.x, 0.0)).rgb + texture2D(tScene, uv - vec2(sp.x, 0.0)).rgb
           + texture2D(tScene, uv + vec2(0.0, sp.y)).rgb + texture2D(tScene, uv - vec2(0.0, sp.y)).rgb) * 0.25;
  float Yc = luma(g);
  float Y = Yc + 0.4 * (1.0 - uFocus) * (Yc - luma(video(nb, E)));

  // Chroma: smeared to the right (sources to the left), ~14 px at 1440 wide, ~70 % saturation.
  vec2 iq = (RGB2YIQ * g).yz;
  vec2 sm = iq;
  float wsum = 1.0;
  for (int i = 1; i <= 4; i++) {
    float fi = float(i);
    float w = 1.0 - fi * 0.19;
    vec3 s = texture2D(tScene, uv - vec2(fi * 3.0 / 1280.0, 0.0)).rgb;
    sm += (RGB2YIQ * video(s, E)).yz * w;
    wsum += w;
  }
  iq = mix(iq, sm / wsum, 0.85) * (0.7 * mix(1.0, 0.35, dg));
  // Gain-up chroma noise in blotches (VHS chroma is low resolution).
  vec2 cell = floor(gl_FragCoord.xy / vec2(4.0, 2.0));
  iq += (vec2(h21(cell + tf), h21(cell * 1.7 - tf)) - 0.5) * 0.06 * dg;
  vec3 rgb = YIQ2RGB * vec3(Y, iq);

  // Grade: slight green cast, lifted blacks.
  rgb *= vec3(0.965, 1.0, 0.94);
  vec3 lift = vec3(0.035, 0.05, 0.035) * (1.0 + 0.6 * dg);
  rgb = lift + rgb * (1.0 - lift);

  // Luminance-weighted grain (stronger in darks, x3 when the AGC gains up), 30 Hz.
  float n = h21(gl_FragCoord.xy + fract(tf * 0.0731) * 731.0) - 0.5;
  rgb += n * mix(0.055, 0.02, clamp(luma(rgb), 0.0, 1.0)) * (1.0 + 2.0 * dg);

  // Faint scanlines and vignette.
  rgb *= 1.0 - 0.035 * step(0.5, fract(gl_FragCoord.y * 0.5));
  vec2 dv = (vUv - 0.5) * vec2(1.0, 0.9);
  rgb *= 1.0 - 0.38 * pow(clamp(length(dv) * 1.35, 0.0, 1.0), 2.4);

  gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), 1.0);   // already sRGB-encoded
}
`;

export function createPost({ THREE, renderer }) {
  const ext = renderer.extensions;
  const floatOK = !!(ext && (ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float')));
  const TYPE = floatOK ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const LUM = 64, LUM_LOD = Math.log2(LUM);

  const rtOpts = (extra) => Object.assign({
    type: TYPE, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  }, extra);
  const sceneRT = new THREE.WebGLRenderTarget(1, 1, rtOpts({ depthBuffer: true, samples: 0 }));
  const b4a = new THREE.WebGLRenderTarget(1, 1, rtOpts());
  const b4b = new THREE.WebGLRenderTarget(1, 1, rtOpts());
  const b8a = new THREE.WebGLRenderTarget(1, 1, rtOpts());
  const b8b = new THREE.WebGLRenderTarget(1, 1, rtOpts());
  const lumRT = floatOK ? new THREE.WebGLRenderTarget(LUM, LUM, rtOpts({ generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })) : null;
  const adapt = floatOK ? [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, rtOpts({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }))) : null;
  const probeRT = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.UnsignedByteType, depthBuffer: false, stencilBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false,
  });

  // Exposure key: a camcorder exposes the lit room bright. Gain-up starts at E 1.6 and tops out at x8 (~18 dB).
  const agcUniforms = () => ({
    tAdapt: { value: adapt ? adapt[0].texture : null },
    uKey: { value: 0.42 }, uMinE: { value: 0.35 }, uMaxE: { value: 8.0 }, uGainStart: { value: 1.6 },
    uFixedE: { value: floatOK ? 0 : 1.2 },
  });
  const mat = (frag, uniforms) => new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
  });

  const lumMat = mat(LUM_FRAG, { tScene: { value: sceneRT.texture }, uTexel: { value: new THREE.Vector2(1 / LUM, 1 / LUM) } });
  const adaptMat = mat(ADAPT_FRAG, {
    tLum: { value: lumRT ? lumRT.texture : null }, tPrev: { value: null },
    uDt: { value: 0 }, uReset: { value: 1 }, uLumLod: { value: LUM_LOD },
  });
  const brightMat = mat(BRIGHT_FRAG, Object.assign(agcUniforms(), {
    tScene: { value: sceneRT.texture }, uSrcTexel: { value: new THREE.Vector2() },
    uThreshold: { value: 0.85 }, uKnee: { value: 0.3 },
  }));
  const blurMat = mat(BLUR_FRAG, { tSrc: { value: null }, uSrcTexel: { value: new THREE.Vector2() }, uOff: { value: 1.5 } });
  const probeMat = mat(PROBE_FRAG, agcUniforms());
  const camMat = mat(CAM_FRAG, Object.assign(agcUniforms(), {
    tScene: { value: sceneRT.texture }, tB4: { value: b4b.texture }, tB8: { value: b8b.texture },
    uRes: { value: new THREE.Vector2(1, 1) }, uScenePx: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 }, uFocus: { value: 0 }, uTrauma: { value: 0 }, uDarkGain: { value: 0 }, uBloom: { value: 0.35 },
  }));
  const agcMats = [brightMat, probeMat, camMat];

  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), camMat);
  quad.frustumCulled = false;
  quadScene.add(quad);

  function pass(material, target) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCam);
  }

  let time = 0, ping = 0, reset = true, probeTimer = 0, probeBusy = false;
  let lastE = floatOK ? 1 : 1.2, lastGain = 0;
  const probeBuf = new Uint8Array(4);
  const size = { w: 1, h: 1, iw: 1, ih: 1, scale: 1 };

  function setSize(w, h, scale = size.scale) {
    w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
    const iw = Math.max(1, Math.round(w * scale)), ih = Math.max(1, Math.round(h * scale));
    size.w = w; size.h = h; size.scale = scale;
    camMat.uniforms.uRes.value.set(w, h);
    if (iw === size.iw && ih === size.ih && sceneRT.width === iw) return;
    size.iw = iw; size.ih = ih;
    sceneRT.setSize(iw, ih);
    const w4 = Math.max(1, Math.ceil(iw / 4)), h4 = Math.max(1, Math.ceil(ih / 4));
    const w8 = Math.max(1, Math.ceil(iw / 8)), h8 = Math.max(1, Math.ceil(ih / 8));
    b4a.setSize(w4, h4); b4b.setSize(w4, h4); b8a.setSize(w8, h8); b8b.setSize(w8, h8);
    camMat.uniforms.uScenePx.value.set(1 / iw, 1 / ih);
    brightMat.uniforms.uSrcTexel.value.set(1 / iw, 1 / ih);
  }

  function readProbe() {
    probeBusy = true;
    const done = () => {
      const x = (probeBuf[0] + probeBuf[1] / 255) / 255;
      lastE = Math.pow(2, x * 8 - 4);
      lastGain = probeBuf[2] / 255;
      probeBusy = false;
    };
    try {
      if (renderer.readRenderTargetPixelsAsync) {
        renderer.readRenderTargetPixelsAsync(probeRT, 0, 0, 1, 1, probeBuf).then(done, () => { probeBusy = false; });
      } else {
        renderer.readRenderTargetPixels(probeRT, 0, 0, 1, 1, probeBuf);
        done();
      }
    } catch (e) { probeBusy = false; }
  }

  function render(scene, camera, dt, opts = {}) {
    dt = Math.max(0, Math.min(dt || 0, 0.1));
    time += dt;
    const prevTarget = renderer.getRenderTarget();

    renderer.setRenderTarget(sceneRT);
    renderer.render(scene, camera);

    // AGC: meter, then adapt into the other 1x1 target.
    if (floatOK) {
      pass(lumMat, lumRT);
      const src = adapt[ping], dst = adapt[ping ^ 1];
      adaptMat.uniforms.tPrev.value = src.texture;
      adaptMat.uniforms.uDt.value = dt;
      adaptMat.uniforms.uReset.value = reset ? 1 : 0;
      pass(adaptMat, dst);
      ping ^= 1;
      reset = false;
      for (const m of agcMats) m.uniforms.tAdapt.value = dst.texture;
    }

    // Bloom: bright 1/4 -> blur 1/4 -> down 1/8 -> blur 1/8.
    pass(brightMat, b4a);
    blurMat.uniforms.tSrc.value = b4a.texture;
    blurMat.uniforms.uSrcTexel.value.set(1 / b4a.width, 1 / b4a.height);
    blurMat.uniforms.uOff.value = 1.5;
    pass(blurMat, b4b);
    blurMat.uniforms.tSrc.value = b4b.texture;
    blurMat.uniforms.uSrcTexel.value.set(1 / b4b.width, 1 / b4b.height);
    blurMat.uniforms.uOff.value = 1.0;
    pass(blurMat, b8a);
    blurMat.uniforms.tSrc.value = b8a.texture;
    blurMat.uniforms.uSrcTexel.value.set(1 / b8a.width, 1 / b8a.height);
    blurMat.uniforms.uOff.value = 1.5;
    pass(blurMat, b8b);

    // Camcorder pass to the screen.
    const u = camMat.uniforms;
    u.uTime.value = time;
    u.uFocus.value = Math.max(0, Math.min(1, opts.focusBlur || 0));
    u.uTrauma.value = Math.max(0, Math.min(1, opts.trauma || 0));
    u.uDarkGain.value = Math.max(0, Math.min(1, opts.darkGain || 0));
    pass(camMat, null);

    // AGC readback a few times a second (async, no stall where supported).
    probeTimer += dt;
    if (probeTimer >= 0.25 && !probeBusy) {
      probeTimer = 0;
      pass(probeMat, probeRT);
      readProbe();
    }
    renderer.setRenderTarget(prevTarget);
  }

  function dispose() {
    [sceneRT, b4a, b4b, b8a, b8b, lumRT, probeRT].concat(adapt || []).forEach((rt) => rt && rt.dispose());
    [lumMat, adaptMat, brightMat, blurMat, probeMat, camMat].forEach((m) => m.dispose());
    quad.geometry.dispose();
  }

  return {
    render,
    setSize,
    exposure: () => lastE,
    darkGain: () => lastGain,
    resetExposure: () => { reset = true; },
    size: () => Object.assign({}, size),
    hdr: floatOK,
    dispose,
  };
}
