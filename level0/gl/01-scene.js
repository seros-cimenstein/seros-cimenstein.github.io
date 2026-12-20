'use strict';

(function (root) {
  const vertex = `#version 300 es
    precision highp float;
    precision highp int;
    layout(location=0) in vec3 pos;
    layout(location=1) in vec4 normal;
    layout(location=2) in uint material;
    layout(location=3) in uint zone;
    layout(location=4) in float lip;
    uniform highp sampler2D zones;
    uniform mat3 camera;
    uniform vec3 tile, eye;
    uniform vec4 lens;
    uniform float shift;
    out vec3 ray;
    out vec2 uv;
    out float above;
    flat out vec3 n;
    flat out int mat;
    flat out float room;
    void main() {
      // Add the exact whole-tile displacement BEFORE subtracting the
      // fractional eye so both copies of a seam produce the same clip point.
      ray = (tile + pos) - eye;
      vec3 p = camera * ray;
      // SwiftShader drops some triangles with a vertex exactly on w=0,
      // notably at 45-degree turns in the collar. Keep that point behind
      // the near clip plane (.025 m), but give the divide a finite limit.
      if (abs(p.z) < .00001) p.z = .00001;
      gl_Position = vec4(p.xy * lens.xy, p.z * lens.z + lens.w, p.z);
      gl_Position.y -= shift * p.z;
      mat = int(material);
      n = normal.xyz;
      vec4 z = texelFetch(zones, ivec2(0, zone), 0);
      above = mat == 5 ? lip : pos.y - z.x;
      room = z.w;
      // Wallpaper and carpet repeat every half metre; all tile and band
      // origins are exact multiples. Acoustic tile phase comes from the zone.
      if (mat == 2 || mat == 8) uv = room < .5 ? pos.xz * 2. : pos.xz / z.yz + texelFetch(zones, ivec2(1, zone), 0).xy;
      else if (abs(n.y) > .5) uv = pos.xz * 2.;
      else uv = vec2(abs(n.x) > .5 ? pos.z : pos.x, -pos.y) * 2.;
    }`;

  const fragment = `#version 300 es
    precision highp float;
    precision highp int;
    uniform highp sampler2DArray finish;
    uniform vec4 skirt;
    uniform vec3 fog;
    uniform vec2 screen;
    uniform mat3 camera;
    uniform vec4 lens;
    uniform float shift;
    uniform float reach, fade;
    uniform bool depth;
    in vec3 ray;
    in vec2 uv;
    in float above;
    flat in vec3 n;
    flat in int mat;
    flat in float room;
    out vec4 pixel;
    void main() {
      if (fade != 0.) {
        float threshold = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
        if (fade > 0. ? threshold >= fade : threshold < -fade) discard;
      }
      // Rasterizers may snap the projected vertices to as little as 1/16
      // pixel. At grazing angles the interpolated position can then be cm
      // away along the plane. Use the winning fragment's plane distance at
      // the true pixel centre for both haze and the linear depth target.
      vec3 dir = normalize(vec3((2.*gl_FragCoord.xy/screen - 1. + vec2(0.,shift))/lens.xy, 1.) * camera);
      vec3 plane = abs(n.y) > 0. && abs(n.y) < 1. ? normalize(cross(dFdx(ray), dFdy(ray))) : n;
      float d = abs(dot(plane,ray) / dot(plane,dir));
      if (depth) {
        uint mm = uint(round(d * 1000.));
        pixel = vec4(uvec3(mm, mm >> 8, mm >> 16) & 255u, 255u) / 255.;
        return;
      }
      bool carpet = mat == 1 || mat == 4 || mat == 5;
      float layer = mat == 2 || mat == 8 ? 2. : carpet ? 1. : 0.;
      vec3 colour = texture(finish, vec3(uv, layer)).rgb;
      float light = .91 - .14 * abs(n.x) + .045 * n.z + .035 * n.x;
      if (mat == 2) {
        light = .87;
        // A flush lens in the suspended grid. No spill or bake in this phase.
        if (room > .5 && all(equal(mod(floor(uv), vec2(4., 5.)), vec2(0.)))) {
          vec2 a = abs(fract(uv) - .5);
          if (a.x < .29 && a.y < .46) {
            colour = (a.x < .255 && a.y < .425) ? vec3(.97, .97, .88) : vec3(.47, .45, .38);
            light = 1.;
          }
        }
      } else if (carpet) {
        // The carpet folds round the top of each riser. Without the lip
        // all steps above eye level merge into one vertical brown face.
        light = mat == 5 ? .73 + .26 * clamp(.5 + (22. - above)/max(1.,fwidth(above)), 0., 1.) : 1.02;
      } else if (mat == 0 || mat == 6) {
        float aa = max(.0001, fwidth(above));
        float base = abs(above - .5 * skirt.w) - .5 * skirt.w;
        colour = mix(colour, skirt.rgb, clamp(.5 - base / aa, 0., 1.));
        colour *= 1. - .32 * clamp(.5 - (abs(above - skirt.w) - .008) / aa, 0., 1.);
      } else if (mat == 3 || mat == 8) light *= .68;
      else colour = vec3(.51, .45, .31);
      if (room < .5) {
        // The shared Z is the classic camera's ambient-only room. Match its
        // brighter ceiling, fixed haze, vignette and tone, without a bake.
        float ambient = mat == 2 || mat == 8 ? .27 + .5*room :
          carpet ? room : room * (1.16 + .18 * above);
        vec3 linear = colour * ambient * vec3(1.,.985,.9);
        linear = mix(vec3(.17,.14,.065), linear, exp(-.055*d));
        vec2 q = 2.*gl_FragCoord.xy/screen - 1.;
        linear *= (1.-.2*q.x*q.x)*(1.-.28*q.y*q.y);
        pixel = vec4(pow(1.-exp(-1.9*linear), vec3(.92)),1.);
      } else {
        float mist = reach > 0. ? smoothstep(0., reach, d) : 0.;
        pixel = vec4(mix(colour * light, fog, mist), 1.);
      }
    }`;

  function materials(S) {
    const { gl } = S;
    const src = { Arch: root.Arch, rng: root.Arch.rng };
    root.Level0Parts['08-textures'](src);
    const t = gl.createTexture(), target = gl.TEXTURE_2D_ARRAY;
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(target, t);
    gl.texStorage3D(target, 7, gl.RGBA8, 64, 64, 3);
    const rgba = new Uint8ClampedArray(64 * 64 * 4);
    [src.WALL, src.CARPET, src.CEILING].forEach(({ size, tex }, layer) => {
      for (let y = 0, i = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
        const at = (Math.floor(y * size / 64) * size + Math.floor(x * size / 64)) * 3;
        for (let c = 0; c < 3; c++) rgba[i++] = tex[at + c] * 255;
        rgba[i++] = 255;
      }
      gl.texSubImage3D(target, 0, 0, 0, layer, 64, 64, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    });
    gl.generateMipmap(target);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(target, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    S.bytes += 3 * 4 * (64 * 64 * 4 - 1) / 3;
    S.cleanup.push(() => gl.deleteTexture(t));
    return [...src.SKIRT_RGB.subarray(0, 3), src.SKIRT_H[0]];
  }

  // Each face owns its indices. Join the triangles of each riser to find
  // its true top edge, even on irregular flights and split tile seams.
  function nosing({ mat, idx, pos }) {
    const group = new Uint32Array(mat.length), lip = new Uint8Array(mat.length);
    function highest(i) {
      while (group[i] !== i) i = group[i] = group[group[i]];
      return i;
    }
    for (let i = 0; i < group.length; i++) group[i] = i;
    for (let j = 0; j < idx.length; j += 3) if (mat[idx[j]] === 5) {
      const a = highest(idx[j]), b = highest(idx[j+1]), c = highest(idx[j+2]);
      const hi = pos[a*3+1] > pos[b*3+1] ? a : b;
      group[a] = group[b] = group[c] = pos[c*3+1] > pos[hi*3+1] ? c : hi;
    }
    for (let i = 0; i < group.length; i++) if (mat[i] === 5) {
      lip[i] = Math.min(255, Math.round((pos[highest(i)*3+1] - pos[i*3+1])*1000));
    }
    return lip;
  }

  function upload(S, { mesh, spans }) {
    const { pos, nrm, mat, zone, idx, origin } = mesh;
    const { gl } = S, vao = gl.createVertexArray(), buffers = [];
    gl.bindVertexArray(vao);
    let bytes = 0;
    function buffer(data, loc, size, type) {
      const b = gl.createBuffer(), target = loc === undefined ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER;
      buffers.push(b);
      bytes += data.byteLength;
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      if (loc === undefined) return;
      gl.enableVertexAttribArray(loc);
      if (loc < 2 || loc === 4) gl.vertexAttribPointer(loc, size, type, loc === 1, 0, 0);
      else gl.vertexAttribIPointer(loc, size, type, 0, 0);
    }
    buffer(pos, 0, 3, gl.FLOAT);
    buffer(nrm, 1, 4, gl.BYTE);
    buffer(mat, 2, 1, gl.UNSIGNED_BYTE);
    buffer(zone, 3, 1, gl.UNSIGNED_SHORT);
    if (mat.includes(5)) buffer(nosing(mesh), 4, 1, gl.UNSIGNED_BYTE);
    buffer(idx);
    gl.bindVertexArray(null);
    // Two RGBA texels per tile-local zone. Reduce the ceiling grid in whole
    // millimetres on the CPU before passing it to the vertex shader.
    const rows = Math.max(1, spans.zones.length / 13);
    const data = new Float32Array(rows * 8), z = {};
    function phase(at, offset, pitch, repeat) {
      const mm = Math.round(pitch * 1000);
      return (at * 1000 - Math.round(offset * 1000)) % (mm * repeat) / mm;
    }
    for (let i = 0; i < rows; i++) {
      root.WorldSpans.zone(spans, i, z);
      data.set([z.datum - origin[1], z.tileX, z.tileZ, z.circuit === -1 ? .02 : 1,
        phase(origin[0], z.offsetX, z.tileX, 4), phase(origin[2], z.offsetZ, z.tileZ, 5)], i * 8);
    }
    const zones = gl.createTexture();
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, zones);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 2, rows);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 2, rows, gl.RGBA, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    bytes += data.byteLength;
    S.bytes += bytes;
    function free() {
      gl.deleteVertexArray(vao);
      for (const b of buffers) gl.deleteBuffer(b);
      gl.deleteTexture(zones);
      S.bytes -= bytes;
    }
    return { vao, zones, free };
  }

  // Same positive-Z-forward camera as render/10-raycaster.js. Column-major.
  function view(yaw, pitch, roll) {
    const deg = Math.PI / 180;
    const a = yaw * deg, b = pitch * deg, g = roll * deg;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
    return [cg*ca+sg*sb*sa, sg*ca-cg*sb*sa, cb*sa, -sg*cb, cg*cb, sb,
      -cg*sa+sg*sb*ca, -sg*sa-cg*sb*ca, cb*ca];
  }

  // Plane tests against the nearest possible point of a 32 x 28 x 32
  // tile box. Return distance squared for the front-to-back traversal.
  function frustum(eye, R, sx, sy, range) {
    const planes = [];
    for (const [i, s] of [[0,sx],[0,-sx],[1,sy],[1,-sy],[0,0]]) {
      const x = R[2] + R[i]*s, y = R[5] + R[i+3]*s, z = R[8] + R[i+6]*s;
      planes.push([x,y,z,16*Math.abs(x) + 14*Math.abs(y) + 16*Math.abs(z)]);
    }
    return ([ox,oy,oz]) => {
      const x = ox + 16 - eye[0], y = oy + 14 - eye[1], z = oz + 16 - eye[2];
      const d = Math.max(0,Math.abs(x)-16)**2 + Math.max(0,Math.abs(y)-14)**2 + Math.max(0,Math.abs(z)-16)**2;
      if (d > range * range) return -1;
      for (const p of planes) if (x*p[0] + y*p[1] + z*p[2] + p[3] < 0) return -1;
      return d;
    };
  }

  function install(S) {
    const { gl } = S, tiles = root.WorldTiles;
    const use = S.program(vertex, fragment), skirt = materials(S);
    const gpu = new Map(), fading = new Map();
    const fog = [.31, .285, .195];
    let drawn = 0, tris = 0, late = 0;
    function drop(key) {
      gpu.get(key)?.free();
      gpu.delete(key);
      fading.delete(key);
    }
    S.unsubscribe = tiles.onRelease(drop);
    S.cleanup.push(() => { for (const key of gpu.keys()) drop(key); });
    S.sceneStats = () => ({ uploaded: gpu.size, drawn, tris, lateFades: late });
    S.keepCoarse = key => fading.has(key) || gpu.get(key)?.last === S.frames - 1;

    S.drawScene = ({ eye, yaw = 0, pitch = 0, roll = 0, fov = 90, shift = 0, haze = 64, depth = false, clear }, w, h) => {
      const R = view(yaw, pitch, roll);
      const sx = 1 / Math.tan(fov * Math.PI / 360), sy = sx * w / h;
      const reach = haze === true ? 64 : Number(haze);
      const far = reach || 256, near = .025;
      // Principal-point shift is measured in image heights, positive down.
      // Keep both sides of the shifted view inside the culling planes.
      const distance = frustum(eye, R, sx, sy / (1 + 2*Math.abs(shift)), far);
      const selected = new Map();
      for (const item of tiles.values()) {
        const { tx, tz, band, lod, origin, rev } = item.mesh;
        const d = distance(origin);
        if (d < 0) continue;
        const id = `${tx},${tz},${band}`;
        let pair = selected.get(id);
        if (!pair || rev > pair.rev) {
          pair = { rev, d };
          selected.set(id, pair);
        }
        if (rev === pair.rev) pair[lod] = item;
      }
      const u = use();
      const base = eye.map(Math.floor);
      gl.uniformMatrix3fv(u.camera, false, R);
      gl.uniform3f(u.eye, eye[0]-base[0], eye[1]-base[1], eye[2]-base[2]);
      gl.uniform4f(u.lens, sx, sy, (far+near)/(far-near), -2*far*near/(far-near));
      gl.uniform1f(u.shift, 2*shift);
      gl.uniform1i(u.finish, 5); gl.uniform1i(u.zones, 6);
      gl.uniform4fv(u.skirt, skirt);
      gl.uniform3fv(u.fog, fog); gl.uniform1f(u.reach, reach);
      gl.uniform1i(u.depth, depth);
      gl.uniform2f(u.screen, w, h);
      gl.clearColor(...(clear || (depth ? [0,0,0] : fog)), 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE); gl.frontFace(gl.CW);
      gl.activeTexture(gl.TEXTURE6);
      drawn = tris = 0;
      function draw({ key, mesh }, fade = 0) {
        if (!mesh.idx.length) return;
        let record = gpu.get(key);
        if (!record) {
          record = upload(S, { mesh, spans: tiles.spansFor(key) });
          gpu.set(key, record);
        }
        record.last = S.frames;
        const o = mesh.origin;
        gl.uniform3f(u.tile, o[0]-base[0], o[1]-base[1], o[2]-base[2]);
        gl.uniform1f(u.fade, fade);
        gl.bindTexture(gl.TEXTURE_2D, record.zones);
        gl.bindVertexArray(record.vao);
        gl.drawElements(gl.TRIANGLES, mesh.idx.length, gl.UNSIGNED_INT, 0);
        drawn++; tris += mesh.counts.tris;
      }
      const now = performance.now();
      for (const pair of Array.from(selected.values()).sort((a, b) => a.d - b.d)) {
        const full = pair[0], coarse = pair[1];
        if (full && coarse && !depth && S.keepCoarse(coarse.key)) {
          if (!fading.has(coarse.key)) { fading.set(coarse.key, now); late++; }
          const t = Math.max(.0001, (now - fading.get(coarse.key)) / 1000);
          if (t < 1) { draw(full, t); draw(coarse, -t); continue; }
          fading.delete(coarse.key);
        }
        draw(full || coarse);
      }
      for (const key of fading.keys()) if (gpu.get(key)?.last !== S.frames) fading.delete(key);
      gl.bindVertexArray(null);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    };
  }
  (root.Level0GLParts || (root.Level0GLParts = {}))['01-scene'] = install;
})(window);
