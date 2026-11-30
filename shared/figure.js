/* People in Level 0: a body is a skeleton of joints with rounded shapes hung on it, which the
   renderer traces as one solid (level0/render/11-figures.js). Pure: no DOM.

   A person is a recipe: a palette, the joints of a relaxed stand in body space (x right, y up,
   z forward, metres, feet on y = 0), and the shapes. Each shape is a round cone between two
   points, each point a joint plus an offset, with a radius at each end and a material.
   Torso and hips are two cones side by side, so their section is an oval, not a tube.

   Figure.place(recipe, x, y, z, yaw, out) writes the shapes in world space for one standing
   body: 9 numbers per shape (ax ay az bx by bz r1 r2 material), and fills out.frame with the
   body and head frames that the materials paint in (collar, glasses, hairline). Yaw is the
   heading in degrees, the camera's convention: 0 faces +z, 90 faces +x. */
(function () {
  'use strict';

  // Material ids, shared with the renderer.
  const M = { SKIN: 0, HEAD: 1, HAIR: 2, SHIRT: 3, TROUSERS: 4, SHOE: 5, SLEEVE: 6 };

  // Şeref, 1.78 m, from the story photo: slim, dark brown hair messy on top and fuller at the
  // front, thin dark glasses, an olive short-sleeved collared shirt open at the neck, black
  // straight trousers, light grey sneakers with pale soles.
  const SEREF = {
    name: 'Şeref',
    height: 1.78,
    glasses: true,
    // Colours before light, on the scale of the wallpaper (0.86, 0.74, 0.40) and the carpet:
    // skin and cloth reflect far less than the pale wallpaper does.
    palette: {
      [M.SKIN]: [0.6, 0.41, 0.31],
      [M.HEAD]: [0.6, 0.41, 0.31],
      [M.HAIR]: [0.07, 0.047, 0.032],
      [M.SHIRT]: [0.25, 0.235, 0.14],
      [M.SLEEVE]: [0.25, 0.235, 0.14],
      [M.TROUSERS]: [0.04, 0.04, 0.046],
      [M.SHOE]: [0.42, 0.42, 0.405],
    },
    // A relaxed stand, the weight a little on the right leg, feet turned out a touch, arms
    // hanging close with the elbows soft and the hands a little forward of the thighs.
    joints: {
      head: [0, 1.672, -0.012],
      neck: [0, 1.5, -0.014],
      chest: [0, 1.3, 0],
      pelvis: [0, 0.97, 0],
      shoulderL: [-0.172, 1.405, -0.018], shoulderR: [0.172, 1.402, -0.018],
      elbowL: [-0.2, 1.125, -0.03], elbowR: [0.197, 1.122, -0.026],
      wristL: [-0.197, 0.87, 0.028], wristR: [0.193, 0.868, 0.034],
      hipL: [-0.086, 0.925, 0], hipR: [0.088, 0.922, 0.004],
      kneeL: [-0.096, 0.505, 0.02], kneeR: [0.092, 0.5, 0.01],
      ankleL: [-0.108, 0.08, -0.02], ankleR: [0.098, 0.078, -0.014],
    },
    // [jointA, offA, jointB, offB, r1, r2, material]
    shapes: [
      // Head: skull, face and jaw, nose, ears; the hairline, glasses and features are painted.
      ['head', [0, 0, 0], 'head', [0, 0.016, -0.006], 0.086, 0.085, M.HEAD],
      ['head', [0, -0.02, 0.036], 'head', [0, -0.084, 0.05], 0.066, 0.04, M.HEAD],
      ['head', [0, -0.004, 0.094], 'head', [0, -0.034, 0.107], 0.009, 0.015, M.HEAD],
      ['head', [-0.083, -0.006, -0.004], 'head', [-0.085, -0.03, -0.008], 0.017, 0.015, M.HEAD],
      ['head', [0.083, -0.006, -0.004], 'head', [0.085, -0.03, -0.008], 0.017, 0.015, M.HEAD],
      // The jaw from below each ear to the chin.
      ['head', [-0.05, -0.035, -0.004], 'head', [-0.018, -0.086, 0.046], 0.022, 0.02, M.HEAD],
      ['head', [0.05, -0.035, -0.004], 'head', [0.018, -0.086, 0.046], 0.022, 0.02, M.HEAD],
      // Messy hair, pushed up and back with the volume on top; the fringe lifts off the forehead.
      ['head', [0.01, 0.06, 0.045], 'head', [-0.02, 0.07, 0.0], 0.042, 0.046, M.HAIR],
      ['head', [-0.04, 0.058, -0.01], 'head', [-0.03, 0.045, -0.062], 0.044, 0.048, M.HAIR],
      ['head', [0.042, 0.056, -0.004], 'head', [0.032, 0.044, -0.058], 0.043, 0.047, M.HAIR],
      ['head', [0.028, 0.072, 0.052], 'head', [-0.028, 0.068, 0.05], 0.028, 0.026, M.HAIR],
      ['head', [0, 0.014, -0.078], 'head', [0, -0.05, -0.07], 0.052, 0.046, M.HAIR],
      // Neck, and the collar standing round the back of it.
      ['neck', [0, -0.02, 0], 'head', [0, -0.07, 0.0], 0.052, 0.047, M.SKIN],
      ['neck', [-0.048, -0.014, -0.032], 'neck', [-0.056, -0.034, 0.018], 0.013, 0.011, M.SHIRT],
      ['neck', [0.048, -0.014, -0.032], 'neck', [0.056, -0.034, 0.018], 0.013, 0.011, M.SHIRT],
      // Chest and waist, two cones side by side for an oval section; the shoulders slope
      // down from the neck. The shirt is tucked in at the belt.
      ['chest', [-0.07, -0.12, 0.006], 'chest', [-0.064, 0.05, -0.004], 0.094, 0.09, M.SHIRT],
      ['chest', [0.07, -0.12, 0.006], 'chest', [0.064, 0.05, -0.004], 0.094, 0.09, M.SHIRT],
      ['chest', [-0.04, 0.17, -0.02], 'shoulderL', [0.008, 0.0, 0], 0.05, 0.05, M.SHIRT],
      ['chest', [0.04, 0.17, -0.02], 'shoulderR', [-0.008, 0.0, 0], 0.05, 0.05, M.SHIRT],
      ['pelvis', [-0.05, 0.035, 0.002], 'chest', [-0.064, -0.13, 0.006], 0.09, 0.096, M.SHIRT],
      ['pelvis', [0.05, 0.035, 0.002], 'chest', [0.064, -0.13, 0.006], 0.09, 0.096, M.SHIRT],
      // Hips in the trousers.
      ['pelvis', [-0.062, -0.07, 0], 'pelvis', [-0.054, 0.03, 0], 0.098, 0.091, M.TROUSERS],
      ['pelvis', [0.062, -0.07, 0], 'pelvis', [0.054, 0.03, 0], 0.098, 0.091, M.TROUSERS],
      // Arms: skin, a short sleeve over the top half of the upper arm, the hand.
      ['shoulderL', [0, 0, 0], 'elbowL', [0, 0, 0], 0.045, 0.036, M.SKIN],
      ['shoulderR', [0, 0, 0], 'elbowR', [0, 0, 0], 0.045, 0.036, M.SKIN],
      ['shoulderL', [0, 0.008, 0], 'shoulderL', [-0.012, -0.15, -0.006], 0.053, 0.05, M.SLEEVE],
      ['shoulderR', [0, 0.008, 0], 'shoulderR', [0.011, -0.15, -0.004], 0.053, 0.05, M.SLEEVE],
      ['elbowL', [0, 0, 0], 'wristL', [0, 0, 0], 0.036, 0.027, M.SKIN],
      ['elbowR', [0, 0, 0], 'wristR', [0, 0, 0], 0.036, 0.027, M.SKIN],
      ['wristL', [0, -0.012, 0], 'wristL', [0.006, -0.14, 0.018], 0.026, 0.022, M.SKIN],
      ['wristR', [0, -0.012, 0], 'wristR', [-0.006, -0.14, 0.018], 0.026, 0.022, M.SKIN],
      // Legs in straight black trousers.
      ['hipL', [0, 0, 0], 'kneeL', [0, 0, 0], 0.074, 0.056, M.TROUSERS],
      ['hipR', [0, 0, 0], 'kneeR', [0, 0, 0], 0.074, 0.056, M.TROUSERS],
      ['kneeL', [0, 0, 0], 'ankleL', [0, 0.03, 0], 0.055, 0.048, M.TROUSERS],
      ['kneeR', [0, 0, 0], 'ankleR', [0, 0.03, 0], 0.055, 0.048, M.TROUSERS],
      // Sneakers: heel to toe, a little turned out, flat on the floor.
      ['ankleL', [0.002, -0.038, -0.045], 'ankleL', [-0.024, -0.046, 0.17], 0.042, 0.034, M.SHOE],
      ['ankleR', [-0.002, -0.036, -0.045], 'ankleR', [0.02, -0.044, 0.17], 0.042, 0.034, M.SHOE],
    ],
  };

  const STRIDE = 9;

  function place(recipe, x, y, z, yaw, out) {
    const a = yaw * Math.PI / 180, fx = Math.sin(a), fz = Math.cos(a), rx = fz, rz = -fx;
    const J = recipe.joints, list = recipe.shapes;
    const n = list.length;
    if (!out.prims || out.prims.length < n * STRIDE) out.prims = new Float64Array(n * STRIDE);
    if (!out.frame) out.frame = new Float64Array(12);
    const P = out.prims;
    const world = (j, o, k) => {
      const lx = J[j][0] + o[0], ly = J[j][1] + o[1], lz = J[j][2] + o[2];
      P[k] = x + lx * rx + lz * fx; P[k + 1] = y + ly; P[k + 2] = z + lx * rz + lz * fz;
    };
    for (let i = 0; i < n; i++) {
      const s = list[i], k = i * STRIDE;
      world(s[0], s[1], k);
      world(s[2], s[3], k + 3);
      P[k + 6] = s[4]; P[k + 7] = s[5]; P[k + 8] = s[6];
    }
    // Frame: body root, body forward, head centre, head forward (the head faces the body).
    const F = out.frame, h = J.head;
    F[0] = x; F[1] = y; F[2] = z; F[3] = fx; F[4] = 0; F[5] = fz;
    F[6] = x + h[0] * rx + h[2] * fx; F[7] = y + h[1]; F[8] = z + h[0] * rz + h[2] * fz;
    F[9] = fx; F[10] = 0; F[11] = fz;
    out.n = n;
    out.palette = recipe.palette;
    out.glasses = !!recipe.glasses;
    return out;
  }

  const Figure = { M, SEREF, STRIDE, place };
  if (typeof window !== 'undefined') window.Figure = Figure;
  if (typeof module !== 'undefined') module.exports = Figure;
})();
