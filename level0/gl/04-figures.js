'use strict';

/* Level0GL.figures.set([{id, body}]) takes live Figure.place records. Bare
   records also work (id defaults to slot 1, 2, ...). [] drops all slots.
   seen(id) is the last completed ANY_SAMPLES_PASSED, null before the first
   result. It tests the actual full-size composite, NOT the bounding box.
   Node: sightline(world, eye, body) substitutes world rays, not a GPU count.

   render/11-figures.js is the reference. All GPU positions are eye-relative.
   One half-size depth buffer arbitrates between bodies; alpha holds the
   winning slot. At full resolution gl_FragDepth tests against the original
   scene depth attachment, so even a narrow wall in front stays sharp. */
(function (root) {
  const MAX = 64, SLOTS = 8;

  function sightline(world, eye, body) {
    const p = body.prims;
    for (let i = 0; i < body.n * 9; i += 9) {
      const x = (p[i] + p[i+3]) / 2, y = (p[i+1] + p[i+4]) / 2, z = (p[i+2] + p[i+5]) / 2;
      if (world.sightline) {
        if (world.sightline(...eye, x, y, z)) return true;
      } else {
        const dx = x-eye[0], dy = y-eye[1], dz = z-eye[2], d = Math.hypot(dx,dy,dz);
        if (!d || world.ray(...eye, dx,dy,dz, d).kind === 'none') return true;
      }
    }
    return false;
  }
  if (typeof module === 'object' && module.exports) { module.exports = { sightline }; return; }

  // Three vec4s per person: the root and the two insteps. Include height in
  // the contact term so raised feet fade and lower storeys get no shadow.
  const shadow = `
    uniform int bodyCount;
    uniform vec4 bodyShade[${3*SLOTS}];
    float figureFloor(vec3 p) {
      float light = 1.;
      for (int i=0; i<bodyCount; ++i) {
        vec4 root = bodyShade[3*i];
        vec3 v = p-root.xyz;
        if (abs(v.y) > .55 || dot(v.xz,v.xz) > 1.44) continue;
        vec4 a = bodyShade[3*i+1], b = bodyShade[3*i+2];
        vec3 q = p + vec3(0.,.015,0.);
        float d = min(distance(q,a.xyz)-a.w, distance(q,b.xyz)-b.w);
        float c = clamp(1. - d/.09, 0., 1.);
        light *= 1. - .6*c*c - root.w*exp(-dot(v,v)/.06);
      }
      return light;
    }`;

  function contacts(data, offset, { frame, prims, xf, n }, eye) {
    for (let i=0; i<3; ++i) data[offset+i] = frame[i]-eye[i];
    data[offset+3] = .22;
    // Lowest rest-space anchor on each side, so a raised toe follows the
    // foot even during a catch step. No dependence on recipe index order.
    const low = [.16,.16];
    for (let i=0; i<n; ++i) {
      const j = i*12, side = xf[j] < 0 ? 0 : 1;
      if (xf[j+1] >= low[side]) continue;
      low[side] = xf[j+1];
      const k = i*9, at = offset+4+side*4;
      for (let a=0; a<3; ++a) data[at+a] = prims[k+a]-eye[a];
      data[at+3] = prims[k+6] + .016;
    }
  }

  const march = `#version 300 es
    precision highp float;
    precision highp int;
    uniform mat3 camera;
    uniform vec4 lens;
    uniform vec2 screen;
    uniform float shift, baseY, slot, hazeDensity, bodyRange;
    uniform vec3 boxLo, boxHi, irradiance, fog, tint;
    uniform vec2 gradient;
    uniform highp sampler2D paint, tone;
    uniform highp sampler3D fibre;
    uniform int count;
    // eye-relative base + radius, unit axis + length, taper + front depth
    uniform vec4 a[${MAX}], b[${MAX}], params[${MAX}];
    out vec4 pixel;
    int pick[${MAX}], picked, nearest;
    const float blend = .024;

    // Closest sphere along a tapered axis (including the two round caps).
    // The same vector gives its exact gradient. Differentiate the smooth
    // union once at the hit, rather than marching three offset fields.
    float field(vec3 p, bool normals, out vec3 n) {
      float d = 1e5, best = d, z = (camera*p).z;
      n = vec3(0.);
      for (int j=0; j<picked; ++j) {
        int i = pick[j];
        if (params[i].w > z+d+blend) break;
        vec3 v = b[i].xyz, q = p-a[i].xyz;
        float y = dot(q,v);
        float s = clamp(y-length(q-y*v)*params[i].y,0.,b[i].w);
        vec3 offset = q-s*v;
        float len = length(offset), r = len-a[i].w+s*params[i].x;
        if (normals) {
          if (r < best) { best = r; nearest = i; }
          n = mix(n,offset/max(len,.00001),clamp(.5+.5*(d-r)/blend,0.,1.));
        }
        float h = max(0.,blend-abs(d-r));
        d = min(d,r)-h*h*(.25/blend);
      }
      return d;
    }
    float noise3(vec3 p) {
      vec3 f = fract(p);
      return textureLod(fibre,(floor(p)+f*f*(3.-2.*f)+.5)/32.,0.).r;
    }
    float curve(float x) {
      return texelFetch(tone,ivec2(clamp(int(x*256.),0,1023),0),0).r;
    }
    void main() {
      vec2 uv = 2.*gl_FragCoord.xy/screen-1.;
      vec3 view = normalize(vec3((uv+vec2(0.,shift))/lens.xy,1.));
      vec3 dir = view*camera;
      // The projected box is a scissor; this is its exact ray interval.
      vec3 inv = 1./mix(dir,vec3(1e-8),lessThan(abs(dir),vec3(1e-8)));
      vec3 lo = min(boxLo*inv,boxHi*inv), hi = max(boxLo*inv,boxHi*inv);
      float nearZ = -lens.w/(1.+lens.z);
      float t = max(max(lo.x,lo.y),max(lo.z,nearZ/view.z));
      float end = min(min(hi.x,hi.y),hi.z);
      if (t >= end) discard;
      // Keep only axes whose expanded capsule reaches this ray. Preserve
      // CPU depth order so the field can stop at the first distant layer.
      picked = 0;
      float start = end;
      for (int i=0; i<count; ++i) {
        vec3 v = b[i].xyz, p = a[i].xyz;
        float dv = dot(dir,v), dp = dot(dir,p);
        float s = clamp((dv*dp-dot(p,v))/max(1e-7,1.-dv*dv),0.,b[i].w);
        vec3 q = p+s*v-dir*(dp+s*dv);
        float r = params[i].z+.053;
        if (dot(q,q) > r*r) continue;
        pick[picked++] = i;
        start = min(start,dp+min(0.,b[i].w*dv)-r);
      }
      if (picked == 0) discard;
      t = max(t,start);
      // The near LOD has a solid padded core only. Fade in the same two
      // tuft layers for the whole body, not just the more distant limbs.
      float tufts = smoothstep(1.45,2.3,bodyRange);
      float coat = .013+.002*tufts;
      vec3 n, unused;
      bool hit = false;
      for (int j=0; j<36 && t<=end; ++j) {
        float d = field(t*dir,false,unused);
        if (d-coat < .0004 + .22*t/(screen.x*lens.x)) { hit = true; break; }
        t += d-coat;
      }
      if (!hit) discard;
      vec3 p = t*dir;
      float d = field(p,true,n);
      int k = nearest;
      n = normalize(n);
      float ao = clamp(1.-7.5*(d+.042-field(p+n*.042,false,unused)),.34,1.);
      vec4 col = texelFetch(paint,ivec2(3,k),0);
      vec4 u = texelFetch(paint,ivec2(0,k),0), v = texelFetch(paint,ivec2(1,k),0), w = texelFetch(paint,ivec2(2,k),0);
      mat3 rest = mat3(u.xyz,v.xyz,w.xyz);
      vec3 local = vec3(u.w,v.w,w.w)+rest*(p-a[k].xyz);
      float tide = .30+.09*(noise3(local*vec3(14,9,14)+vec3(2.1,1.4,4.7))-.5);
      float damp = 1.-smoothstep(tide-.16,tide+.02,local.y);
      vec3 colour = mix(col.rgb,vec3(.62,.57,.44),.70*damp);
      vec3 side = irradiance*(.74+.3*dot(n.xz,gradient));
      vec3 light = mix(side,n.y>0. ? .1+.95*irradiance : .3*irradiance,abs(n.y));
      light *= ao*(.82+.18*clamp((p.y-baseY)/1.2,0.,1.));
      float facing = clamp(-dot(n,dir),0.,1.);
      float pile = .73;
      if (tufts>0.) {
        // Two samples down the ray instead of the CPU's six peels of
        // three to seven. Work in the moving bone's rest coordinates.
        float foot = 2.*t/(screen.x*lens.x);
        float mip = .45*clamp(1.-75.*foot,0.,1.);
        float band = .10+min(.22,foot*26.);
        float mitt = local.y < .90 && abs(local.x) > .19 ? .0025 : 0.;
        float fur = (col.a+mitt)*(1.-.30*damp);
        vec3 droop = vec3(0.,.015,0.)-.010*(rest*n)*vec3(1,0,1);
        vec3 stepDir = rest*dir/max(.35,facing);
        float through = 1., plush = 0.;
        for (int i=0; i<2; ++i) {
          float h = i == 0 ? .69 : .28;
          vec3 q = local+stepDir*(coat-h*fur)+droop*h*h;
          float mid = noise3(q*vec3(125,58,125)+vec3(3.1,1.7,5.3));
          float fine = noise3(q*vec3(300,102,300));
          float centre = h*(.86-.12*damp);
          float alpha = .75*smoothstep(centre-band,centre+band,mix(mid,fine,mip));
          plush += through*alpha*(.66+.36*h);
          through *= 1.-alpha;
        }
        pile = mix(pile,plush+through*.72*.66,tufts);
      }
      light *= pile;
      light += (1.-.6*damp)*.08*pow(1.-facing,1.8)*irradiance;
      vec3 c = mix(fog,colour*light*tint,exp(-hazeDensity*t));
      c *= (1.-.2*uv.x*uv.x)*(1.-.28*uv.y*uv.y);
      pixel = vec4(curve(c.r),curve(c.g),curve(c.b),slot/255.);
      gl_FragDepth = .5+.5*(lens.z+lens.w/(t*view.z));
    }`;

  const resolve = `#version 300 es
    precision highp float;
    precision highp int;
    uniform highp sampler2D bodies, depths;
    uniform vec2 scale;
    uniform int slot, height;
    out vec4 pixel;
    void main() {
      vec2 p = gl_FragCoord.xy*scale-.5;
      ivec2 size = textureSize(bodies,0);
      ivec2 base = ivec2(floor(p));
      vec2 f = fract(p);
      vec3 c = vec3(0.);
      float coverage = 0., best = 0., depth = 1.;
      for (int i=0; i<4; ++i) {
        ivec2 o = ivec2(i&1,i>>1);
        ivec2 at = clamp(base+o,ivec2(0),size-1);
        vec4 sampleAt = texelFetch(bodies,at,0);
        if (int(round(sampleAt.a*255.)) != slot) continue;
        vec2 w = mix(1.-f,f,vec2(o));
        float weight = w.x*w.y;
        c += weight*sampleAt.rgb;
        coverage += weight;
        // Never interpolate a depth across an arm/background discontinuity.
        if (weight > best) { best = weight; depth = texelFetch(depths,at,0).r; }
      }
      if (coverage < .14) discard;
      gl_FragDepth = depth;
      int x = int(gl_FragCoord.x), y = height-1-int(gl_FragCoord.y);
      float grain = float(((x*73+y*151)^(x*y))&7)*.004-.014;
      pixel = vec4(c/coverage+grain,smoothstep(.12,.88,coverage));
    }`;

  function box(body, { eye, R, sx, sy, near, far, shift }, w, h) {
    const p = body.prims, lo = [Infinity,Infinity,Infinity], hi = [-Infinity,-Infinity,-Infinity];
    const order = [];
    for (let k=0; k<body.n*9; k+=9) {
      let front = Infinity;
      for (let s=0; s<=3; s+=3) {
        let z = 0;
        const radius = p[k+6+s/3];
        for (let i=0; i<3; ++i) {
          const x = p[k+s+i]-eye[i];
          lo[i] = Math.min(lo[i],x-radius-.03); hi[i] = Math.max(hi[i],x+radius+.03);
          z += R[3*i+2]*x;
        }
        front = Math.min(front,z-radius);
      }
      order.push({ k, front });
    }
    let x0 = w, x1 = 0, y0 = h, y1 = 0, back = -Infinity;
    for (let i=0; i<8; ++i) {
      const x = i&1 ? hi[0] : lo[0], y = i&2 ? hi[1] : lo[1], z = i&4 ? hi[2] : lo[2];
      const d = x*R[2]+y*R[5]+z*R[8];
      back = Math.max(back,d);
      if (d <= near) { x0 = y0 = 0; x1 = w; y1 = h; continue; }
      const px = w*.5*(1+sx*(x*R[0]+y*R[3]+z*R[6])/d);
      const py = h*.5*(1-2*shift+sy*(x*R[1]+y*R[4]+z*R[7])/d);
      x0 = Math.min(x0,Math.floor(px)-1); x1 = Math.max(x1,Math.ceil(px)+1);
      y0 = Math.min(y0,Math.floor(py)-1); y1 = Math.max(y1,Math.ceil(py)+1);
    }
    x0 = Math.max(0,x0); y0 = Math.max(0,y0); x1 = Math.min(w,x1); y1 = Math.min(h,y1);
    if (back <= near || x0 >= x1 || y0 >= y1) return null;
    order.sort((a,b) => a.front-b.front);
    if (order[0].front > far+.03) return null;
    return { lo, hi, order, x0, y0, x1, y1 };
  }

  function pipeline(S, trace, upsample) {
    const { gl } = S;
    const fb = gl.createFramebuffer(), bodies = S.texture(14), depths = S.texture(15);
    const paint = S.texture(13), noise = gl.createTexture();
    S.cleanup.push(() => { gl.deleteFramebuffer(fb); gl.deleteTexture(noise); });
    const data = new Float32Array(MAX*16), a = new Float32Array(MAX*4), b = a.slice(), params = a.slice();
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,4,MAX);
    // The CPU renderer's tileable wear/tuft field. One byte per voxel;
    // linear filtering supplies the eight-corner blend.
    const voxels = new Uint8Array(32**3);
    for (let i=0, s=0x9e3779b9; i<voxels.length; ++i) {
      s = Math.imul(s^(s>>>15),0x85ebca6b); s = Math.imul(s^(s>>>13),0xc2b2ae35);
      voxels[i] = (s^(s>>>16))>>>24;
    }
    gl.activeTexture(gl.TEXTURE14);
    gl.bindTexture(gl.TEXTURE_3D,noise);
    gl.texImage3D(gl.TEXTURE_3D,0,gl.R8,32,32,32,0,gl.RED,gl.UNSIGNED_BYTE,voxels);
    gl.texParameteri(gl.TEXTURE_3D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    S.bytes += data.byteLength + voxels.byteLength;
    let width = 0, height = 0;

    function target(w,h) {
      gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
      gl.viewport(0,0,w,h);
      if (width === w && height === h) return;
      S.bytes += 8*(w*h-width*height); width = w; height = h;
      gl.activeTexture(gl.TEXTURE14); gl.bindTexture(gl.TEXTURE_2D,bodies);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,bodies,0);
      gl.activeTexture(gl.TEXTURE15); gl.bindTexture(gl.TEXTURE_2D,depths);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.DEPTH_COMPONENT24,w,h,0,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,depths,0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Incomplete figure target');
    }

    function upload(u, { body, bounds, slot }, eye) {
      const { prims:p, xf, palette, frame, n } = body;
      for (let i=0; i<n; ++i) {
        const { k, front } = bounds.order[i], j = i*4;
        const dx = p[k+3]-p[k], dy = p[k+4]-p[k+1], dz = p[k+5]-p[k+2];
        const len = Math.hypot(dx,dy,dz), r = p[k+6], s = p[k+7];
        const cap = Math.abs(r-s) >= len, off = cap && s > r ? 3 : 0;
        const slope = cap ? 0 : (r-s)/len;
        for (let axis=0; axis<3; ++axis) a[j+axis] = p[k+off+axis]-eye[axis];
        a[j+3] = cap ? Math.max(r,s) : r;
        b.set(cap ? [0,1,0,0] : [dx/len,dy/len,dz/len,len],j);
        params.set([slope,slope/Math.sqrt(1-slope*slope),Math.max(r,s),front],j);
        const q = k/9*12;
        for (let row=0; row<3; ++row) {
          const from = q+3+row*3, to = i*16+row*4;
          data.set([xf[from],xf[from+1],xf[from+2],xf[q+row]],to);
        }
        const mat = p[k+8];
        data.set(palette[mat],i*16+12); data[i*16+15] = mat === 10 ? .018 : .023;
      }
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,4,n,gl.RGBA,gl.FLOAT,data);
      gl.uniform4fv(u['a[0]'],a,0,n*4); gl.uniform4fv(u['b[0]'],b,0,n*4);
      gl.uniform4fv(u['params[0]'],params,0,n*4);
      gl.uniform1i(u.count,n); gl.uniform1f(u.slot,slot);
      gl.uniform3fv(u.boxLo,bounds.lo); gl.uniform3fv(u.boxHi,bounds.hi);
      gl.uniform1f(u.baseY,frame[1]-eye[1]);
      gl.uniform1f(u.bodyRange,Math.hypot(frame[0]-eye[0],frame[1]+.9-eye[1],frame[2]-eye[2]));
      const sample = (dx,dz) => S.lightAt([frame[0]+dx,frame[1]+.15,frame[2]+dz]);
      const gx = sample(.35,0)[1]-sample(-.35,0)[1], gz = sample(0,.35)[1]-sample(0,-.35)[1];
      const scale = 1/Math.max(1/3,Math.hypot(gx,gz));
      gl.uniform2f(u.gradient,gx*scale,gz*scale);
      gl.uniform3fv(u.irradiance,sample(0,0));
    }

    return (list, camera, w, h) => {
      const { eye, R, sx, sy, near, far, shift, hazeDensity, fog, tint } = camera;
      const hw = Math.ceil(w/2), hh = Math.ceil(h/2);
      target(hw,hh);
      gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.SCISSOR_TEST);
      const u = trace();
      gl.uniformMatrix3fv(u.camera,false,R); gl.uniform2f(u.screen,hw,hh);
      gl.uniform4f(u.lens,sx,sy,(far+near)/(far-near),-2*far*near/(far-near));
      gl.uniform1f(u.shift,2*shift); gl.uniform1f(u.hazeDensity,hazeDensity);
      gl.uniform3fv(u.fog,fog); gl.uniform3fv(u.tint,tint);
      gl.uniform1i(u.tone,8); gl.uniform1i(u.paint,13); gl.uniform1i(u.fibre,14);
      gl.activeTexture(gl.TEXTURE13); gl.bindTexture(gl.TEXTURE_2D,paint);
      for (const entry of list) {
        const { x0,y0,x1,y1 } = entry.bounds;
        gl.scissor(x0,y0,x1-x0,y1-y0);
        upload(u,entry,eye);
        gl.drawArrays(gl.TRIANGLES,0,3);
      }
      S.sceneTarget(w,h);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      const v = upsample();
      gl.uniform1i(v.height,h);
      gl.uniform2f(v.scale,hw/w,hh/h); gl.uniform1i(v.bodies,14); gl.uniform1i(v.depths,15);
      for (const { slot, bounds, state } of list) {
        const { x0,y0,x1,y1 } = bounds;
        gl.scissor(Math.floor(x0*w/hw)-2,Math.floor(y0*h/hh)-2,2*(x1-x0)+4,2*(y1-y0)+4);
        gl.uniform1i(v.slot,slot);
        // Do not block or grow an unbounded queue on a busy GPU.
        const q = state.pending.length < 3 && (state.free.pop() || gl.createQuery());
        if (q) gl.beginQuery(gl.ANY_SAMPLES_PASSED,q);
        gl.drawArrays(gl.TRIANGLES,0,3);
        if (q) { gl.endQuery(gl.ANY_SAMPLES_PASSED); state.pending.push(q); }
      }
      gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST);
    };
  }

  function install(S) {
    const { gl } = S, shade = new Float32Array(SLOTS*12), states = new Map();
    // Link at attach, like the scene. No target or texture allocations
    // until a placed figure first enters the frustum.
    const trace = S.program(S.quad,march), upsample = S.program(S.quad,resolve);
    let list = [], draw;
    function poll(state) {
      while (state.pending.length && gl.getQueryParameter(state.pending[0],gl.QUERY_RESULT_AVAILABLE)) {
        const q = state.pending.shift();
        state.last = Boolean(gl.getQueryParameter(q,gl.QUERY_RESULT));
        state.free.push(q);
      }
      return state.last;
    }
    function retire(state) {
      for (const q of state.pending) gl.deleteQuery(q);
      state.pending.length = 0;
    }
    function set(records) {
      if (records.length > SLOTS) throw RangeError('Too many figures');
      const ids = new Set();
      const next = records.map((item,i) => {
        const body = item.body || item, id = item.id ?? i+1;
        if (ids.has(id) || !(body.n > 0 && body.n <= MAX)) throw RangeError('Invalid figure '+id);
        ids.add(id);
        return { id, body, slot:i+1 };
      });
      for (const [id,state] of states) if (!ids.has(id)) {
        retire(state); for (const q of state.free) gl.deleteQuery(q);
        states.delete(id);
      }
      for (const entry of next) {
        if (!states.has(entry.id)) states.set(entry.id,{ pending:[], free:[], last:null });
        entry.state = states.get(entry.id);
      }
      list = next;
    }
    S.cleanup.push(() => set([]));
    S.figures = { set, seen: id => states.has(id) ? poll(states.get(id)) : null };
    S.figureShadow = shadow;
    S.bindFigures = (u,eye) => {
      gl.uniform1i(u.bodyCount,list.length);
      if (!list.length) return;
      shade.fill(0);
      list.forEach(({ body },i) => contacts(shade,i*12,body,eye));
      gl.uniform4fv(u['bodyShade[0]'],shade,0,list.length*12);
    };
    S.drawFigures = (camera,w,h) => {
      if (!list.length) return;
      const visible = [];
      for (const entry of list) {
        const { state } = entry;
        poll(state);
        entry.bounds = box(entry.body,camera,Math.ceil(w/2),Math.ceil(h/2));
        if (entry.bounds) visible.push(entry);
        else { retire(state); state.last = false; }
      }
      if (!visible.length) return;
      visible.sort((a,b) => a.bounds.order[0].front-b.bounds.order[0].front);
      (draw ||= pipeline(S,trace,upsample))(visible,camera,w,h);
    };
  }
  (root.Level0GLParts || (root.Level0GLParts = {}))['04-figures'] = install;
})(typeof window === 'object' ? window : globalThis);
