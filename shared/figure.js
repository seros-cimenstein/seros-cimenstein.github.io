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
  const M = { SKIN: 0, HEAD: 1, HAIR: 2, SHIRT: 3, TROUSERS: 4, SHOE: 5, SLEEVE: 6, TEE: 7, SCARF: 8 };

  // Şeref, 1.78 m, from his mirror photo: a solid, broad build (wide shoulders, deep chest, a
  // little belly, thick arms and legs), a full face, thick wavy dark hair with a big top and a
  // fringe, thin dark glasses, a dark neck gaiter, an open olive-brown overshirt jacket with
  // chest pockets and long sleeves over a black graphic tee, dark jeans. The shoes are out of
  // the photo; dark sneakers with pale soles.
  const SEREF = {
    name: 'Şeref',
    height: 1.78,
    glasses: true,
    // Colours before light, on the scale of the wallpaper (0.86, 0.74, 0.40) and the carpet:
    // skin and cloth reflect far less than the pale wallpaper does.
    palette: {
      [M.SKIN]: [0.62, 0.43, 0.35],
      [M.HEAD]: [0.62, 0.43, 0.35],
      [M.HAIR]: [0.05, 0.035, 0.026],
      [M.SHIRT]: [0.155, 0.13, 0.072],
      [M.SLEEVE]: [0.155, 0.13, 0.072],
      [M.TROUSERS]: [0.05, 0.052, 0.06],
      [M.SHOE]: [0.085, 0.08, 0.075],
      [M.TEE]: [0.03, 0.03, 0.032],
      [M.SCARF]: [0.032, 0.032, 0.036],
    },
    // A relaxed stand, the weight a little on the right leg, feet apart and turned out a touch,
    // the arms hanging clear of the broad trunk with the elbows soft.
    joints: {
      head: [0, 1.662, -0.008],
      neck: [0, 1.5, -0.012],
      chest: [0, 1.3, 0],
      pelvis: [0, 0.97, 0],
      shoulderL: [-0.2, 1.405, -0.02], shoulderR: [0.2, 1.402, -0.02],
      elbowL: [-0.238, 1.115, -0.035], elbowR: [0.235, 1.112, -0.03],
      wristL: [-0.238, 0.862, 0.026], wristR: [0.234, 0.86, 0.032],
      hipL: [-0.096, 0.92, 0], hipR: [0.098, 0.917, 0.004],
      kneeL: [-0.104, 0.5, 0.02], kneeR: [0.1, 0.496, 0.01],
      ankleL: [-0.114, 0.08, -0.02], ankleR: [0.106, 0.078, -0.014],
    },
    // [jointA, offA, jointB, offB, r1, r2, material]
    shapes: [
      // Head: skull, a full face and jaw, nose, ears; the hairline, glasses and features are painted.
      ['head', [0, 0, 0], 'head', [0, 0.016, -0.006], 0.088, 0.086, M.HEAD],
      ['head', [0, -0.02, 0.036], 'head', [0, -0.084, 0.046], 0.071, 0.046, M.HEAD],
      ['head', [0, -0.004, 0.096], 'head', [0, -0.035, 0.109], 0.01, 0.017, M.HEAD],
      ['head', [-0.085, -0.006, -0.004], 'head', [-0.087, -0.03, -0.008], 0.017, 0.015, M.HEAD],
      ['head', [0.085, -0.006, -0.004], 'head', [0.087, -0.03, -0.008], 0.017, 0.015, M.HEAD],
      // The jaw from below each ear to the chin, full at the cheeks.
      ['head', [-0.054, -0.036, -0.002], 'head', [-0.02, -0.088, 0.044], 0.027, 0.023, M.HEAD],
      ['head', [0.054, -0.036, -0.002], 'head', [0.02, -0.088, 0.044], 0.027, 0.023, M.HEAD],
      // Thick wavy hair: a big crown, waves on top, full sides over the ear tops, the back, a
      // fringe parted and falling onto the forehead, and curls breaking the outline.
      ['head', [0, 0.08, 0.004], 'head', [-0.01, 0.072, -0.05], 0.066, 0.062, M.HAIR],
      ['head', [0.036, 0.09, 0.04], 'head', [-0.03, 0.094, 0.026], 0.04, 0.038, M.HAIR],
      ['head', [-0.062, 0.05, 0.006], 'head', [-0.074, 0.014, -0.032], 0.045, 0.039, M.HAIR],
      ['head', [0.062, 0.05, 0.006], 'head', [0.074, 0.014, -0.032], 0.045, 0.039, M.HAIR],
      ['head', [0, 0.03, -0.076], 'head', [0, -0.045, -0.07], 0.06, 0.052, M.HAIR],
      ['head', [-0.046, 0.058, 0.06], 'head', [-0.004, 0.03, 0.082], 0.034, 0.026, M.HAIR],
      ['head', [0.044, 0.062, 0.058], 'head', [0.016, 0.04, 0.078], 0.03, 0.026, M.HAIR],
      ['head', [-0.05, 0.1, 0.02], 'head', [-0.07, 0.085, -0.02], 0.03, 0.028, M.HAIR],
      ['head', [0.058, 0.096, -0.012], 'head', [0.075, 0.07, 0.02], 0.028, 0.026, M.HAIR],
      ['head', [0.004, 0.118, 0.0], 'head', [0.02, 0.11, -0.04], 0.026, 0.024, M.HAIR],
      // The neck gaiter up to the chin, and the jacket collar spread round it.
      ['neck', [0, -0.03, 0], 'head', [0, -0.084, -0.006], 0.07, 0.062, M.SCARF],
      ['neck', [-0.074, -0.03, -0.036], 'neck', [-0.09, -0.06, 0.05], 0.024, 0.014, M.SHIRT],
      ['neck', [0.074, -0.03, -0.036], 'neck', [0.09, -0.06, 0.05], 0.024, 0.014, M.SHIRT],
      // Chest and belly, two cones side by side for an oval section, a little belly at the
      // front; the shoulders are wide and round. The jacket hangs open to the hips.
      ['chest', [-0.08, -0.12, 0.012], 'chest', [-0.076, 0.06, 0.0], 0.118, 0.11, M.SHIRT],
      ['chest', [0.08, -0.12, 0.012], 'chest', [0.076, 0.06, 0.0], 0.118, 0.11, M.SHIRT],
      ['chest', [-0.05, 0.16, -0.02], 'shoulderL', [0.012, 0.004, 0], 0.064, 0.066, M.SHIRT],
      ['chest', [0.05, 0.16, -0.02], 'shoulderR', [-0.012, 0.004, 0], 0.064, 0.066, M.SHIRT],
      ['pelvis', [-0.064, 0.035, 0.014], 'chest', [-0.078, -0.13, 0.016], 0.11, 0.12, M.SHIRT],
      ['pelvis', [0.064, 0.035, 0.014], 'chest', [0.078, -0.13, 0.016], 0.11, 0.12, M.SHIRT],
      // Hips: the jeans, with the jacket's skirt painted over them down to its hem.
      ['pelvis', [-0.07, -0.07, 0.004], 'pelvis', [-0.064, 0.02, 0.008], 0.108, 0.106, M.TROUSERS],
      ['pelvis', [0.07, -0.07, 0.004], 'pelvis', [0.064, 0.02, 0.008], 0.108, 0.106, M.TROUSERS],
      // Arms in long sleeves with cuffs at the wrists, and the hands.
      ['shoulderL', [0, 0, 0], 'elbowL', [0, 0, 0], 0.063, 0.051, M.SLEEVE],
      ['shoulderR', [0, 0, 0], 'elbowR', [0, 0, 0], 0.063, 0.051, M.SLEEVE],
      ['elbowL', [0, 0, 0], 'wristL', [0, 0.01, 0], 0.05, 0.045, M.SLEEVE],
      ['elbowR', [0, 0, 0], 'wristR', [0, 0.01, 0], 0.05, 0.045, M.SLEEVE],
      ['wristL', [0, -0.02, 0], 'wristL', [0.006, -0.15, 0.02], 0.033, 0.027, M.SKIN],
      ['wristR', [0, -0.02, 0], 'wristR', [-0.006, -0.15, 0.02], 0.033, 0.027, M.SKIN],
      // Legs in dark straight jeans.
      ['hipL', [0, 0, 0], 'kneeL', [0, 0, 0], 0.09, 0.066, M.TROUSERS],
      ['hipR', [0, 0, 0], 'kneeR', [0, 0, 0], 0.09, 0.066, M.TROUSERS],
      ['kneeL', [0, 0, 0], 'ankleL', [0, 0.03, 0], 0.064, 0.055, M.TROUSERS],
      ['kneeR', [0, 0, 0], 'ankleR', [0, 0.03, 0], 0.064, 0.055, M.TROUSERS],
      // Sneakers: heel to toe, a little turned out, flat on the floor.
      ['ankleL', [0.002, -0.036, -0.05], 'ankleL', [-0.026, -0.044, 0.175], 0.045, 0.036, M.SHOE],
      ['ankleR', [-0.002, -0.034, -0.05], 'ankleR', [0.022, -0.042, 0.175], 0.045, 0.036, M.SHOE],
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
