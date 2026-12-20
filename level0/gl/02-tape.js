'use strict';

(function (root) {
  // Use the CPU tape's top-left coordinates for both inputs. Browser image
  // uploads have row zero at the top, our scene FBO has row zero at the bottom.
  const source = `#version 300 es
    precision highp float;
    precision highp int;
    uniform sampler2D picture;
    uniform ivec2 size;
    uniform bool old;
    uniform int left;
    out vec4 pixel;
    vec3 readAt(ivec2 q) {
      q.x = clamp(q.x, left, size.x - left - 1);
      if (!old) q.y = size.y - 1 - q.y;
      return texture(picture, (vec2(q) + .5) / vec2(size)).rgb;
    }
    float luma(vec3 c) { return floor(dot(round(c * 255.), vec3(77.,150.,29.)) / 256.); }
  `;
  // Same 4x4 highlight cells as feel/vhs.js. Accumulate positive luma first,
  // then two seven-wide boxes horizontally and two three-wide vertically.
  const collect = source + `
    void main() {
      ivec2 start = ivec2(gl_FragCoord.xy) * 4 + ivec2(left, 0);
      float glow = 0.;
      for (int y=0; y<4; y++) for (int x=0; x<4; x++) {
        ivec2 q = start + ivec2(x,y);
        if (q.x < size.x - left && q.y < size.y) glow += max(0., luma(readAt(q)) - 200.);
      }
      pixel = vec4(glow / (16. * 55.));
    }`;
  const blur = `#version 300 es
    precision highp float;
    uniform sampler2D cells;
    uniform vec2 axis;
    uniform int radius;
    out vec4 pixel;
    void main() {
      float sum = 0.;
      for (int i=-radius; i<=radius; i++)
        sum += texture(cells, (gl_FragCoord.xy + axis * float(i)) / vec2(textureSize(cells, 0))).r;
      pixel = vec4(sum / float(2*radius+1));
    }`;

  // 4x6 camera display glyphs, one hexadecimal nibble per row. Drawn after
  // the grade. The app can keep its safe-area-aware DOM display instead.
  const signal = source + `
    uniform bool tape, osd;
    uniform sampler2D bloom;
    uniform highp usampler2D noiseTable;
    uniform uint seed, frame;
    uniform float gain, wear, jitter;
    uniform int comb, head, k, seconds;
    uniform ivec2 roll;
    uint hash(uint n) {
      n = (n ^ (n >> 16)) * 0x85ebca6bu;
      n = (n ^ (n >> 13)) * 0xc2b2ae35u;
      return n ^ (n >> 16);
    }
    uint noiseAt(uint index) {
      return texelFetch(noiseTable, ivec2(index & 127u, (index >> 7) & 63u), 0).r;
    }
    bool glyph(ivec2 p, int h) {
      if (p.x < 0 || p.y < 0) return false;
      int pos = p.x / 6, y = p.y;
      int code = 0;
      const int P = 0xe99e88, L = 0x88888f, A = 0x699f99, Y = 0x996222, S = 0x78611e;
      if (y < 6 && pos < 6) {
        const int play[6] = int[6](P,L,A,Y,0,0x8cefec);
        code = play[pos];
      } else {
        y -= h - 6;
        if (y < 0 || y >= 6 || pos >= 10) return false;
        const int digit[10] = int[10](0x699996,0x262227,0xe1268f,0xe1611e,0x99f111,
          0xf8e11e,0x68e996,0xf11244,0x696996,0x699716);
        int counter[10] = int[10](S, P, 0, digit[seconds/3600%10], 0x020020,
          digit[seconds/600%6], digit[seconds/60%10], 0x020020, digit[seconds/10%6], digit[seconds%10]);
        code = counter[pos];
      }
      return p.x%6 < 4 && ((code >> (23 - y*4 - p.x%6)) & 1) != 0;
    }
    void main() {
      ivec2 p = ivec2(gl_FragCoord.xy);
      p.y = size.y - p.y - 1;
      if (!tape) { pixel = vec4(readAt(p), 1.); return; }
      if (p.x < left || p.x >= size.x - left) { pixel = vec4(0.,0.,0.,1.); return; }
      uint key = hash(hash(seed ^ (frame * 0x9e3779b1u)) ^ (uint(p.y) * 0x632be59bu));
      int off = int(floor(.5 + (float(key)/4294967296. - .5) * jitter)) + (p.y & 1) * comb;
      if (p.y >= head) off += 6 + int(key & 7u);
      float snow = 0.;
      if (p.y >= roll.x && p.y < roll.y) { off += 10 + int((key >> 3) & 31u); snow = .35; }
      int x = p.x - left;
      float glow = texture(bloom, (vec2(x,p.y) + .5) / (4. * vec2(textureSize(bloom,0)))).r * 255. * .85;
      ivec2 at = p - ivec2(off,0);
      float y = .25 * (luma(readAt(at - ivec2(1,0))) + 2. * luma(readAt(at)) + luma(readAt(at + ivec2(1,0))));
      y = y * gain + glow;
      // Delayed chroma box, with a fractional K/3 delay at the two ends.
      vec2 chroma = vec2(0.);
      int start = max(left, p.x - k/3) - k/2 - 1;
      float fraction = p.x - k/3 > left ? float(k%3) / 3. : 0.;
      for (int i=0; i<=k; i++) {
        vec3 c = readAt(ivec2(max(left,start+i) - off, p.y));
        float weight = i == 0 ? fraction : i == k ? 1. - fraction : 1.;
        chroma += (c.br*255. - luma(c)) * weight;
      }
      float u = 2. * float(x) / float(max(1,size.x-2*left-1)) - 1.;
      chroma = .86 * (chroma/float(k) + vec2(-.22,.10)*glow + vec2(-1.,1.)*floor(1.5*u*abs(u)+.5));
      uint base = key >> 13;
      uint n = noiseAt(base + uint(p.x));
      uint group = noiseAt(base + uint(p.x - (x & 7)));
      chroma += (vec2((group>>8)&1u, (group>>9)&1u)*2. - 1.) * (1. + 3.*wear);
      float grain = (.35 + .9*wear) * (.5 + .5*gain) * (float(n & 15u) - 7.5);
      y += grain * (358. - min(255.,floor(y))) / 256.;
      vec3 rgb = vec3(chroma.y, -dot(chroma, vec2(29.,77.))/150., chroma.x) + y;
      rgb = clamp(round(mix(rgb, vec3(float((n>>16)&255u)), snow))/255., 0., 1.);
      rgb = .018 + .962 * pow(rgb, vec3(1.18));
      rgb = vec3(1.02,1.,.95) * pow(rgb, vec3(.96,1.,1.10));
      if (osd) {
        int s = max(1, size.y/210);
        ivec2 loc = ivec2(x,p.y) - ivec2(10,9)*s;
        int height = size.y/s - 18;
        if (glyph(loc/s, height)) rgb = mix(rgb, vec3(.94,.94,.90), .90);
        else if (glyph((loc-1)/s, height)) rgb *= .42;
      }
      pixel = vec4(rgb,1.);
    }`;

  // feel/vhs.js keeps this table private. Generate the identical words once,
  // including the signed JS multiplications, and transfer all bits as R32UI.
  function noise(i) {
    let n = i * 0x9e3779b1 + 0x7f4a7c15;
    n = Math.imul(n ^ n >>> 16, 0x85ebca6b);
    n = Math.imul(n ^ n >>> 13, 0xc2b2ae35);
    return n ^ n >>> 16;
  }

  function install(S) {
    const { gl } = S;
    const highlights = S.program(S.quad, collect), smooth = S.program(S.quad, blur), display = S.program(S.quad, signal);
    const image = S.texture(1, gl.LINEAR);
    S.texture(2);
    const words = Uint32Array.from({ length: 8192 }, (_, i) => noise(i));
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32UI, 128, 64, 0, gl.RED_INTEGER, gl.UNSIGNED_INT, words);
    S.bytes += words.byteLength;
    const glow = [S.target(3), S.target(4)];
    let bytes = 0, frame = 0, start;
    const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    S.display = ({ vhs = true, tape = {} }, old, w, h) => {
      if (old) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, image);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, old);
        S.bytes += old.width * old.height * 4 - bytes;
        bytes = old.width * old.height * 4;
      }
      const x0 = vhs ? Math.max(0, Math.round((w - h * 4/3) / 2)) : 0;
      const vis = w - 2*x0;
      function sourceUniforms(u) {
        gl.uniform1i(u.picture, old ? 1 : 0);
        gl.uniform1i(u.old, !!old);
        gl.uniform1i(u.left, x0);
        gl.uniform2i(u.size, w, h);
      }
      if (vhs) {
        const gw = Math.ceil(vis/4), gh = Math.ceil(h/4);
        glow[0](gw, gh);
        sourceUniforms(highlights());
        draw();
        const u = smooth();
        for (let i = 0; i < 4; i++) {
          glow[1-(i&1)](gw, gh);
          gl.uniform1i(u.cells, 3 + (i&1));
          gl.uniform2f(u.axis, i < 2 ? 1 : 0, i < 2 ? 0 : 1);
          gl.uniform1i(u.radius, i < 2 ? 3 : 1);
          draw();
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      const u = display();
      sourceUniforms(u);
      gl.uniform1i(u.tape, vhs);
      gl.uniform1i(u.noiseTable, 2);
      gl.uniform1i(u.bloom, 3);
      if (vhs) {
        start ??= performance.now();
        const { still, seed = 0, gain = 1, wear = .08, yawRate = 0, kf = .5 } = tape;
        const speed = Math.abs(yawRate);
        const comb = !still && speed > 25 ? Math.round(Math.max(-12, Math.min(12, yawRate/60 * vis*kf * Math.PI/180))) : 0;
        const rows = h >= 8 && !still && tape.roll > 0 ? Math.round(.08*h) : 0;
        const begin = Math.round(h * (.85 - .06*(tape.rollAge|0)) - rows/2);
        gl.uniform1i(u.osd, tape.osd !== false);
        gl.uniform1i(u.seconds, Math.floor((tape.tapeMs ?? (performance.now()-start))/1000));
        gl.uniform1ui(u.seed, seed);
        gl.uniform1ui(u.frame, still ? 0 : (tape.frame ?? frame++));
        gl.uniform1f(u.gain, gain); gl.uniform1f(u.wear, wear);
        gl.uniform1f(u.jitter, still ? 0 : 2 * (.35 + 1.1*wear + .004*speed));
        gl.uniform1i(u.comb, comb);
        gl.uniform1i(u.head, h < 8 ? h : h - Math.max(3, Math.round(.015*h)));
        gl.uniform2i(u.roll, begin, begin+rows);
        gl.uniform1i(u.k, Math.max(3, Math.round(vis/48)|1));
      }
      draw();
    };
  }
  (root.Level0GLParts || (root.Level0GLParts = {}))['02-tape'] = install;
})(window);
