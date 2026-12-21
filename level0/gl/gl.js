/* Roam's one WebGL2 canvas. attach(canvas) returns false without WebGL2.
   frame({eye:[x,y,z] in metres, yaw, pitch, roll, fov, shift, old, oldWeight,
   vhs, haze, tape}): angles in degrees as in Level0.setRotation, horizontal
   FOV, optional shift in image heights (+down). haze:'today' (64 m) or 'thin'
   (160 m, default), false disables it; a number overrides the clip radius.
   ?haze=today or ?haze=thin sets both frame and stream defaults.
   oldWeight flips 0/1; upload ImageData before applying the same tape to either.
   Pass tape:{...vhsParams, osd:false} under the existing DOM counter.
   resize(width,height,touch) sizes moving frames; stats() includes gpuBytes.
   Start stream(eye,haze) on entering the Z's first leg. Don't switch in the
   middle leg until it returns true. Keep streaming as you walk; clearStream()
   drops those requests. Rendering alone never starts generation on the tour.

   Look checklist (sources under render/):
   - 07-lighting.js:429-456,481-498,753-765,804,873,938-976 -> world/55-bake.js:
     troffer reach & falloff, cut diffusion, floor contact and exposure.
     01-scene adds area gain and finish fill from the palette, and multiplies
     the unsteady share and lens together (app/09-roam.js:68-83).
   - 08-textures.js:22-234 + 10-raycaster.js:188-201,282-296,309-342,
     665-714,765-812: wallpaper joints, stain, trim at datum, stair crevices,
     nosing, and the exposed carpet/slab/plenum section around openings.
     Wall height follows the local floor/ceiling, not the datum.
     fin selects the shared wall, floor (including pile), ceiling, dado,
     skirt, fixture and gloss. A wing edge fades each at a different depth.
   - 10-raycaster.js:363-438,461-466: cream acoustic tiles, frost, metal rim,
     prism, tubes, halo. Taller rooms pick up more local spill near the roof.
   - 10-raycaster.js:204-226: one quarter-size mirror for both gloss and water.
   - 09-tone.js:9-37 and 10-raycaster.js:130-132,468-489: tint, haze,
     vignette, static ordered grain and the original 1024-entry tone table.
   - 02-tape.js: feel/vhs.js:5-241, both scene FBO and ray-caster uploads. */
'use strict';

window.Level0GL = (function (root) {
  const limit = 96 * 1024 * 1024;
  const parts = ['04-figures', '01-scene', '02-tape', '03-stream'];
  let haze = new URLSearchParams(root.location.search).get('haze') === 'today' ? 'today' : 'thin';
  function setDistance(metres) {
    if (![64,96,160].includes(metres)) throw RangeError('Unknown view distance');
    haze = metres === 64 ? 'today' : metres === 160 ? 'thin' : metres;
    if (S) S.haze = haze;
  }
  function range(mode = haze) {
    return typeof mode === 'number' ? mode : mode === false ? 0 : mode === 'today' ? 64 : 160;
  }
  let canvas, gl, S, offline = false, generation = 0, unsubscribeSwap;
  let scale = 1, budget = 22, lastResize = 0;
  const sample = new Uint8Array(4), times = [];
  const quad = `#version 300 es
    void main() {
      vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
      gl_Position = vec4(corner * 2. - 1., 0., 1.);
    }`;

  // Link all programs on attachment. Defer the blocking link-status query
  // until first use, so compilation can overlap the trip through the collar.
  function program(vertex, fragment) {
    const p = gl.createProgram();
    const shaders = [gl.createShader(gl.VERTEX_SHADER), gl.createShader(gl.FRAGMENT_SHADER)];
    gl.shaderSource(shaders[0], vertex); gl.shaderSource(shaders[1], fragment);
    for (const s of shaders) { gl.compileShader(s); gl.attachShader(p, s); }
    gl.linkProgram(p);
    S.cleanup.push(() => { for (const s of shaders) gl.deleteShader(s); gl.deleteProgram(p); });
    let uniforms;
    return () => {
      if (!uniforms) {
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          throw Error([gl.getProgramInfoLog(p), ...shaders.map(s => gl.getShaderInfoLog(s))].join('\n'));
        }
        uniforms = {};
        const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < count; i++) {
          const { name } = gl.getActiveUniform(p, i);
          uniforms[name] = gl.getUniformLocation(p, name);
        }
      }
      gl.useProgram(p);
      return uniforms;
    };
  }

  function texture(unit, filter = gl.NEAREST) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    S.cleanup.push(() => gl.deleteTexture(t));
    return t;
  }

  function target(unit, depth, rgba = depth) {
    const t = texture(unit, gl.LINEAR), f = gl.createFramebuffer();
    const d = depth && gl.createRenderbuffer();
    S.cleanup.push(() => { gl.deleteFramebuffer(f); if (d) gl.deleteRenderbuffer(d); });
    let width = 0, height = 0;
    function bind(w, h) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.viewport(0, 0, w, h);
      if (w === width && h === height) return;
      S.bytes += (w * h - width * height) * (d ? 8 : rgba ? 4 : 1);
      width = w; height = h;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, rgba ? gl.RGBA8 : gl.R8, w, h, 0, rgba ? gl.RGBA : gl.RED, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      if (d) {
        gl.bindRenderbuffer(gl.RENDERBUFFER, d);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
      }
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('GL frame target incomplete');
    }
    bind.texture = t;
    return bind;
  }

  function setup() {
    offline = false;
    times.length = lastResize = 0;
    S = { gl, bytes: 0, frames: 0, cleanup: [], program, texture, target, quad, gpuBytes, haze, range };
    gl.disable(gl.DITHER); // includes the millimetre depth read-back
    S.sceneTarget = target(0, true);
    for (const name of parts) {
      const install = root.Level0GLParts?.[name];
      if (!install) throw Error(`gl.js: load ${name}.js first`);
      install(S);
    }
    generation++;
    return true;
  }

  function onLoss(e) {
    e.preventDefault();
    offline = true;
    // A lost context invalidates all GL objects. Keep the worker and its
    // resident tiles; VAOs will be uploaded again on demand after restoration.
    S.unsubscribe();
  }
  function onRestore() {
    const stream = S.streamState;
    try {
      setup();
      S.streamState = stream;
    } catch (error) {
      offline = true;
      console.error('WebGL restore:', error);
    }
  }
  function attach(el) {
    release();
    gl = el.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!gl) return false;
    canvas = el;
    canvas.addEventListener('webglcontextlost', onLoss);
    canvas.addEventListener('webglcontextrestored', onRestore);
    unsubscribeSwap = root.WorldTiles.onSwap?.(replaced => {
      for (const pair of S.streamState.values()) {
        for (let i=0;i<pair.length;i++) if (replaced.has(pair[i])) pair[i] = replaced.get(pair[i]);
      }
    });
    scale = 1;
    return setup();
  }
  function release() {
    if (!canvas) return;
    canvas.removeEventListener('webglcontextlost', onLoss);
    canvas.removeEventListener('webglcontextrestored', onRestore);
    unsubscribeSwap?.();
    S.clearStream?.();
    S.unsubscribe?.();
    if (!lost()) {
      gl.bindVertexArray(null); gl.useProgram(null);
      for (const free of S.cleanup) free();
    }
    gl = S = canvas = null;
    times.length = 0;
  }
  function lost() { return !gl || offline || gl.isContextLost(); }

  // Include two RGBA surfaces for the drawing buffer and compositor. This
  // accounts for our allocations, not vendor overhead or other canvas users.
  function gpuBytes() { return !S || offline ? 0 : S.bytes + canvas.width * canvas.height * 8; }
  function stats() {
    return { gpuBytes: gpuBytes(), limit, scale, budget, missing: S?.missing ?? 0,
      warmed: S?.warmed ?? 0, ...(S && S.sceneStats()) };
  }
  function gpuMs() {
    if (!times.length) return 0;
    const ordered = times.slice().sort((a, b) => a - b);
    return ordered[ordered.length >> 1];
  }
  function resize(width, height, touch = false) {
    if (lost() || width < 1 || height < 1) return;
    budget = touch ? 18 : 22;
    const ms = gpuMs();
    if (S.frames - lastResize >= 12 && times.length >= 3 && (ms > budget * 1.08 || ms < budget * .80)) {
      const step = Math.max(.65, Math.min(1.1, Math.sqrt(.94 * budget / ms)));
      scale = Math.max(.28, Math.min(1, scale * step));
      lastResize = S.frames;
    }
    const ratio = scale * Math.min(1, Math.sqrt((touch ? 520000 : 1200000) / (width * height)));
    const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }

  function frame(options) {
    if (lost()) return false;
    const { old, oldWeight = old ? 1 : 0 } = options;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    if (options.eye) S.inView = S.visible(options,w,h);
    if (oldWeight < 1) {
      S.sceneTarget(w, h);
      S.drawScene(options, w, h);
    }
    if (oldWeight > 0 && !old) throw Error('Level0GL: missing ray-caster image');
    S.display(options, oldWeight > 0 ? old : null, w, h);
    if (gpuBytes() > limit) throw Error('Level0GL: GPU budget exceeded');
    // Measure between synchronized checkpoints, not just CPU submission.
    // Averaging the four frames in each interval charges the stall to all
    // four (a median of individual, mostly unsynchronized gaps would lose it).
    if ((S.frames++ & 3) === 0) {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sample);
      const now = performance.now();
      if (S.time !== undefined) {
        times.push((now - S.time) / 4);
        if (times.length > 5) times.shift();
      }
      S.time = now;
    }
    return true;
  }
  return { attach, frame, resize, gpuMs, lost, release, stats,
    generation: () => generation, distance: () => range(), setDistance,
    get figures() { return S?.figures; },
    stream: (eye, haze, camera) => !lost() && S.stream(eye, haze, camera), clearStream: () => S?.clearStream() };
})(window);
