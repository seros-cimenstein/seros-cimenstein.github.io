// Materials: owns the texture cache, shaders and shared scene uniforms used by the bake.
import { createSurfaces } from '../textures/surfaces.js';

export const CH = 24;                  // lamp channels per mesh

const SURF_VS = `
attribute vec4 l0; attribute vec4 l1; attribute vec4 l2; attribute vec4 l3; attribute vec4 l4; attribute vec4 l5;
attribute vec2 ad;
attribute vec3 col;
uniform vec4 uR[6]; uniform vec4 uG[6]; uniform vec4 uB[6];
uniform vec2 uUv;
varying vec2 vUv;
varying vec3 vE;
varying vec3 vCol;
varying float vDirt;
varying float vDepth;
void main() {
  vE = vec3(
    dot(l0, uR[0]) + dot(l1, uR[1]) + dot(l2, uR[2]) + dot(l3, uR[3]) + dot(l4, uR[4]) + dot(l5, uR[5]),
    dot(l0, uG[0]) + dot(l1, uG[1]) + dot(l2, uG[2]) + dot(l3, uG[3]) + dot(l4, uG[4]) + dot(l5, uG[5]),
    dot(l0, uB[0]) + dot(l1, uB[1]) + dot(l2, uB[2]) + dot(l3, uB[3]) + dot(l4, uB[4]) + dot(l5, uB[5])) * ad.x;
  vDirt = ad.y;
  vCol = col;
  vUv = uv * uUv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const SURF_FS = `
uniform sampler2D map;
uniform float uAmb;
uniform vec3 uFogC;
uniform float uFogD;
varying vec2 vUv;
varying vec3 vE;
varying vec3 vCol;
varying float vDirt;
varying float vDepth;
void main() {
  vec3 alb = texture2D(map, vUv).rgb * vCol * vDirt;
  vec3 c = alb * (vE + vec3(uAmb));
  float f = 1.0 - exp(-uFogD * uFogD * vDepth * vDepth);
  gl_FragColor = vec4(mix(c, uFogC, f), 1.0);
}`;
const PANEL_VS = `
attribute float lampId;
attribute vec3 tint;
uniform vec4 uLv[32];
varying float vL;
varying vec2 vUv;
varying vec3 vTint;
varying float vDepth;
void main() {
  int i = int(lampId + 0.5);
  vec4 q = uLv[i / 4];
  int c = i - (i / 4) * 4;
  vL = c == 0 ? q.x : (c == 1 ? q.y : (c == 2 ? q.z : q.w));
  vUv = uv;
  vTint = tint;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const PANEL_FS = `
uniform vec3 uFogC;
uniform float uFogD;
varying float vL;
varying vec2 vUv;
varying vec3 vTint;
varying float vDepth;
void main() {
  vec2 e = min(vUv, 1.0 - vUv);
  float rim = step(0.05, min(e.x, e.y));
  vec2 g = fract(vUv * vec2(18.0, 36.0));
  float prism = 0.84 + 0.16 * step(0.5, g.x) * step(0.5, g.y);
  float glow = 0.72 + 0.28 * smoothstep(0.0, 0.3, min(e.x, e.y));
  vec3 lit = vTint * 5.0 * prism * glow * vL;
  vec3 c = mix(vec3(0.006), vec3(0.012, 0.0115, 0.01) + lit, rim);
  float f = 1.0 - exp(-uFogD * uFogD * vDepth * vDepth);
  gl_FragColor = vec4(mix(c, uFogC, f), 1.0);
}`;

export function createMaterials({ THREE, scene }) {
  const surfaces = createSurfaces(THREE);
  const uAmb = { value: 0.0012 };
  const uFogC = { value: new THREE.Color(0x050604) };
  const uFogD = { value: 0.05 };

  function matKey(m) {
    if (!m.key) m.key = (m.tex ? surfaces.key(m.tex) : 'white') + '|' + (m.size ? m.size.join('x') : '1') + (m.uvLocal ? '|L' : '');
    return m.key;
  }

  function bindSurface(C, bk, out, geo, ids) {
    const m = bk.mat;
    let map = surfaces.white;
    if (m.tex) { map = surfaces.get(m.tex); C.specs.push(m.tex); }
    const uR = new Float32Array(CH), uG = new Float32Array(CH), uB = new Float32Array(CH);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        map: { value: map },
        uUv: { value: new THREE.Vector2(m.size ? 1 / m.size[0] : 1, m.size ? 1 / m.size[1] : 1) },
        uAmb, uFogC, uFogD, uR: { value: uR }, uG: { value: uG }, uB: { value: uB },
      },
      vertexShader: SURF_VS, fragmentShader: SURF_FS,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.matrixAutoUpdate = false;
    out.push({ mesh, ids, uR, uG, uB, tog: bk.tog });
  }

  function panelMaterial(C) {
    return new THREE.ShaderMaterial({ uniforms: { uLv: { value: C.uLv }, uFogC, uFogD }, vertexShader: PANEL_VS, fragmentShader: PANEL_FS, side: THREE.DoubleSide });
  }

  function refreshFog() {
    if (scene.fog && scene.fog.density !== undefined) { uFogD.value = scene.fog.density; uFogC.value.copy(scene.fog.color); }
  }

  return { surfaces, matKey, bindSurface, panelMaterial, refreshFog };
}
