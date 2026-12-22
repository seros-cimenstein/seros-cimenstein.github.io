'use strict';

(function (root) {
  const vertex = `#version 300 es
    precision highp float;
    precision highp int;
    layout(location=0) in vec3 pos;
    layout(location=1) in vec4 normal;
    layout(location=2) in uint material;
    layout(location=3) in uint zone;
    layout(location=4) in vec2 edges;
    layout(location=5) in uint lamp;
    layout(location=6) in uint fin;
    uniform vec2 phase;
    uniform highp sampler2D zones, fixtures;
    uniform mat3 camera;
    uniform vec3 tile, eye;
    uniform vec4 lens;
    uniform float shift;
    out vec3 ray;
    out vec2 uv;
    out vec3 local;
    out vec2 lip;
    flat out vec3 n;
    flat out int mat, code;
    flat out vec4 room;
    flat out vec4 panel;
    flat out vec3 circuit;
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
      code = int(fin);
      n = normal.xyz;
      vec4 z = texelFetch(zones, ivec2(0, zone), 0);
      local = pos;
      lip = edges * .001;
      vec4 detail = texelFetch(zones, ivec2(1, zone), 0);
      room = vec4(z.x, z.w, round(normal.w*127.), detail.z);
      panel = vec4(0.);
      circuit = vec3(0.);
      if (lamp > 0u && lamp <= uint(textureSize(fixtures,0).y)) {
        vec4 a = texelFetch(fixtures, ivec2(0, lamp-1u), 0);
        vec4 b = texelFetch(fixtures, ivec2(1, lamp-1u), 0);
        panel = vec4(a.xz, a.w, b.x);
        circuit = b.yzw;
      }
      // Wallpaper and carpet repeat every half metre; all tile and band
      // origins are exact multiples. Acoustic tile phase comes from the zone.
      if (mat == 2 || mat == 8 || (code != 0 && (mat == 10 || mat == 11)))
        uv = room.y < .5 ? pos.xz * 2. : pos.xz / z.yz + detail.xy;
      else if (abs(n.y) > .5) uv = pos.xz * 2.;
      else if (n.x != 0. && n.z != 0.)
        uv = vec2(dot(pos.xz + phase, vec2(n.z,-n.x)), -pos.y) * 2.;
      else uv = vec2(abs(n.x) > .5 ? pos.z : pos.x, -pos.y) * 2.;
    }`;

  const fragment = S => `#version 300 es
    precision highp float;
    precision highp int;
    uniform highp sampler2DArray finish, fields;
    uniform highp sampler2D tone, reflection;
    const int count = ${root.Arch.BIOMES.length};
    uniform vec4 layers[count], skirts[count], surfaces[count], lamps[count], mists[count], bounces[count];
    uniform vec2 screen;
    uniform mat3 camera;
    uniform vec4 lens;
    uniform float shift;
    uniform float hazeDensity, fade, pulse, mirrorY, gloss, developed;
    uniform bool depth, mirrored, preview;
    in vec3 ray, local;
    in vec2 uv, lip;
    flat in vec3 n;
    flat in int mat, code;
    flat in vec4 room, panel;
    flat in vec3 circuit;
    out vec4 pixel;
    ${S.figureShadow}

    float saturate(float x) { return clamp(x,0.,1.); }
    float grade(float x) { return texelFetch(tone, ivec2(clamp(int(x*256.),0,1023),0), 0).r; }

    // All lamps, including dead ones, have a painted metal rebate and
    // frosted glass. A killed fixture has zero emission but keeps its mesh.
    vec3 troffer(vec3 ambient, float foot, float facing) {
      vec2 rel = (local.xz - panel.xy) / max(panel.zw,vec2(.1));
      vec2 a = abs(rel) * vec2(.54,.94);
      float edge = min((.5-abs(rel.x))*panel.z, (.5-abs(rel.y))*panel.w);
      float detail = min(1.,facing/(70.*foot));
      float prism = .045*detail*cos(185.*a.x)*cos(220.*a.y);
      float glass = 1. - 1.3*a.x*a.x - .36*a.y*a.y + prism;
      float tubes = 1. - 18.*(a.x-.105)*(a.x-.105) - .94*a.y*a.y;
      float emit = circuit.y == 2. ? .5 : 2.4*min(1.25,circuit.x);
      emit *= (1. - pulse*circuit.z) * (tubes + .65*prism);
      vec3 white = circuit.y == 3. ? vec3(.89,1.,1.13) : vec3(1.);
      vec3 lens = (.09 + .64*ambient)*glass + emit*white;
      vec3 rim = .09 + .73*ambient;
      float aa = max(.001,foot/facing);
      float grooves = saturate((.006-edge)/aa+.5) + saturate((edge-.041)/aa+.5);
      rim -= min(1.,.01/aa)*grooves*(.09 + .32*ambient);
      return vec3(1.,1.048,1.082)*mix(rim, lens, saturate((edge-.05)/aa+.5));
    }

    // A downlight or a strip occupies only part of its grid cell. Keep
    // the painted ceiling and the dark services visible around the bezel.
    vec3 fixture(float kind, vec3 ceiling, vec3 roof, float foot, float facing) {
      if (kind == 0.) return troffer(roof,foot,facing);
      vec2 p = abs(local.xz-panel.xy);
      float aa = clamp(foot/facing,.001,.045);
      float edge = kind == 1. ? .11-length(p) : min(.06-p.x, .5*panel.w-.03-p.y);
      float lens = saturate(.5+(edge-.028)/aa);
      float emit = circuit.y == 2. ? .31 : .95*min(1.25,circuit.x);
      vec3 white = circuit.y == 3. ? vec3(.89,1.,1.13) : vec3(1.);
      vec3 glass = .07+.32*roof + lens*(.07+.35*roof+emit*(1.-pulse*circuit.z)*white);
      return mix(ceiling,glass*vec3(1.,1.048,1.082),saturate(.5+edge/aa));
    }

    // Two-sided opal letter box. Face X is reversed on the opposite side
    // so that the raised letters always read from left to right.
    float exitLegend(vec2 p) {
      p = (p-.5)*vec2(4.9,1.65);
      if (n.z > .5 || n.x < -.5) p.x = -p.x;
      vec2 q = abs(p);
      if (q.y > .5) return 0.;
      bool e = p.x > -1.88 && p.x < -1.16 && (p.x < -1.71 || q.y < .075 || q.y > .35);
      bool x = abs(abs(p.x+.54)-q.y*.68) < .099;
      bool i = abs(p.x-.35) < .092;
      bool t = abs(p.x-1.33) < (p.y > .34 ? .43 : .09);
      return e || x || i || t ? 1. : 0.;
    }

    // Use the wall's actual incident light, contact and height curve on
    // painted fittings too. Only the sign and frosted sconce emit.
    vec3 fitting(vec3 light, vec3 paper, float foot, vec3 dir) {
      vec2 p = lip, d = abs(p-.5);
      float edge = .5-max(d.x,d.y);
      vec3 enamel = vec3(.72,.68,.54), steel = vec3(.38,.34,.24);
      if (mat == 9) {
        // Recessed non-slip steps in a pressed steel wall ladder.
        float rung = fract(p.y/.28);
        if (p.x < .01 || p.x > .99 || abs(n.y) > .5) return steel*light;
        float bar = 1.-smoothstep(.059,.09,abs(rung-.52));
        float rib = smoothstep(.405,.43,d.x);
        float shade = mix(.36,.20,smoothstep(.17,.47,rung));
        shade = mix(shade,.77+.19*(rung-.52)*12.,bar);
        shade = mix(shade,.47+.42*smoothstep(.45,.49,d.x),rib);
        return light*vec3(1.,.95,.77)*shade;
      }
      if (mat == 12) {
        vec3 paint = vec3(.73,.59,.33) * (.92+.11*paper.r);
        float inset = max(d.x-.412,(d.y-.447)*2.4);
        paint *= 1.-.24*(1.-smoothstep(.004,.012,abs(inset)));
        paint *= .72+.28*smoothstep(.0,.022,edge);
        vec2 lock = vec2(p.x-.88,(p.y-.39)*2.4);
        if (length(lock)<.043) paint = length(lock)<.029 ? enamel : steel*.55;
        return light*paint;
      }
      if (mat == 13) return steel*light;
      if (mat == 14) {
        float rim = min(.5-d.x,.5-d.y);
        if (rim < .032) return light*steel*(rim < .009 ? .53 : 1.25);
        float grazing = 1.-abs(dot(dir,n));
        float streak = 1.-smoothstep(.03,.19,abs(p.x+.24*p.y-.69));
        return vec3(.044,.054,.055)+light*vec3(.45,.51,.52)+(.028+.09*grazing)*streak;
      }
      if (mat == 15) {
        float louvre = fract(p.y*13.);
        float vent = d.x < .45 && d.y < .39 ? mix(.55,.12+.86*louvre,min(1.,.012/foot)) : 1.;
        return light*enamel*vent*(edge < .02 ? .53 : 1.);
      }
      if (mat == 16) {
        vec2 plug = vec2(d.x,(d.y-.225)*1.3);
        float socket = length(plug);
        float paint = socket < .232 ? 1.2 : socket < .25 || edge < .028 ? .63 : 1.;
        if ((abs(plug.x-.098) < .026 && abs(plug.y-.032) < .059) || length(plug+vec2(0.,.12)) < .038) paint = .1;
        return light*paint*enamel;
      }
      if (mat == 17) {
        if (edge < .048) return light*steel;
        float ink = exitLegend(p);
        return mix(vec3(.46,.43,.31),vec3(.74,.041,.017),ink)+.16*light;
      }
      if (mat == 18) {
        if (edge < .056) return steel*light;
        float rib = cos(p.x*160.)*min(1.,.005/foot);
        return vec3(.99,.97,.82)*(.98-.44*dot(d,d)+.032*rib)+.13*light;
      }
      if (mat == 19) return vec3(.43,.33,.18)*light*(n.y*.25+1.);
      return light*enamel*(.78+.2*n.y);
    }

    void main() {
      if (mirrored && ray.y < mirrorY) discard;
      if (fade != 0.) {
        float threshold = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
        if (fade > 0. ? threshold >= fade : threshold < -fade) discard;
      }
      // Rasterizers may snap the projected vertices to as little as 1/16
      // pixel. At grazing angles the interpolated position can then be cm
      // away along the plane. Use the winning fragment's plane distance at
      // the true pixel centre for both haze and the linear depth target.
      vec3 dir = normalize(vec3((2.*gl_FragCoord.xy/screen - 1. + vec2(0.,shift))/lens.xy, 1.) * camera);
      // A shallow grade can round to 127 in Y while X or Z still carries
      // slope. Its quantised normal is not a precise depth plane.
      bool sloped = (n.y != 0. && (n.x != 0. || n.z != 0.)) || (n.x != 0. && n.z != 0.);
      vec3 plane = sloped ? normalize(cross(dFdx(ray), dFdy(ray))) : n;
      float d = abs(dot(plane,ray) / dot(plane,dir));
      if (depth) {
        uint mm = uint(round(d * 1000.));
        pixel = vec4(uvec3(mm, mm >> 8, mm >> 16) & 255u, 255u) / 255.;
        return;
      }
      // 0 wall, 1 floor, 2 ceiling, 3 fascia, 4 tread, 5 rise,
      // 6 wall end, 7 cap, 8 underside, 9 fitting, 10 lens, 11 dead/frame.
      // 12 leaf, 13 jamb, 14 pane, 15 vent, 16 outlet, 17 sign,
      // 18 wall lamp, 19 handrail, 20 guard, 21 felt, 22 open plenum.
      bool carpet = mat == 1 || mat == 4 || mat == 5 || mat == 21;
      bool ceiling = mat == 2 || mat == 8 || mat == 22;
      bool roofFace = ceiling || mat == 10 || mat == 11;
      float above = local.y - room.x;
      vec3 tint = lamps[0].rgb, fog = mists[0].rgb, bounce = bounces[0].rgb, colour;
      vec4 surface = surfaces[0], skirt = skirts[0];
      float amount = 1., fill = 0.;
      float classic = ceiling ? 2. : carpet ? 1. : 0.;
      // The original 64-texel classic repeats twice across the atlas.
      if (code == 0) {
        colour = texture(finish,vec3(.5*uv,classic)).rgb;
      } else {
        int id = code & 15;
        // On entering a wing the new floor reaches past the paper, then
        // the last of the old ceiling disappears. No tint discontinuity.
        float edge = 15. - float(code >> 4);
        amount = carpet ? smoothstep(0.,10.,edge) : roofFace ? smoothstep(5.,15.,edge) : smoothstep(1.,14.,edge);
        surface = surfaces[id];
        vec4 layer = layers[id];
        float slice = roofFace ? layer.z : carpet ? layer.y : above < surface.x && above >= 0. ? layer.w : layer.x;
        vec2 st = roofFace && surface.w == 3. ? local.xz : uv;
        // Woven runners include the cross-thread pattern in a 2 m repeat.
        colour = texture(finish, vec3(st * (carpet ? .25 : .5), slice)).rgb;
        if (amount < 1.) {
          vec3 old = texture(finish,vec3(.5*uv,roofFace ? 2. : classic)).rgb;
          colour = mix(old,colour,amount);
        }
        tint = mix(tint,lamps[id].rgb,amount);
        fog = mix(fog,mists[id].rgb,amount);
        bounce = mix(bounce,bounces[id].rgb,amount);
        skirt = mix(skirt,skirts[id],amount);
        fill = lamps[id].w * amount;
      }
      if (mat == 0 || mat == 6) {
        float aa = max(.0001, fwidth(above));
        float base = abs(above - .5 * skirt.w) - .5 * skirt.w;
        colour = mix(colour, skirt.rgb, saturate(.5 - base / aa));
        colour *= 1. - .32 * saturate(.5 - (abs(above - skirt.w) - .008) / aa);
      }
      vec2 q = 2.*gl_FragCoord.xy/screen - 1.;
      float vig = (1.-.2*q.x*q.x)*(1.-.28*q.y*q.y);
      if (room.y < .5) {
        // The shared Z is the classic camera's ambient-only room. Match its
        // brighter ceiling, fixed haze, vignette and tone, without a bake.
        float ambient = ceiling ? .27 + .5*room.y : carpet ? room.y : room.y * (1.16 + .18 * above);
        vec3 linear = colour * ambient * vec3(1.,.985,.9);
        linear = mix(vec3(.17,.14,.065), linear, exp(-.055*d));
        pixel = vec4(pow(1.-exp(-1.9*linear*vig), vec3(.92)),1.);
        return;
      }
      // Coarse geometry which has outrun the streamer is still an occluder;
      // no guessed light or invented fixtures while the worker catches up.
      if (preview) {
        pixel = vec4(grade(fog.r*vig),grade(fog.g*vig),grade(fog.b*vig),1.);
        return;
      }
      // Sample just inside the room for walls. Do not drag a lamp
      // through a half-metre partition to light its unlit back.
      vec2 p = local.xz + (abs(n.y) < .5 ? .3*n.xz : vec2(0.));
      vec2 tc = (2.*p+1.)/66.;
      float level = room.z*2.;
      vec4 energy = texture(fields,vec3(tc,level));
      vec4 heights = texture(fields,vec3(tc,level+1.));
      vec3 light = energy.rgb * (2.*room.y*(1.-pulse*energy.a));
      // Pale finishes return light; without incident light they stay dark.
      light += fill*min(1.,10.*light.g)/(1.+4.*light);
      float halo = heights.r * (1.-pulse*heights.g);
      vec2 bounds = heights.ba*51.-10.;
      float height = max(1.,bounds.y-bounds.x);
      float tall = smoothstep(2.6,9.,height);
      float foot = max(.0001,2.*d/(screen.x*lens.x));
      float stain = texture(finish, vec3(local.xz/16.,3.)).r;
      // Two faces meeting at a corner never share a brightness. The bake
      // has no direction left in it, so one pair of walls stays darker.
      float side = 1. - .30*abs(n.x);
      if (roofFace) {
        // Floor illuminance is a poor estimate of light next to a
        // high diffuser. Blend in the near-panel field, not a height
        // multiplier on the ambient (which would light blackout wings).
        float working = smoothstep(.018,.32,max(light.g,halo));
        // A ceiling only sees light that has come off the walls and floor.
        vec3 roof = bounce*(.28*(.024 + .216*working + .67*light) + (.06+.31*tall)*halo);
        if (mat == 22) {
          vec2 rib = abs(fract(local.xz*2.)-.5);
          colour = vec3(.35,.31,.24)*roof*(max(rib.x,rib.y) > .47 ? 1.4 : .84);
        } else {
          colour *= roof;
          if (!ceiling) colour = fixture(surface.z,colour,roof,foot,max(.15,dir.y));
        }
      } else if (carpet) {
        if (mat == 21) colour *= vec3(.72,.65,.53);
        if (mat == 5) {
          // At the foot of a whole-room stair the upper treads are
          // hidden. Keep a visible folded lip on the risers themselves.
          float nose = saturate(.5 + (.022-lip.x)/foot)*min(1.,.022/foot);
          float back = 1.-saturate(lip.y/.025);
          light *= side*(1.-.12*stain)*(.88+.17*nose-.12*back);
        } else {
          light *= (1.-.14*stain)*figureFloor(ray);
          if (mat == 4) {
            vec2 crevice = clamp(1.-lip/.04,0.,1.);
            light *= 1. - dot(crevice,vec2(.26,.20))*min(1.,.04/foot);
          }
        }
        colour *= .86*light*mix(vec3(1.),bounce,.15);
      } else if (mat == 0 || mat == 6 || mat == 9 || mat >= 12) {
        float v = max(0.,local.y-bounds.x), vf = saturate(v/height);
        float contact = .72 + .28*saturate(v/.35);
        light += tall*.48*halo*smoothstep(.25,1.,vf);
        // The short diffuser sits at the fixed electrical datum. The
        // bake already clipped its footprint to the incident side.
        light += .36*halo*(1.-smoothstep(.08,.78,abs(above-1.93)));
        light *= side*(.8+.28*vf)*(1.-.22*stain*(1.-vf))*contact*mix(vec3(1.),bounce,.4);
        if (mat == 0 || mat == 6) colour *= light;
        else colour = fitting(light,colour,foot,dir);
      } else if (mat == 3) {
        // The carpet edge, structural fascia, recessed channel and
        // plenum stay a fixed size, even when the storey is very tall.
        float along = abs(n.x) > .5 ? local.z : local.x;
        if (lip.x < .055) colour = vec3(.52,.41,.21);
        else if (lip.x < .34) {
          float seam = abs(fract(along*.5+.5)-.5) < .015 ? .93 : 1.;
          colour = vec3(.82,.76,.56)*seam*(.82+.18*saturate((lip.x-.055)/.05));
        } else if (lip.x < .38) colour = vec3(.20,.18,.15);
        else if (lip.y < .045) colour = vec3(.68,.67,.62);
        else colour = vec3(.24,.22,.19)*(fract(along/1.2)<.09 ? 1.35 : 1.);
        colour *= light*side;
      } else {
        colour = (mat == 7 ? colour : vec3(.51,.45,.31))*light*side;
      }
      colour *= tint;
      float shine = gloss != 0. ? gloss : room.w < 0. ? -1. : surface.y*amount;
      if (!mirrored && mat == 1 && shine != 0. && abs(ray.y-mirrorY) < .002 && d < 14.) {
        float g = 1. - abs(dir.y);
        float weight = shine < 0. ? .03+.94*g*g : shine*(.25+.75*g*g*g);
        vec3 reflected = texture(reflection, gl_FragCoord.xy/screen).rgb*4.;
        colour = mix(colour,reflected,weight*saturate((14.-d)/4.));
      }
      float distance = mirrored ? max(0.,d-mirrorY/max(.001,dir.y)) : d;
      colour = mix(fog,colour,developed*exp(-hazeDensity*floor(distance*32.)/32.));
      vec2 bezel = abs(lip-.5);
      float alpha = mat == 14 && max(bezel.x,bezel.y) <= .468 ? .08+.27*(1.-abs(dot(dir,n))) : 1.;
      if (mirrored) { pixel = vec4(.25*colour,alpha); return; }
      int x = int(gl_FragCoord.x), y = int(screen.y-gl_FragCoord.y);
      float grain = float(((x*73+y*151)^(x*y))&7)*.004-.014;
      colour = colour*vig + grain;
      pixel = vec4(grade(colour.r),grade(colour.g),grade(colour.b),alpha);
    }`;

  function materials(S) {
    const { gl } = S;
    const src = { Arch: root.Arch, rng: root.Arch.rng, MAX_DIST: 36 };
    root.Level0Parts['08-textures'](src);
    root.Level0Parts['09-tone'](src);
    S.texture(8);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1024, 1, 0, gl.RED, gl.UNSIGNED_BYTE, src.TONE);
    S.bytes += src.TONE.byteLength;
    const t = gl.createTexture(), target = gl.TEXTURE_2D_ARRAY;
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(target, t);
    // Deduplicate by the texture generator's identity (the standard
    // ceiling, for example, serves several wings). Keep the first four
    // slices wallpaper, carpet, acoustic tile, stain as in the tour.
    const ids = new Map(), layers = [], skirts = [], surfaces = [], lamps = [], mists = [], bounces = [];
    // Hue of light which has left the walls and floor, brightest channel 1.
    const mean = ({ tex }) => [0,1,2].map(c => {
      let sum = 0;
      for (let i = c; i < tex.length; i += 3) sum += tex[i];
      return 3*sum/tex.length;
    });
    // Classic yellow as the camcorder sees it: greenish tubes, pattern
    // almost gone, skirting painted with the wall. The tour keeps its own.
    const classic = { lamp: [1.34,1.62,.94], skirt: [.74,.64,.35], contrast: .45 };
    const faint = new Set([src.WALLS[0], src.FLOORS[0], src.CEILS[0]]);
    function layer(tex) {
      if (!ids.has(tex)) ids.set(tex,ids.size);
      return ids.get(tex);
    }
    root.Arch.BIOMES.forEach((b,i) => {
      const wall = layer(src.WALLS[i]), floor = layer(src.FLOORS[i]), ceiling = layer(src.CEILS[i]);
      if (!i) layer(src.stain);
      layers.push(wall,floor,ceiling,src.DADOS[i] ? layer(src.DADOS[i]) : wall);
      skirts.push(...(i ? b.skirt.rgb : classic.skirt),b.skirt.h);
      const paper = mean(src.WALLS[i]), pile = mean(src.FLOORS[i]);
      const mixed = paper.map((v,c) => v+pile[c]), peak = Math.max(...mixed);
      bounces.push(...mixed.map(v => v/peak),0);
      surfaces.push(src.DADO_H[i],src.GLOSS[i],src.FIXTURE[i],src.CEIL_KIND[i]);
      const row = src.TINT_LUT[2+i];
      lamps.push(...(i ? row.slice(0,3) : classic.lamp),b.light.fill || 0);
      mists.push(...row.slice(3),0);
    });
    const side = 128, rgba = new Uint8ClampedArray(side * side * 4);
    gl.texStorage3D(target, 8, gl.RGBA8, side, side, ids.size);
    for (const [source,id] of ids) {
      const { size, tex, thread } = source;
      const keep = faint.has(source) ? classic.contrast : 1, flat = keep < 1 ? mean(source) : [0,0,0];
      const repeat = thread ? side : 64;
      for (let y = 0, i = 0; y < side; y++) for (let x = 0; x < side; x++) {
        if (source === src.stain) {
          rgba[i] = 255 * src.stain[(y % 64) * 64 + x % 64];
          i += 4;
          continue;
        }
        const at = (Math.floor(y % repeat * size / repeat) * size + Math.floor(x % repeat * size / repeat)) * 3;
        const pile = thread ? 1 + thread[y * side + x] : 1;
        for (let c = 0; c < 3; c++) rgba[i++] = (flat[c] + keep*(tex[at + c]*pile - flat[c])) * 255;
        rgba[i++] = 255;
      }
      gl.texSubImage3D(target, 0, 0, 0, id, side, side, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    }
    gl.generateMipmap(target);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const ext = gl.getExtension('EXT_texture_filter_anisotropic');
    if (ext) gl.texParameterf(target, ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    S.bytes += ids.size * 4 * (side * side * 4 - 1) / 3;
    S.cleanup.push(() => gl.deleteTexture(t));
    return { layers, skirts, surfaces, lamps, mists, bounces };
  }

  // The mesher splits each face at every neighbouring vertex. Use connected
  // components rather than an assumed four-corner order to find each lip.
  function nosing({ mat, idx, pos, nrm, origin }, spans) {
    const group = new Uint32Array(mat.length), lip = new Uint16Array(2*mat.length);
    function face(i) {
      while (group[i] !== i) i = group[i] = group[group[i]];
      return i;
    }
    for (let i = 0; i < group.length; i++) group[i] = i;
    const profiled = i => mat[i] >= 3 && mat[i] <= 5;
    for (let j = 0; j < idx.length; j += 3) if (profiled(idx[j])) {
      group[face(idx[j+1])] = face(idx[j]);
      group[face(idx[j+2])] = face(idx[j]);
    }
    const bounds = new Map();
    for (let i = 0; i < mat.length; i++) if (profiled(i)) {
      const id = face(i);
      if (!bounds.has(id)) bounds.set(id, [32,32,32,0,0,0]);
      const b = bounds.get(id);
      for (let a = 0; a < 3; a++) {
        b[a] = Math.min(b[a],pos[3*i+a]); b[a+3] = Math.max(b[a+3],pos[3*i+a]);
      }
    }
    for (let i = 0; i < mat.length; i++) if (profiled(i)) {
      const b = bounds.get(face(i));
      const a = mat[i] !== 4 ? 1 : b[3]-b[0] < b[5]-b[2] ? 0 : 2;
      lip[i*2] = Math.round((b[a+3]-pos[3*i+a])*1000);
      lip[i*2+1] = Math.round((pos[3*i+a]-b[a])*1000);
    }
    // Fitting faces reuse the two edge distances. Read the *box*, not
    // the bounds of a quad: a single face may cross several greedy runs.
    // Fixed-width fittings recover the missing half at a tile cut.
    const a = spans.parts, width = { 9: 500, 15: 650, 16: 92, 17: 520, 18: 310 };
    const material = root.WorldMesh.fitting;
    for (let i=0; i<mat.length; i++) {
      const m = mat[i];
      if (nrm[4*i+1] || m !== 9 && (m < 12 || m > 18 || m === 13)) continue;
      const x = Math.round((origin[0]+pos[3*i])*1000), y = Math.round((origin[1]+pos[3*i+1])*1000);
      const z = Math.round((origin[2]+pos[3*i+2])*1000), axis = nrm[4*i] ? 3 : 1;
      for (let j=0; j<a.length; j+=7) {
        if (material[a[j]] !== m || x<a[j+1] || x>a[j+4] || y<a[j+2] || y>a[j+5] || z<a[j+3] || z>a[j+6]) continue;
        let lo = a[j+axis], hi = a[j+axis+3];
        if (hi-lo < a[j+4-axis+3]-a[j+4-axis]) break;
        if (width[m] && hi-lo < width[m]) {
          if (lo === origin[axis-1]*1000) lo = hi-width[m];
          else hi = lo+width[m];
        }
        lip[2*i] = Math.round(1000*((axis === 1 ? x : z)-lo)/(hi-lo));
        lip[2*i+1] = m === 9 ? y-a[j+2] : Math.round(1000*(y-a[j+2])/(a[j+5]-a[j+2]));
        break;
      }
    }
    return lip;
  }

  // Two RGBA8 array slices per floor level, plus the small table of
  // fixture parameters. Never upload irradiance to a float texture.
  function lighting(S, { levels, lamps }) {
    const { gl } = S, target = gl.TEXTURE_2D_ARRAY;
    const field = gl.createTexture(), list = gl.createTexture();
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(target,field);
    gl.texStorage3D(target,1,gl.RGBA8,66,66,levels.length*2);
    for (let i = 0; i < levels.length; i++) {
      const { map, ceil } = levels[i];
      gl.texSubImage3D(target,0,0,0,2*i,66,66,1,gl.RGBA,gl.UNSIGNED_BYTE,map);
      gl.texSubImage3D(target,0,0,0,2*i+1,66,66,1,gl.RGBA,gl.UNSIGNED_BYTE,ceil);
    }
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D,list);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,2,Math.max(1,lamps.length/8));
    if (lamps.length) gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,2,lamps.length/8,gl.RGBA,gl.FLOAT,lamps);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    const bytes = 66*66*8*levels.length + Math.max(32,lamps.byteLength);
    S.bytes += bytes;
    return {
      bind() {
        gl.activeTexture(gl.TEXTURE7); gl.bindTexture(target,field);
        gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D,list);
      },
      patch({ levels, lamps }, { x,z,w,h }) {
        gl.activeTexture(gl.TEXTURE7); gl.bindTexture(target,field);
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH,66);
        for (let i = 0; i < levels.length; i++) {
          const offset = (z*66+x)*4;
          gl.texSubImage3D(target,0,x,z,i*2,w,h,1,gl.RGBA,gl.UNSIGNED_BYTE,levels[i].map,offset);
          gl.texSubImage3D(target,0,x,z,i*2+1,w,h,1,gl.RGBA,gl.UNSIGNED_BYTE,levels[i].ceil,offset);
        }
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH,0);
        gl.activeTexture(gl.TEXTURE9); gl.bindTexture(gl.TEXTURE_2D,list);
        if (lamps.length) gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,2,lamps.length/8,gl.RGBA,gl.FLOAT,lamps);
      },
      free() { gl.deleteTexture(field); gl.deleteTexture(list); S.bytes -= bytes; },
    };
  }

  // The zone's wall byte sets the district default, independent of floor
  // physics or plenum cuts. Per-column overrides fade at the wing edges.
  const look = z => root.Arch.BIOMES[z.wall & 15];
  const exposure = z => z.circuit === -1 ? .02 : .86*(look(z).light.mood ?? root.Arch.ZONE.common.light.mood);
  const glossOf = z => z.floor === root.WorldKinds.FLOOR.WATER ? -1 : look(z).gloss;

  // Software rasterizers pay for every vertex before back-face culling.
  // Group opaque, axis-aligned faces by the side they face. Only skip a
  // group when the eye is behind *every* plane; leave slopes and glass alone.
  function faceGroups({ pos, nrm }, indices, opaque) {
    const groups = Array.from({ length: 7 }, (_, i) => ({
      axis: i >> 1, sign: i & 1 ? -1 : 1, near: Infinity, count: 0, end: 0,
    }));
    const which = new Uint8Array(opaque / 3);
    for (let i = 0; i < opaque; i += 3) {
      const v = indices[i], axis = nrm[4*v] ? 0 : nrm[4*v+1] ? 1 : 2;
      const p = pos[3*v+axis], sign = nrm[4*v+axis];
      const flat = sign && p === pos[3*indices[i+1]+axis] && p === pos[3*indices[i+2]+axis];
      const id = flat ? 2*axis + (sign < 0) : 6;
      const g = groups[id];
      which[i/3] = id;
      g.count += 3;
      g.near = Math.min(g.near, g.sign*p);
    }
    let offset = 0;
    for (const g of groups) { g.end = offset; offset += g.count; }
    const sorted = indices.slice();
    for (let i = 0; i < opaque; i += 3) {
      const g = groups[which[i/3]];
      sorted[g.end++] = indices[i]; sorted[g.end++] = indices[i+1]; sorted[g.end++] = indices[i+2];
    }
    return { sorted, groups: groups.slice(0,6).filter(g => g.count) };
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
    if (mat.some(id => id >= 3 && id <= 5 || id === 9 || id >= 12 && id <= 20)) {
      buffer(nosing(mesh,spans), 4, 2, gl.UNSIGNED_SHORT);
    }
    buffer(mesh.lamp, 5, 1, gl.UNSIGNED_SHORT);
    buffer(mesh.fin, 6, 1, gl.UNSIGNED_BYTE);
    // Group panes at the end of the same index buffer. The depth check
    // includes them in its draw, while a colour pass blends glass last.
    let opaque = idx.length, sorted = idx, groups;
    if (mat.includes(14)) {
      sorted = new Uint16Array(idx.length);
      for (let j = 0, start = 0; j < idx.length; j += 3) {
        let k;
        if (mat[idx[j]] === 14) { opaque -= 3; k = opaque; }
        else { k = start; start += 3; }
        sorted[k] = idx[j]; sorted[k+1] = idx[j+1]; sorted[k+2] = idx[j+2];
      }
    }
    if (S.software && opaque) ({ sorted, groups } = faceGroups(mesh, sorted, opaque));
    buffer(sorted);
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
      data.set([z.datum - origin[1], z.tileX, z.tileZ, exposure(z),
        phase(origin[0], z.offsetX, z.tileX, 4), phase(origin[2], z.offsetZ, z.tileZ, 5),
        glossOf(z), 0], i * 8);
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
    return { vao, zones, opaque, groups, free };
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

  // Long lanes need the 160 m far plane but most of the floor is behind
  // a wall. Only an *empty stack*, solid through the entire height band,
  // may hide another tile. Merge adjacent identical rows once at upload.
  const blockers = new WeakMap();
  function solids(t) {
    if (blockers.has(t)) return blockers.get(t);
    const boxes = [], side = t.x1-t.x0;
    let last = new Map();
    for (let row=0; row<t.z1-t.z0; row++) {
      const next = new Map(), z = (t.z0+row)*.25;
      for (let x=0; x<side;) {
        if (t.columns[row*side+x]) { x++; continue; }
        const left = x++;
        while (x<side && !t.columns[row*side+x]) x++;
        const id = left*side+x;
        let box = last.get(id);
        if (box) box[3] = z+.25;
        else boxes.push(box = [(t.x0+left)*.25,z,(t.x0+x)*.25,z+.25]);
        next.set(id,box);
      }
      last = next;
    }
    blockers.set(t,boxes);
    return boxes;
  }

  // A conservative 1D depth buffer in horizontal ray slope. Occluders
  // write only completely covered bins at their FARTHEST corner depth.
  // Reject a tile only if even its NEAREST corner is behind every bin it
  // touches. Pitch, stairs and openings can't cross into a different band
  // between two points in the same band. Never cull the adjacent bands.
  function occlusion(eye,yaw) {
    const ca = Math.cos(yaw*Math.PI/180), sa = Math.sin(yaw*Math.PI/180);
    const bins = new Float32Array(768).fill(Infinity);
    function project(x,z,X,Z,write) {
      x -= eye[0]; X -= eye[0]; z -= eye[2]; Z -= eye[2];
      const a = x*sa+z*ca, b = X*sa+z*ca, c = X*sa+Z*ca, d = x*sa+Z*ca;
      const near = Math.min(a,b,c,d);
      if (near < .1) return false;
      const p = (x*ca-z*sa)/a, q = (X*ca-z*sa)/b, r = (X*ca-Z*sa)/c, s = (x*ca-Z*sa)/d;
      const lo = 384+128*Math.min(p,q,r,s), hi = 384+128*Math.max(p,q,r,s);
      if (write) {
        const far = Math.max(a,b,c,d)+.01;
        for (let i=Math.max(0,Math.ceil(lo+.001)); i<Math.min(768,Math.floor(hi-.001)); i++) {
          if (far < bins[i]) bins[i] = far;
        }
      } else {
        if (lo <= 0 || hi >= 768) return false;
        for (let i=Math.floor(lo); i<hi; i++) if (near <= bins[i]) return false;
        return true;
      }
    }
    return ({ mesh, spans }) => {
      const [x,y,z] = mesh.origin;
      if (!mesh.idx.length || eye[1] <= y || eye[1] >= y+28) return false;
      if (project(x,z,x+32,z+32,false)) return true;
      if (mesh.prisms) return false; // a stepped raster can over-cover a slant
      for (const box of solids(spans)) project(box[0],box[1],box[2],box[3],true);
      return false;
    };
  }

  // Same two short dips and isolated third one as app/09-roam.js.
  // Never exceed its 14% maximum or animate under reduced motion.
  function flicker(seconds) {
    const ms = (seconds*1000)%6700;
    const dip = (start,length) => Math.max(0,Math.min(1,(ms-start)/4,(start+length-ms)/6));
    return .14*(dip(4154,38)+.6*dip(4232,26)+.75*dip(5923,30));
  }

  function install(S) {
    const { gl } = S, tiles = root.WorldTiles;
    const use = S.program(vertex, fragment(S)), palette = materials(S);
    const mirror = S.target(10,true);
    const reduced = root.matchMedia('(prefers-reduced-motion: reduce)');
    const bench = new URLSearchParams(root.location.search).has('bench');
    const gpu = new Map(), fading = new Map();
    let drawn = 0, tris = 0, late = 0, lit = 0, pulse = 0, mirrors = 0;
    // The worker delivers one tile per message, nearest first. Do the
    // mesh's CPU work and upload there, not in one burst on a first view.
    function prepare({ key, mesh, spans }) {
      if (!mesh.idx.length || gpu.has(key)) return;
      solids(spans);
      gpu.set(key, upload(S, { mesh, spans }));
    }
    function update({ key,dirty,light }) {
      const item = gpu.get(key);
      if (!item) return;
      if (dirty && item.light) item.light.patch(light,dirty);
      else {
        item.light?.free();
        item.light = S.software && light.levels.length ? lighting(S, light) : null;
        if (item.last !== undefined) item.arrived = performance.now();
      }
    }
    function drop(key) {
      gpu.get(key)?.light?.free();
      gpu.get(key)?.free();
      gpu.delete(key);
      fading.delete(key);
    }
    const release = tiles.onRelease(drop), rebake = tiles.onLight(update);
    const arrive = S.software ? tiles.onTile?.(prepare) : null;
    S.unsubscribe = () => { release(); rebake(); arrive?.(); };
    S.cleanup.push(() => { for (const key of gpu.keys()) drop(key); });
    S.sceneStats = () => ({ uploaded: gpu.size, drawn, tris, lit, mirrors, lateFades: late });
    S.keepCoarse = key => fading.has(key) || gpu.get(key)?.last === S.frames - 1;

    // Linking alone doesn't build the driver's depth-tested and blended
    // pipelines. Exercise both with a single pixel in the private scene
    // target, without loading a world or putting anything in the tile cache.
    S.primeScene = () => {
      const u = use();
      const mesh = { pos: new Float32Array([-1,-1,1, -1,3,1, 3,-1,1]),
        nrm: new Int8Array(12), mat: new Uint8Array(3), zone: new Uint16Array(3),
        lamp: new Uint16Array(3), fin: new Uint8Array(3), origin: [0,0,0],
        idx: new Uint16Array([0,1,2]) };
      const record = upload(S, { mesh, spans: { zones: [0,1000,1000,0,0,0,0,0,0,0,0,0,0] } });
      gl.uniformMatrix3fv(u.camera,false,view(0,0,0));
      gl.uniform4f(u.lens,1,1,1,-1);
      gl.uniform2f(u.screen,1,1);
      gl.uniform1i(u.finish,5); gl.uniform1i(u.fields,5);
      gl.uniform1i(u.zones,6); gl.uniform1i(u.fixtures,6);
      gl.uniform1i(u.tone,8); gl.uniform1i(u.reflection,8);
      gl.uniform1i(u.depth,true);
      gl.bindVertexArray(record.vao);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE); gl.frontFace(gl.CW);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.drawElements(gl.TRIANGLES,3,gl.UNSIGNED_SHORT,0);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.drawElements(gl.TRIANGLES,3,gl.UNSIGNED_SHORT,0);
      gl.disable(gl.BLEND); gl.depthMask(true);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
      gl.bindVertexArray(null);
      record.free();
    };

    S.visible = ({ eye, yaw = 0, pitch = 0, roll = 0, fov = 90, shift = 0 }, w, h) => {
      const sx = 1/Math.tan(fov*Math.PI/360);
      return frustum(eye, view(yaw,pitch,roll), sx, sx*w/h/(1+2*Math.abs(shift)), Infinity);
    };

    // Figure samples use the same floor maps and pulse as the floor below.
    S.lightAt = ([x,y,z]) => {
      for (const { key, mesh: { origin: [ox,oy,oz] } } of tiles.values()) {
        const a = x-ox, b = y-oy, c = z-oz;
        if (a < 0 || a >= 32 || c < 0 || c >= 32 || b < 0 || b >= 28) continue;
        const support = tiles.world().support(x,y,z,0);
        if (!support) continue;
        const zone = root.WorldSpans.zone(support.tile,support.zone);
        const floor = root.WorldLights.level(support.tile,support.index)*3-oy;
        const level = tiles.light(key)?.levels.find(l => floor >= l.y0 && floor < l.y1);
        if (!level) continue;
        const u = a*2+.5, v = c*2+.5, i = Math.floor(u), j = Math.floor(v), rgb = [0,0,0];
        for (let dz = 0; dz < 2; dz++) for (let dx = 0; dx < 2; dx++) {
          const k = 4*((j+dz)*66+i+dx);
          const w = (1-Math.abs(u-i-dx))*(1-Math.abs(v-j-dz))*(1-pulse*level.map[k+3]/255);
          for (let n = 0; n < 3; n++) rgb[n] += level.map[k+n]*w*2/255;
        }
        const gain = exposure(zone), fill = look(zone).light.fill || 0;
        return rgb.map(e => e*gain+fill*Math.min(1,10*rgb[1]*gain)/(1+4*e*gain));
      }
      return [.02,.02,.02];
    };

    S.drawScene = ({ eye, yaw = 0, pitch = 0, roll = 0, fov = 90, shift = 0, haze = S.haze,
      depth = false, clear, time, sharp = false, gloss = 0 }, w, h) => {
      const R = view(yaw, pitch, roll);
      const sx = 1 / Math.tan(fov * Math.PI / 360), sy = sx * w / h;
      const reach = S.range(haze), far = reach || 256, near = .025;
      const hazeDensity = !reach ? 0 : haze === 'today' ? .055 : .018;
      const under = !depth && tiles.world().support(...eye,0);
      const mirrorY = under && !under.gradeX && !under.gradeZ ? under.floor : -Infinity;
      const surface = under && root.WorldSpans.zone(under.tile,under.zone);
      const i = surface ? 4*(surface.wall & 15) : 0;
      const tint = palette.lamps.slice(i,i+3), fog = palette.mists.slice(i,i+3);
      pulse = flicker(time ?? (bench || reduced.matches || sharp ? 0 : performance.now()/1000));
      mirrors = 0;
      const camera = { eye,yaw,R,sx,sy,near,far,shift,reach,hazeDensity,fog,tint,mirrorY,depth,clear,gloss,sharp };
      if (Number.isFinite(mirrorY) && (gloss || glossOf(surface))) {
        const reflected = R.slice();
        for (let i = 3; i < 6; i++) reflected[i] *= -1;
        const mw = Math.ceil(w/4), mh = Math.ceil(h/4);
        mirror(mw,mh);
        pass({ ...camera, eye:[eye[0], 2*mirrorY-eye[1], eye[2]], R:reflected },mw,mh,true);
        S.sceneTarget(w,h);
        mirrors++;
      }
      pass(camera,w,h,false);
      if (!depth) S.drawFigures(camera,w,h);
    };

    function pass({ eye,yaw,R,sx,sy,near,far,shift,hazeDensity,mirrorY,depth,clear,gloss,sharp,fog },w,h,mirrored) {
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
      for (const key in palette) gl.uniform4fv(u[key+'[0]'],palette[key]);
      gl.uniform1f(u.hazeDensity,hazeDensity); gl.uniform1f(u.pulse,pulse);
      gl.uniform1i(u.tone,8); gl.uniform1i(u.reflection, mirrored || !mirrors ? 8 : 10);
      gl.uniform1i(u.mirrored,mirrored);
      gl.uniform1f(u.mirrorY,mirrored || mirrors ? mirrorY-eye[1] : -1e6);
      gl.uniform1f(u.gloss,gloss);
      S.bindFigures(u,eye);
      gl.uniform1i(u.depth, depth);
      gl.uniform2f(u.screen, w, h);
      gl.clearColor(...(clear || (depth ? [0,0,0] : fog.map(x => mirrored ? .25*x : (1-Math.exp(-1.9*x))**.92))), 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE); gl.frontFace(mirrored ? gl.CCW : gl.CW);
      drawn = tris = lit = 0;
      const now = performance.now(), glass = [];
      function draw({ key, mesh }, fade = 0) {
        if (!mesh.idx.length) return;
        let record = gpu.get(key);
        if (!record) {
          record = upload(S, { mesh, spans: tiles.spansFor(key) });
          gpu.set(key, record);
        }
        if (!record.light) {
          const light = tiles.light(key);
          if (light?.levels.length) record.light = lighting(S,light);
        }
        record.last = S.frames;
        if (record.light) lit++;
        bind(record, mesh, fade);
        let first = 0;
        if (record.groups) for (const g of record.groups) {
          if (g.sign * (eye[g.axis] - mesh.origin[g.axis]) >= g.near - .01) continue;
          const count = g.end - g.count - first;
          if (count) gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, first*2);
          first = g.end;
          tris -= g.count / 3;
        }
        const count = (depth ? mesh.idx.length : record.opaque) - first;
        if (count) gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, first*2);
        if (!depth && mesh.idx.length !== record.opaque) glass.push({ record, mesh, fade });
        drawn++; tris += mesh.counts.tris;
      }
      function bind(record, mesh, fade) {
        gl.uniform1i(u.preview,!record.light);
        // A late light map replaces only previously visible provisional
        // geometry, never the whole view or a lamp-kill patch.
        gl.uniform1f(u.developed,record.arrived && !sharp ? Math.min(1,(now-record.arrived)/1000) : 1);
        gl.uniform1i(u.fields,record.light ? 7 : 5);
        gl.uniform1i(u.fixtures,record.light ? 9 : 6);
        if (record.light) record.light.bind();
        gl.activeTexture(gl.TEXTURE6);
        const o = mesh.origin;
        gl.uniform3f(u.tile, o[0]-base[0], o[1]-base[1], o[2]-base[2]);
        // Slanted wallpaper projects onto the signed-byte tangent / 127.
        // Reducing first keeps the phase precise at distant tile seams.
        gl.uniform2f(u.phase, o[0]%127, o[2]%127);
        gl.uniform1f(u.fade, fade);
        gl.bindTexture(gl.TEXTURE_2D, record.zones);
        gl.bindVertexArray(record.vao);
      }
      const hidden = occlusion(eye,yaw);
      for (const pair of Array.from(selected.values()).sort((a, b) => a.d - b.d)) {
        const full = pair[0], coarse = pair[1];
        if (!mirrored && hidden(full || coarse)) continue;
        if (full && coarse && !depth && S.keepCoarse(coarse.key)) {
          if (!fading.has(coarse.key)) { fading.set(coarse.key, now); late++; }
          const t = Math.max(.0001, (now - fading.get(coarse.key)) / 1000);
          if (t < 1) { draw(full, t); draw(coarse, -t); continue; }
          fading.delete(coarse.key);
        }
        draw(full || coarse);
      }
      if (glass.length) {
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        for (const { record, mesh, fade } of glass.reverse()) {
          bind(record, mesh, fade);
          gl.drawElements(gl.TRIANGLES, mesh.idx.length-record.opaque, gl.UNSIGNED_SHORT, record.opaque*2);
        }
        gl.disable(gl.BLEND);
        gl.depthMask(true);
      }
      for (const key of fading.keys()) if (gpu.get(key)?.last !== S.frames) fading.delete(key);
      gl.bindVertexArray(null);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    }
  }
  (root.Level0GLParts || (root.Level0GLParts = {}))['01-scene'] = install;
})(window);
