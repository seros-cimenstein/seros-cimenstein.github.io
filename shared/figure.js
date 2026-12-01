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
      [M.SKIN]: [0.42, 0.285, 0.22],
      [M.HEAD]: [0.47, 0.325, 0.255],
      [M.HAIR]: [0.042, 0.03, 0.022],
      [M.SHIRT]: [0.15, 0.125, 0.068],
      [M.SLEEVE]: [0.15, 0.125, 0.068],
      [M.TROUSERS]: [0.042, 0.044, 0.052],
      [M.SHOE]: [0.075, 0.07, 0.068],
      [M.TEE]: [0.024, 0.024, 0.026],
      [M.SCARF]: [0.046, 0.046, 0.052],
    },
    // A relaxed stand, the weight a little on the right leg, feet apart and turned out a touch,
    // the arms hanging clear of the broad trunk with the elbows soft.
    joints: {
      head: [0, 1.64, 0.004],
      neck: [0, 1.495, -0.006],
      chest: [0, 1.29, 0],
      pelvis: [0, 0.955, 0],
      shoulderL: [-0.212, 1.362, -0.014], shoulderR: [0.212, 1.36, -0.014],
      elbowL: [-0.254, 1.092, -0.024], elbowR: [0.252, 1.09, -0.02],
      wristL: [-0.246, 0.848, 0.038], wristR: [0.244, 0.846, 0.042],
      hipL: [-0.102, 0.915, 0], hipR: [0.104, 0.912, 0.004],
      kneeL: [-0.108, 0.495, 0.02], kneeR: [0.106, 0.492, 0.012],
      ankleL: [-0.116, 0.08, -0.02], ankleR: [0.112, 0.078, -0.014],
    },
    // [jointA, offA, jointB, offB, r1, r2, material]
    shapes: [
      // Head: skull, a full oval face tapering to a softly rounded chin, straight nose, tucked ears.
      ['head', [0, 0.004, -0.004], 'head', [0, 0.02, -0.01], 0.088, 0.086, M.HEAD],
      ['head', [0, -0.016, 0.028], 'head', [0, -0.084, 0.042], 0.074, 0.044, M.HEAD],
      ['head', [0, 0.008, 0.093], 'head', [0, -0.032, 0.109], 0.008, 0.0115, M.HEAD],
      ['head', [-0.08, -0.008, -0.014], 'head', [-0.08, -0.03, -0.018], 0.013, 0.011, M.HEAD],
      ['head', [0.08, -0.008, -0.014], 'head', [0.08, -0.03, -0.018], 0.013, 0.011, M.HEAD],
      // Full soft cheeks and jawline tapering smoothly into the rounded chin.
      ['head', [-0.048, -0.036, 0.008], 'head', [-0.026, -0.072, 0.036], 0.029, 0.025, M.HEAD],
      ['head', [0.048, -0.036, 0.008], 'head', [0.026, -0.072, 0.036], 0.029, 0.025, M.HEAD],
      // Thick wavy hair: tall tousled crown with asymmetric curls breaking the top outline, fuller
      // upper waves tapering neatly above the ears, wavy fringe above the brows, and a full back.
      ['head', [0, 0.078, 0.012], 'head', [-0.004, 0.072, -0.044], 0.066, 0.062, M.HAIR],
      ['head', [-0.034, 0.108, 0.022], 'head', [0.016, 0.122, -0.006], 0.04, 0.042, M.HAIR],
      ['head', [0.036, 0.104, 0.006], 'head', [-0.018, 0.108, -0.042], 0.036, 0.038, M.HAIR],
      ['head', [-0.012, 0.132, 0.008], 'head', [0.028, 0.126, -0.02], 0.028, 0.026, M.HAIR],
      ['head', [-0.044, 0.118, -0.004], 'head', [-0.058, 0.098, 0.028], 0.026, 0.024, M.HAIR],
      ['head', [-0.052, 0.084, 0.022], 'head', [-0.068, 0.062, -0.014], 0.034, 0.031, M.HAIR],
      ['head', [0.054, 0.086, 0.018], 'head', [0.07, 0.06, -0.018], 0.034, 0.031, M.HAIR],
      ['head', [-0.062, 0.044, 0.01], 'head', [-0.068, 0.014, -0.028], 0.032, 0.026, M.HAIR],
      ['head', [0.062, 0.044, 0.01], 'head', [0.068, 0.014, -0.028], 0.032, 0.026, M.HAIR],
      ['head', [-0.048, 0.066, 0.052], 'head', [-0.006, 0.044, 0.072], 0.031, 0.025, M.HAIR],
      ['head', [0.048, 0.068, 0.05], 'head', [0.022, 0.048, 0.07], 0.029, 0.024, M.HAIR],
      ['head', [-0.024, 0.034, -0.066], 'head', [-0.018, -0.05, -0.056], 0.052, 0.04, M.HAIR],
      ['head', [0.024, 0.034, -0.066], 'head', [0.018, -0.05, -0.056], 0.052, 0.04, M.HAIR],
      // Snug neck gaiter tucked up to the jaw, enclosed at the back and sides by the shirt collar.
      ['neck', [0, -0.018, 0.018], 'head', [0, -0.092, 0.014], 0.058, 0.053, M.SCARF],
      ['neck', [-0.052, -0.002, -0.038], 'neck', [0.052, -0.002, -0.038], 0.046, 0.046, M.SHIRT],
      ['neck', [-0.066, 0.006, -0.018], 'neck', [-0.088, -0.056, 0.064], 0.026, 0.014, M.SHIRT],
      ['neck', [0.066, 0.006, -0.018], 'neck', [0.088, -0.056, 0.064], 0.026, 0.014, M.SHIRT],
      // Broad deep chest, natural sloping trapezius, smooth back drape, and a little belly.
      ['chest', [-0.074, -0.1, 0.016], 'chest', [-0.072, 0.028, 0.008], 0.13, 0.114, M.SHIRT],
      ['chest', [0.074, -0.1, 0.016], 'chest', [0.072, 0.028, 0.008], 0.13, 0.114, M.SHIRT],
      ['chest', [0, -0.04, -0.034], 'neck', [0, -0.04, -0.034], 0.098, 0.08, M.SHIRT],
      ['pelvis', [0, -0.04, -0.016], 'chest', [0, -0.05, -0.022], 0.112, 0.116, M.SHIRT],
      ['neck', [-0.055, -0.022, -0.014], 'shoulderL', [0.008, 0, 0], 0.058, 0.064, M.SHIRT],
      ['neck', [0.055, -0.022, -0.014], 'shoulderR', [-0.008, 0, 0], 0.058, 0.064, M.SHIRT],
      ['pelvis', [-0.07, -0.045, 0.026], 'chest', [-0.076, -0.1, 0.028], 0.12, 0.13, M.SHIRT],
      ['pelvis', [0.07, -0.045, 0.026], 'chest', [0.076, -0.1, 0.028], 0.12, 0.13, M.SHIRT],
      // Hips: dark jeans with the overshirt hem painted down over them.
      ['pelvis', [-0.08, -0.085, 0.004], 'pelvis', [-0.074, 0.01, 0.008], 0.114, 0.114, M.TROUSERS],
      ['pelvis', [0.08, -0.085, 0.004], 'pelvis', [0.074, 0.01, 0.008], 0.114, 0.114, M.TROUSERS],
      // Thick arms in relaxed long sleeves, plus cupped hands with thumbs.
      ['shoulderL', [0, 0, 0], 'elbowL', [0, 0, 0], 0.067, 0.058, M.SLEEVE],
      ['shoulderR', [0, 0, 0], 'elbowR', [0, 0, 0], 0.067, 0.058, M.SLEEVE],
      ['elbowL', [0, 0, 0], 'wristL', [0, 0.012, 0], 0.057, 0.048, M.SLEEVE],
      ['elbowR', [0, 0, 0], 'wristR', [0, 0.012, 0], 0.057, 0.048, M.SLEEVE],
      ['wristL', [0, -0.012, 0.002], 'wristL', [0.014, -0.098, 0.02], 0.032, 0.025, M.SKIN],
      ['wristR', [0, -0.012, 0.002], 'wristR', [-0.014, -0.098, 0.02], 0.032, 0.025, M.SKIN],
      ['wristL', [0.016, -0.028, 0.02], 'wristL', [0.024, -0.068, 0.042], 0.016, 0.012, M.SKIN],
      ['wristR', [-0.016, -0.028, 0.02], 'wristR', [-0.024, -0.068, 0.042], 0.016, 0.012, M.SKIN],
      // Legs in relaxed straight dark jeans.
      ['hipL', [0, 0, 0], 'kneeL', [0, 0, 0], 0.104, 0.078, M.TROUSERS],
      ['hipR', [0, 0, 0], 'kneeR', [0, 0, 0], 0.104, 0.078, M.TROUSERS],
      ['kneeL', [0, 0, 0], 'ankleL', [0, 0.026, 0], 0.075, 0.064, M.TROUSERS],
      ['kneeR', [0, 0, 0], 'ankleR', [0, 0.026, 0], 0.075, 0.064, M.TROUSERS],
      // Sneakers: low-profile heel to toe, slightly turned out, resting flat on the floor.
      ['ankleL', [0.002, -0.038, -0.036], 'ankleL', [-0.022, -0.052, 0.156], 0.042, 0.027, M.SHOE],
      ['ankleR', [-0.002, -0.036, -0.036], 'ankleR', [0.02, -0.05, 0.156], 0.042, 0.027, M.SHOE],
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
