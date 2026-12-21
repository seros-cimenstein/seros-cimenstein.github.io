'use strict';

(function (root) {
  // Use the CPU tape's top-left coordinates for both inputs. Browser image
  // uploads have row zero at the top, our scene FBO has row zero at the bottom.
  const source = `#version 300 es
    precision highp float;
    precision highp int;
    uniform highp sampler2D picture;
    uniform ivec2 size;
    uniform bool old;
    uniform int left, last;
    out vec4 pixel;
    vec3 readAt(ivec2 q) {
      q.x = clamp(q.x, left, last);
      if (!old) q.y = size.y - 1 - q.y;
      return texture(picture, (vec2(q) + .5) / vec2(size)).rgb;
    }
    int luma(ivec3 c) { return (77*c.r+150*c.g+29*c.b) >> 8; }
  `;
  // Sum the four box passes in integers. The largest value is
  // 16*55*7*7*3*3; R8 at each pass used to clip low-level glare.
  const packed = `
    vec3 packSum(int a) { return vec3(ivec3(a,a>>8,a>>16)&255)/255.; }
    int unpackSum(highp sampler2D t, ivec2 at) {
      ivec2 q = clamp(at,ivec2(0),textureSize(t,0)-1);
      ivec3 c = ivec3(round(texelFetch(t,q,0).rgb*255.));
      return c.r + 256*c.g + 65536*c.b;
    }`;
  const collect = source + packed + `
    void main() {
      ivec2 start = ivec2(gl_FragCoord.xy)*4 + ivec2(left,0);
      int glow = 0, meter = 0;
      for (int y=0; y<4; y++) for (int x=0; x<4; x++) {
        ivec2 q = start + ivec2(x,y);
        if (q.x > last || q.y >= size.y) continue;
        int value = luma(ivec3(round(255.*readAt(q))));
        if (x+y == 0) meter = value;
        glow += max(0, value - 200);
      }
      pixel = vec4(packSum(glow),float(meter)/255.);
    }`;
  const blur = `#version 300 es
    precision highp float;
    precision highp int;
    uniform highp sampler2D cells;
    uniform ivec2 axis;
    uniform int radius;
    out vec4 pixel;
    ${packed}
    void main() {
      int sum = 0;
      for (int i=-radius; i<=radius; i++) sum += unpackSum(cells,ivec2(gl_FragCoord.xy)+axis*i);
      pixel = vec4(packSum(sum),1.);
    }`;

  // Mirror app/09-roam.js's automatic gain without a frame-sized readback.
  // Sample a stratified subset of the meter cells, update one R8 texel.
  const meter = `#version 300 es
    precision highp float;
    uniform highp sampler2D cells, previous;
    out vec4 pixel;
    void main() {
      float sum = 0.;
      for (int i=0; i<384; i++) {
        vec2 q = (vec2(i%24,i/24)+.5)/vec2(24.,16.);
        sum += texture(cells,q).a;
      }
      float target = clamp(.32 / max(.05,sum/384.),.8,1.15);
      float old = .75 + .5*texelFetch(previous,ivec2(0),0).r;
      pixel = vec4((mix(old,target,.12)-.75)*2.);
    }`;

  // 4x6 camera display glyphs, one hexadecimal nibble per row. Drawn after
  // the grade. The app can keep its safe-area-aware DOM display instead.
  const signal = source + packed + `
    uniform bool tape, osd, autoGain;
    uniform highp sampler2D bloom, exposure;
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
    // Fixed point at four fractional bits, including the order of
    // rounding: interpolate down, round, then advance 1/4 cell in X.
    int columnLight(ivec2 cell, float fy) {
      float a = float(unpackSum(bloom,cell)), b = float(unpackSum(bloom,cell+ivec2(0,1)));
      return int(mix(a,b,fy)*(3468./388080.)+.5);
    }
    ivec3 decode(int x, int y, int off, int scale) {
      x = clamp(x,left,last);
      ivec3 c = ivec3(round(readAt(ivec2(x-off,y))*255.));
      int l = luma(c);
      vec2 uv = (vec2(x-left,y)-1.5)*.25;
      ivec2 cell = ivec2(floor(uv));
      int a = columnLight(cell,fract(uv.y)), b = columnLight(cell+ivec2(1,0),fract(uv.y));
      int glow = a + int(floor(float(b-a)*fract(uv.x)));
      return ivec3(((l*scale)>>8)+glow,16*(c.b-l)-((225*glow)>>10),16*(c.r-l)+((102*glow)>>10));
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
      if (p.x < left || p.x > last) { pixel = vec4(0.,0.,0.,1.); return; }
      uint key = hash(hash(seed ^ (frame * 0x9e3779b1u)) ^ (uint(p.y) * 0x632be59bu));
      int off = int(floor(.5 + (float(key)/4294967296. - .5) * jitter)) + (p.y & 1) * comb;
      if (p.y >= head) off += 6 + int(key & 7u);
      float snow = 0.;
      if (p.y >= roll.x && p.y < roll.y) { off += 10 + int((key >> 3) & 31u); snow = .35; }
      int x = p.x-left;
      float amp = autoGain ? .75+.5*texelFetch(exposure,ivec2(0),0).r : gain;
      int scale = int(amp*4096.+.5);
      int y = (decode(p.x-1,p.y,off,scale).x + 2*decode(p.x,p.y,off,scale).x +
               decode(p.x+1,p.y,off,scale).x) >> 2;
      // Interpolate the two delayed K-wide boxes in integer thirds.
      int start = max(left,p.x-k/3)-k/2-1;
      int fraction = p.x-k/3 > left ? k%3 : 0;
      ivec2 sum = ivec2(0);
      for (int i=0; i<=k; i++) {
        int weight = i == 0 ? fraction : i == k ? 3-fraction : 3;
        sum += weight * decode(start+i,p.y,off,scale).yz;
      }
      ivec2 chroma = (sum*int(32768./float(3*k)+.5)+16384) >> 15;
      float u = 2.*float(x)/float(max(1,last-left))-1.;
      float kept = 1.-snow;
      int edge = int(floor(1.5*u*abs(u)+.5))*int(256.*.86*kept+.5);
      uint base = key >> 13;
      uint n = noiseAt(base + uint(p.x));
      uint group = noiseAt(base + uint(p.x - (x & 7)));
      ivec2 signs = ivec2((group>>8)&1u,(group>>9)&1u)*2-1;
      chroma = ((chroma*int(4096.*.86*kept+.5)) >> 8) + ivec2(-edge,edge)
        + signs*int(256.*(1.+3.*wear)*kept+.5);
      float noiseY = (.35+.9*wear)*(.5+.5*amp);
      int grain = (int(n&15u)*2-15)*int(128.*noiseY*kept+.5);
      int headroom = 358-min(255,y>>4);
      int Y = ((y*int(4096.*kept+.5))>>8) + ((grain*headroom)>>8)
        + int((n>>16)&255u)*int(256.*snow+.5) + 128;
      int green = -(((77*chroma.y+29*chroma.x)*437)>>16);
      vec3 rgb = vec3(clamp((Y+ivec3(chroma.y,green,chroma.x))>>8,0,255))/255.;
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
    const glow = [S.target(3,false,true), S.target(4,false,true)];
    const adjust = S.program(S.quad,meter), exposure = [S.target(11), S.target(12)];
    let bytes = 0, frame = 0, start, current = 0;
    exposure[0](1,1);
    gl.clearColor(.5,0,0,1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    const draw = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
    S.display = ({ vhs = true, tape = {} }, old, w, h, output) => {
      if (old) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, image);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, old);
        S.bytes += old.width * old.height * 4 - bytes;
        bytes = old.width * old.height * 4;
      }
      const x0 = vhs ? Math.max(0, Math.ceil(tape.x0 ?? Math.round((w-h*4/3)/2))) : 0;
      const x1 = vhs ? Math.min(w, Math.ceil(tape.x1 ?? w-x0)) : w;
      const vis = x1-x0;
      function sourceUniforms(u) {
        gl.uniform1i(u.picture, old ? 1 : 0);
        gl.uniform1i(u.old, !!old);
        gl.uniform1i(u.left, x0);
        gl.uniform1i(u.last, x1-1);
        gl.uniform2i(u.size, w, h);
      }
      if (vhs) {
        const gw = Math.ceil(vis/4), gh = Math.ceil(h/4);
        glow[0](gw, gh);
        sourceUniforms(highlights());
        draw();
        if (tape.auto && !tape.hold) {
          exposure[1-current](1,1);
          const m = adjust();
          gl.uniform1i(m.cells,3); gl.uniform1i(m.previous,11+current);
          draw();
        }
        const u = smooth();
        for (let i = 0; i < 4; i++) {
          glow[1-(i&1)](gw, gh);
          gl.uniform1i(u.cells, 3 + (i&1));
          gl.uniform2i(u.axis, i < 2 ? 1 : 0, i < 2 ? 0 : 1);
          gl.uniform1i(u.radius, i < 2 ? 3 : 1);
          draw();
        }
      }
      if (output) output(w,h);
      else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
      }
      const u = display();
      sourceUniforms(u);
      gl.uniform1i(u.tape, vhs);
      gl.uniform1i(u.noiseTable, 2);
      gl.uniform1i(u.bloom, 3);
      gl.uniform1i(u.exposure,11+current);
      gl.uniform1i(u.autoGain,!!tape.auto);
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
      if (vhs && tape.auto && !tape.hold) current = 1-current;
    };
  }
  (root.Level0GLParts || (root.Level0GLParts = {}))['02-tape'] = install;
})(window);
