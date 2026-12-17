/* level0/deep/10-camera.js — the deep level, layer 10: camera.
 * Owns the camera and the conservative frustum: camera, boxVisible, classicalBoxVisible,
 * nearBody.
 * Needs: 01-contract (CS, DEG, DEFAULTS).
 * Installed by quantum.js (the entry) in a fixed order; see parts.json.
 */
'use strict';
(function (root) {
  function install(S) {
    const { CS, DEG, DEFAULTS } = S;

    /* ---------- camera and the conservative frustum ---------- */
    // R = Rz(roll) * Rx(pitch) * Ry(-yaw), copied from render.js; its rows are right, up,
    // forward in world space. Half-angles come from the shared focal length, plus a margin.
    function camera(v) {
      const yaw = (v.yaw || 0) * DEG, pitch = (v.pitch || 0) * DEG, roll = (v.roll || 0) * DEG;
      const ca = Math.cos(yaw), sa = Math.sin(yaw);
      const cb = Math.cos(pitch), sb = Math.sin(pitch);
      const cg = Math.cos(roll), sg = Math.sin(roll);
      const a0 = ca, a1 = 0, a2 = -sa, a3 = -sb * sa, a4 = cb, a5 = -sb * ca, a6 = cb * sa, a7 = sb, a8 = cb * ca;
      const m0 = cg * a0 - sg * a3, m1 = cg * a1 - sg * a4, m2 = cg * a2 - sg * a5;
      const m3 = sg * a0 + cg * a3, m4 = sg * a1 + cg * a4, m5 = sg * a2 + cg * a5;
      const w = v.w || 1440, h = v.h || 900;
      const f = v.f || 0.5 * Math.sqrt(w * h) / Math.tan(37 * DEG);
      return {
        eye: [v.x, v.ey === undefined ? 1.6 : v.ey, v.z],
        right: [m0, m1, m2], up: [m3, m4, m5], fwd: [a6, a7, a8],
        tanH: (w / 2 + 2) / f, tanV: (h / 2 + 2) / f, far: v.far || DEFAULTS.far, near: DEFAULTS.near,
      };
    }

    // Conservative box/pyramid plane tests. Checking only corners misses boxes
    // whose edges cross the frustum without enclosing its forward axis.
    // yMid/yHalf default to storey 0's local envelope; stacked storeys pass their world elevation.
    function boxVisible(cam, cx, cz, pad, yMid = 1.5, yHalf = 3.2) {
      const horizontal = CS / 2 + pad, vertical = yHalf;
      const x = (cx + 0.5) * CS - cam.eye[0], z = (cz + 0.5) * CS - cam.eye[2], y = yMid - cam.eye[1];
      const [fx, fy, fz] = cam.fwd, d = x * fx + y * fy + z * fz;
      const spread = (a, b, c) => horizontal * (Math.abs(a) + Math.abs(c)) + vertical * Math.abs(b);
      const extent = spread(fx, fy, fz);
      if (d + extent <= cam.near || d - extent > cam.far) return false;
      const across = ([a, b, c], angle) => {
        const t = d * angle, side = x * a + y * b + z * c;
        return t + side + spread(fx * angle + a, fy * angle + b, fz * angle + c) >= 0 &&
          t - side + spread(fx * angle - a, fy * angle - b, fz * angle - c) >= 0;
      };
      return across(cam.right, cam.tanH) && across(cam.up, cam.tanV);
    }

    // The protected tour keeps its original observation envelope and clip heights.
    function classicalBoxVisible(cam, cx, cz, pad) {
      const x0 = cx * CS - pad, x1 = cx * CS + CS + pad;
      const z0 = cz * CS - pad, z1 = cz * CS + CS + pad;
      const y0 = -1, y1 = 6;
      const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
      for (let c = 0; c < 8; c++) {
        const px = (c & 1) ? x1 : x0, pz = (c & 2) ? z1 : z0, py = (c & 4) ? y1 : y0;
        const dx = px - ex, dy = py - ey, dz = pz - ez;
        const d = dx * cam.fwd[0] + dy * cam.fwd[1] + dz * cam.fwd[2];
        if (d <= cam.near || d > cam.far) continue;
        if (Math.abs(dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2]) <= d * cam.tanH + 0.75 &&
            Math.abs(dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2]) <= d * cam.tanV + 0.75) return true;
      }
      for (const t of [1, 3, 6, 10, 16, 24, 32]) {
        if (t > cam.far) break;
        const px = ex + cam.fwd[0] * t, py = ey + cam.fwd[1] * t, pz = ez + cam.fwd[2] * t;
        if (px >= x0 && px <= x1 && py >= y0 && py <= y1 && pz >= z0 && pz <= z1) return true;
      }
      return false;
    }

    function nearBody(cam, cx, cz, hold) {
      const x0 = cx * CS, x1 = x0 + CS, z0 = cz * CS, z1 = z0 + CS;
      const dx = Math.max(x0 - cam.eye[0], 0, cam.eye[0] - x1);
      const dz = Math.max(z0 - cam.eye[2], 0, cam.eye[2] - z1);
      return dx * dx + dz * dz <= hold * hold;
    }

    Object.assign(S, { camera, boxVisible, classicalBoxVisible, nearBody });
    return function link() {};
  }
  if (typeof module === 'object' && module.exports) module.exports = install;
  else (root.QuantumParts || (root.QuantumParts = {}))['10-camera'] = install;
})(typeof globalThis !== 'undefined' ? globalThis : this);
