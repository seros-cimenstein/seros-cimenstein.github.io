/* People in Level 0: a body is a skeleton of joints with rounded shapes hung on it, which the
   renderer traces as one solid (level0/render/11-figures.js). Pure: no DOM.

   A person is a recipe: a palette, the joints of a relaxed stand in body space (x right, y up,
   z forward, metres, feet on y = 0), and the shapes. Each shape is a round cone between two
   points, each point a joint plus an offset, with a radius at each end and a material.
   Torso and hips are two cones side by side, so their section is an oval, not a tube.

   Figure.place(recipe, x, y, z, yaw, out, pose?) writes the shapes in world space: 9 numbers
   per shape (ax ay az bx by bz r1 r2 material), and fills out.frame with the body and head
   frames that the materials paint in (collar, glasses, hairline). Yaw is the heading in
   degrees, the camera's convention: 0 faces +z, 90 faces +x. Without a pose the body stands
   at rest; a pose (shared/stride.js) gives each joint a body-local position and rotation
   (pose.names, pose.pos 3 per joint, pose.rot 9 per joint, row-major), and each shape point
   is its joint's position plus the offset turned by that joint's rotation.
   out.xf holds 12 numbers per shape so the renderer can paint in rest space: the rest point
   a in body space, then the world rotation of joint a (row-major), so a world point p maps
   back to rest as a_rest + R^T (p - a_world). */
(function () {
  'use strict';

  // Material ids, shared with the renderer.
  const M = { SKIN: 0, HEAD: 1, HAIR: 2, SHIRT: 3, TROUSERS: 4, SHOE: 5, SLEEVE: 6, TEE: 7, SCARF: 8, FUR: 9, FUR_HEAD: 10 };

  // Şeref, 1.78 m: fair skin, narrower oval face, thick wavy dark hair, semi-rimless glasses,
  // dark charcoal neck gaiter, open olive-brown utility overshirt over a dark green graphic tee,
  // dark charcoal relaxed trousers, and black/orange Merrell Vapor Glove barefoot shoes.
  const SEREF = {
    name: 'Şeref',
    height: 1.78,
    glasses: true,
    palette: {
      [M.SKIN]: [0.55, 0.40, 0.33],
      [M.HEAD]: [0.56, 0.405, 0.335],
      [M.HAIR]: [0.062, 0.050, 0.046],
      [M.SHIRT]: [0.220, 0.184, 0.124],
      [M.TROUSERS]: [0.072, 0.075, 0.084],
      [M.SHOE]: [0.066, 0.068, 0.074],
      [M.SLEEVE]: [0.220, 0.184, 0.124],
      [M.TEE]: [0.102, 0.152, 0.124],
      [M.SCARF]: [0.115, 0.120, 0.136],
    },
    joints: {
      head: [0, 1.638, 0.016],
      neck: [0, 1.498, -0.004],
      chest: [0, 1.320, 0.004],
      waist: [0, 1.050, 0.000],
      pelvis: [0, 0.895, -0.004],
      shR: [0.188, 1.394, -0.010],
      shL: [-0.188, 1.398, -0.008],
      elR: [0.236, 1.106, -0.020],
      elL: [-0.238, 1.110, -0.016],
      wrR: [0.234, 0.854, 0.028],
      wrL: [-0.238, 0.858, 0.020],
      haR: [0.226, 0.768, 0.042],
      haL: [-0.230, 0.772, 0.034],
      hipR: [0.090, 0.835, -0.004],
      hipL: [-0.090, 0.835, -0.006],
      knR: [0.104, 0.475, 0.014],
      knL: [-0.106, 0.475, 0.006],
      anR: [0.114, 0.106, -0.002],
      anL: [-0.114, 0.106, -0.016],
      ftR: [0.124, 0.023, 0.086],
      ftL: [-0.122, 0.023, 0.070],
    },
    // [jointA, offA, jointB, offB, r1, r2, material] — 48 shapes total (limit 48).
    shapes: [
      // Head: longer, narrower oval skull, leaner cheekbones, structured jaw/chin and straight nose.
      ['head', [0, 0.018, -0.002], 'head', [0, 0.042, -0.020], 0.064, 0.066, M.HEAD],
      ['head', [0, -0.004, 0.012], 'head', [0, -0.077, 0.026], 0.056, 0.032, M.HEAD],
      ['head', [0.026, -0.004, 0.004], 'head', [0.023, -0.055, 0.009], 0.034, 0.026, M.HEAD],
      ['head', [-0.026, -0.004, 0.004], 'head', [-0.023, -0.055, 0.009], 0.034, 0.026, M.HEAD],
      ['head', [0, 0.016, 0.056], 'head', [0, -0.024, 0.082], 0.0085, 0.0095, M.HEAD],
      ['head', [0.064, 0.002, -0.012], 'head', [0.062, -0.026, -0.014], 0.012, 0.010, M.HEAD],
      ['head', [-0.064, 0.002, -0.012], 'head', [-0.062, -0.026, -0.014], 0.012, 0.010, M.HEAD],

      // Hair: tall tousled curly crown, proportional sides framing the narrower face, wavy bangs and nape.
      ['head', [-0.013, 0.074, 0.002], 'head', [0.013, 0.076, -0.034], 0.065, 0.063, M.HAIR],
      ['head', [-0.025, 0.094, 0.002], 'head', [0.025, 0.096, -0.018], 0.046, 0.046, M.HAIR],
      ['head', [-0.042, 0.056, 0.044], 'head', [0.042, 0.058, 0.042], 0.027, 0.027, M.HAIR],
      ['head', [0.053, 0.062, 0.008], 'head', [0.054, 0.020, -0.032], 0.037, 0.031, M.HAIR],
      ['head', [-0.053, 0.060, 0.010], 'head', [-0.054, 0.018, -0.032], 0.037, 0.031, M.HAIR],
      ['head', [-0.024, 0.038, -0.052], 'head', [0.024, 0.038, -0.052], 0.056, 0.056, M.HAIR],
      ['head', [-0.022, -0.018, -0.054], 'head', [0.022, -0.018, -0.054], 0.042, 0.042, M.HAIR],

      // Neck gaiter (dark folded snood) recessed cleanly under the chin, framed by the shirt collar.
      ['neck', [0, 0.028, -0.002], 'neck', [0, -0.032, -0.004], 0.052, 0.062, M.SCARF],
      ['neck', [-0.022, 0.026, 0.002], 'neck', [0.022, 0.026, 0.002], 0.042, 0.042, M.SCARF],
      ['neck', [0.058, 0.026, -0.012], 'neck', [0.076, -0.028, 0.050], 0.023, 0.020, M.SHIRT],
      ['neck', [-0.058, 0.026, -0.012], 'neck', [-0.076, -0.028, 0.050], 0.023, 0.020, M.SHIRT],
      ['neck', [-0.048, 0.006, -0.038], 'neck', [0.048, 0.006, -0.038], 0.029, 0.029, M.SHIRT],

      // Inner torso: recessed dark forest-green graphic tee ending cleanly at the waist.
      ['chest', [0, 0.118, 0.008], 'waist', [0, 0.120, 0.010], 0.088, 0.086, M.TEE],
      ['waist', [0, 0.120, 0.010], 'pelvis', [0, 0.092, 0.008], 0.086, 0.082, M.TEE],

      // Open olive-brown overshirt: sloped shoulders, straight proud front panels and level flat back.
      ['chest', [0.062, 0.145, -0.012], 'shR', [-0.010, 0.008, -0.002], 0.058, 0.061, M.SHIRT],
      ['chest', [-0.062, 0.145, -0.012], 'shL', [0.010, 0.008, -0.002], 0.058, 0.061, M.SHIRT],
      ['chest', [0.110, 0.082, 0.024], 'pelvis', [0.112, -0.005, 0.020], 0.082, 0.079, M.SHIRT],
      ['chest', [-0.110, 0.082, 0.024], 'pelvis', [-0.112, -0.005, 0.020], 0.082, 0.079, M.SHIRT],
      ['chest', [0.094, 0.088, -0.026], 'pelvis', [0.098, -0.005, -0.024], 0.082, 0.080, M.SHIRT],
      ['chest', [-0.094, 0.088, -0.026], 'pelvis', [-0.098, -0.005, -0.024], 0.082, 0.080, M.SHIRT],
      ['chest', [0, 0.095, -0.026], 'pelvis', [0, 0.006, -0.024], 0.082, 0.080, M.SHIRT],

      // Arms: relaxed overshirt sleeves separated cleanly from the waist, plus palms and fingers.
      ['shR', [0, -0.008, 0], 'elR', [0, 0, 0], 0.055, 0.048, M.SLEEVE],
      ['shL', [0, -0.008, 0], 'elL', [0, 0, 0], 0.055, 0.048, M.SLEEVE],
      ['elR', [0, 0, 0], 'wrR', [0, 0.008, 0], 0.047, 0.036, M.SLEEVE],
      ['elL', [0, 0, 0], 'wrL', [0, 0.008, 0], 0.047, 0.036, M.SLEEVE],
      ['wrR', [0, -0.010, 0.004], 'haR', [0, 0.006, 0], 0.030, 0.025, M.SKIN],
      ['wrL', [0, -0.010, 0.004], 'haL', [0, 0.006, 0], 0.030, 0.025, M.SKIN],
      ['haR', [-0.004, 0, 0.002], 'haR', [-0.012, -0.036, -0.008], 0.022, 0.016, M.SKIN],
      ['haL', [0.004, 0, 0.002], 'haL', [0.012, -0.036, -0.008], 0.022, 0.016, M.SKIN],

      // Pelvis and legs: dark charcoal relaxed-fit trousers draping cleanly over the low barefoot heel.
      ['pelvis', [0.068, 0.002, 0.000], 'hipR', [0, -0.015, 0], 0.088, 0.086, M.TROUSERS],
      ['pelvis', [-0.068, 0.002, 0.000], 'hipL', [0, -0.015, 0], 0.088, 0.086, M.TROUSERS],
      ['hipR', [0, -0.015, 0], 'knR', [0, 0, 0], 0.085, 0.068, M.TROUSERS],
      ['hipL', [0, -0.015, 0], 'knL', [0, 0, 0], 0.085, 0.068, M.TROUSERS],
      ['knR', [0, 0, 0], 'anR', [0, 0.000, 0], 0.066, 0.050, M.TROUSERS],
      ['knL', [0, 0, 0], 'anL', [0, 0.000, 0], 0.066, 0.050, M.TROUSERS],

      // Merrell Vapor Glove barefoot shoes: ultra-flat zero-drop profile with wide rounded toe box.
      ['anR', [0, -0.072, -0.028], 'ftR', [0.002, 0.003, -0.006], 0.032, 0.024, M.SHOE],
      ['anL', [0, -0.072, -0.028], 'ftL', [-0.002, 0.003, -0.006], 0.032, 0.024, M.SHOE],
      ['ftR', [-0.009, -0.002, -0.004], 'ftR', [-0.007, -0.005, 0.082], 0.020, 0.018, M.SHOE],
      ['ftL', [0.009, -0.002, -0.004], 'ftL', [0.007, -0.005, 0.082], 0.020, 0.018, M.SHOE],
      ['ftR', [0.015, -0.003, -0.002], 'ftR', [0.022, -0.006, 0.074], 0.019, 0.017, M.SHOE],
      ['ftL', [-0.015, -0.003, -0.002], 'ftL', [-0.022, -0.006, 0.074], 0.019, 0.017, M.SHOE],
    ],
  };

  // The Sleeper, ~1.74 m: our own Level 0 resident. A stocky plush figure in worn cream fur,
  // faceless, head bowed as if he dozed off standing and never woke. Soft S-curve back (rounded
  // upper back, lumbar in, round seat), heavy thighs, high calves and arms hanging a little
  // forward into cupped mitts. The renderer adds the wear: carpet damp soaked
  // up from the feet.
  const SLEEPER = {
    name: 'the Sleeper',
    kind: 'sleeper',
    height: 1.74,
    glasses: false,
    palette: {
      [M.FUR]: [0.86, 0.84, 0.78],
      [M.FUR_HEAD]: [0.86, 0.84, 0.78],
    },
    joints: {
      head: [0, 1.585, 0.050],
      neck: [0, 1.455, 0.020],
      chest: [0, 1.270, 0.000],
      waist: [0, 1.020, 0.006],
      pelvis: [0, 0.840, -0.010],
      shR: [0.185, 1.395, -0.006],
      shL: [-0.185, 1.395, -0.006],
      elR: [0.262, 1.120, 0.030],
      elL: [-0.262, 1.120, 0.030],
      wrR: [0.272, 0.895, 0.075],
      wrL: [-0.272, 0.895, 0.075],
      haR: [0.274, 0.830, 0.090],
      haL: [-0.274, 0.830, 0.090],
      hipR: [0.095, 0.790, -0.006],
      hipL: [-0.095, 0.790, -0.006],
      knR: [0.102, 0.445, 0.020],
      knL: [-0.102, 0.445, 0.020],
      anR: [0.106, 0.110, -0.004],
      anL: [-0.106, 0.110, -0.004],
      ftR: [0.110, 0.050, 0.050],
      ftL: [-0.110, 0.050, 0.050],
    },
    // Radii are the plush core; the renderer's fur shell (about 2 cm) sits on top of it.
    shapes: [
      // Narrow jaw tucked under the dome. Keep the chin off the chest
      // even when he bows: the neck is a separate column behind it.
      ['head', [0, 0.027, -0.012], 'head', [0, 0.071, -0.014], 0.087, 0.077, M.FUR_HEAD],
      ['head', [0, 0.027, 0.016], 'head', [0, -0.032, 0.034], 0.082, 0.054, M.FUR_HEAD],
      ['head', [0, 0.029, -0.039], 'head', [0, -0.017, -0.035], 0.070, 0.055, M.FUR_HEAD],
      ['head', [0, -0.027, -0.014], 'neck', [0, -0.049, -0.016], 0.046, 0.056, M.FUR],

      // Trapezius rides with the back, not the lolling head. Its outer
      // edge meets the deltoid just inside the moving shoulder joint.
      ['chest', [0.030, 0.155, -0.020], 'shR', [-0.020, -0.032, -0.012], 0.055, 0.059, M.FUR],
      ['chest', [-0.030, 0.155, -0.020], 'shL', [0.020, -0.032, -0.012], 0.055, 0.059, M.FUR],
      ['chest', [0, 0.083, -0.042], 'chest', [0, -0.058, -0.017], 0.103, 0.098, M.FUR],
      ['chest', [0, 0.060, 0.012], 'waist', [0, 0, 0.016], 0.116, 0.092, M.FUR],
      ['chest', [0.073, 0.048, -0.008], 'waist', [0.043, 0, 0], 0.108, 0.086, M.FUR],
      ['chest', [-0.073, 0.048, -0.008], 'waist', [-0.043, 0, 0], 0.108, 0.086, M.FUR],
      ['chest', [0.063, 0.071, 0.023], 'shR', [-0.036, -0.050, 0.010], 0.091, 0.069, M.FUR],
      ['chest', [-0.063, 0.071, 0.023], 'shL', [0.036, -0.050, 0.010], 0.091, 0.069, M.FUR],

      // Flank broadens over the hip. Pair the two buttocks across the
      // sacrum, each running into its own thigh rather than a low shelf.
      ['waist', [0, 0, 0.004], 'pelvis', [0, 0, 0], 0.096, 0.105, M.FUR],
      ['waist', [0.043, 0, 0], 'pelvis', [0.072, 0.006, -0.010], 0.086, 0.095, M.FUR],
      ['waist', [-0.043, 0, 0], 'pelvis', [-0.072, 0.006, -0.010], 0.086, 0.095, M.FUR],
      ['pelvis', [0.054, 0.019, -0.035], 'hipR', [-0.009, -0.056, -0.021], 0.092, 0.071, M.FUR],
      ['pelvis', [-0.054, 0.019, -0.035], 'hipL', [0.009, -0.056, -0.021], 0.092, 0.071, M.FUR],
      ['pelvis', [0, -0.015, -0.010], 'pelvis', [0, -0.092, 0], 0.097, 0.052, M.FUR],

      // The shoulder cap rolls down the upper arm. Fuller near the
      // elbow, the forearm narrows into the heel of the hand.
      ['shR', [-0.003, -0.040, 0], 'shR', [0.026, -0.100, 0.004], 0.062, 0.060, M.FUR],
      ['shL', [0.003, -0.040, 0], 'shL', [-0.026, -0.100, 0.004], 0.062, 0.060, M.FUR],
      ['shR', [0.028, -0.080, 0.008], 'elR', [0, 0, 0], 0.058, 0.039, M.FUR],
      ['shL', [-0.028, -0.080, 0.008], 'elL', [0, 0, 0], 0.058, 0.039, M.FUR],
      ['elR', [0.004, -0.026, 0.004], 'wrR', [0, 0, 0], 0.052, 0.032, M.FUR],
      ['elL', [-0.004, -0.026, 0.004], 'wrL', [0, 0, 0], 0.052, 0.032, M.FUR],
      // Cupped palms, with the thumb folded forward under the fur.
      ['wrR', [0, 0.002, 0], 'haR', [-0.003, -0.031, 0.003], 0.036, 0.046, M.FUR],
      ['wrL', [0, 0.002, 0], 'haL', [0.003, -0.031, 0.003], 0.036, 0.046, M.FUR],
      ['haR', [-0.006, 0.031, 0.021], 'haR', [-0.020, -0.008, 0.027], 0.033, 0.030, M.FUR],
      ['haL', [0.006, 0.031, 0.021], 'haL', [0.020, -0.008, 0.027], 0.033, 0.030, M.FUR],

      // Quad bulge sits high and forward of the thigh, calf behind the
      // shin. Leave the knee and Achilles exposed between the masses.
      ['hipR', [0, -0.006, 0], 'knR', [0, 0, 0], 0.079, 0.049, M.FUR],
      ['hipL', [0, -0.006, 0], 'knL', [0, 0, 0], 0.079, 0.049, M.FUR],
      ['hipR', [0.007, -0.022, 0.013], 'hipR', [0.006, -0.206, 0.034], 0.076, 0.059, M.FUR],
      ['hipL', [-0.007, -0.022, 0.013], 'hipL', [-0.006, -0.206, 0.034], 0.076, 0.059, M.FUR],
      ['knR', [0, 0, 0], 'anR', [0, 0, 0], 0.049, 0.036, M.FUR],
      ['knL', [0, 0, 0], 'anL', [0, 0, 0], 0.049, 0.036, M.FUR],
      ['knR', [0.004, -0.077, -0.016], 'knR', [0, -0.201, -0.024], 0.055, 0.046, M.FUR],
      ['knL', [-0.004, -0.077, -0.016], 'knL', [0, -0.201, -0.024], 0.055, 0.046, M.FUR],

      // Rounded heel below the ankle; a long instep rolling over the toes.
      ['anR', [0, -0.032, -0.015], 'ftR', [0, 0, -0.010], 0.048, 0.048, M.FUR],
      ['anL', [0, -0.032, -0.015], 'ftL', [0, 0, -0.010], 0.048, 0.048, M.FUR],
      ['ftR', [0, 0, -0.010], 'ftR', [0.002, -0.009, 0.052], 0.048, 0.031, M.FUR],
      ['ftL', [0, 0, -0.010], 'ftL', [-0.002, -0.009, 0.052], 0.048, 0.031, M.FUR],
    ],
  };

  const STRIDE = 9, XF = 12;
  const IDENT = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

  // Per recipe: the pose index of each shape's two joints, built once from the pose's names.
  const jointCache = new WeakMap();
  function shapeJoints(recipe, names) {
    let c = jointCache.get(recipe);
    if (c && c.names === names) return c.idx;
    const list = recipe.shapes, idx = new Int16Array(list.length * 2);
    for (let i = 0; i < list.length; i++) {
      idx[i * 2] = names.indexOf(list[i][0]);
      idx[i * 2 + 1] = names.indexOf(list[i][2]);
      if (idx[i * 2] < 0 || idx[i * 2 + 1] < 0) throw new Error('Figure.place: pose has no joint for ' + list[i][0] + '/' + list[i][2]);
    }
    jointCache.set(recipe, { names, idx });
    return idx;
  }

  // One shape point: body-local position (posed if R/pos given) to world, into P[k..k+2].
  function point(P, k, jx, jy, jz, R, r, o, x, y, z, rx, rz, fx, fz) {
    const lx = jx + R[r] * o[0] + R[r + 1] * o[1] + R[r + 2] * o[2];
    const ly = jy + R[r + 3] * o[0] + R[r + 4] * o[1] + R[r + 5] * o[2];
    const lz = jz + R[r + 6] * o[0] + R[r + 7] * o[1] + R[r + 8] * o[2];
    P[k] = x + lx * rx + lz * fx; P[k + 1] = y + ly; P[k + 2] = z + lx * rz + lz * fz;
  }

  function place(recipe, x, y, z, yaw, out, pose) {
    const a = yaw * Math.PI / 180, fx = Math.sin(a), fz = Math.cos(a), rx = fz, rz = -fx;
    const J = recipe.joints, list = recipe.shapes;
    const n = list.length;
    if (!out.prims || out.prims.length < n * STRIDE) out.prims = new Float64Array(n * STRIDE);
    if (!out.xf || out.xf.length < n * XF) out.xf = new Float64Array(n * XF);
    if (!out.frame) out.frame = new Float64Array(12);
    const P = out.prims, X = out.xf;
    const idx = pose ? shapeJoints(recipe, pose.names) : null;
    const pp = pose ? pose.pos : null, pr = pose ? pose.rot : IDENT;
    for (let i = 0; i < n; i++) {
      const s = list[i], k = i * STRIDE, q = i * XF;
      const ja = J[s[0]], jb = J[s[2]];
      if (pose) {
        const ia = idx[i * 2], ib = idx[i * 2 + 1];
        point(P, k, pp[ia * 3], pp[ia * 3 + 1], pp[ia * 3 + 2], pr, ia * 9, s[1], x, y, z, rx, rz, fx, fz);
        point(P, k + 3, pp[ib * 3], pp[ib * 3 + 1], pp[ib * 3 + 2], pr, ib * 9, s[3], x, y, z, rx, rz, fx, fz);
        // World rotation of joint a: Yaw · R_a, Yaw = [[rx 0 fx] [0 1 0] [rz 0 fz]].
        const r = ia * 9;
        for (let c = 0; c < 3; c++) {
          X[q + 3 + c] = rx * pr[r + c] + fx * pr[r + 6 + c];
          X[q + 6 + c] = pr[r + 3 + c];
          X[q + 9 + c] = rz * pr[r + c] + fz * pr[r + 6 + c];
        }
      } else {
        point(P, k, ja[0], ja[1], ja[2], IDENT, 0, s[1], x, y, z, rx, rz, fx, fz);
        point(P, k + 3, jb[0], jb[1], jb[2], IDENT, 0, s[3], x, y, z, rx, rz, fx, fz);
        X[q + 3] = rx; X[q + 4] = 0; X[q + 5] = fx;
        X[q + 6] = 0; X[q + 7] = 1; X[q + 8] = 0;
        X[q + 9] = rz; X[q + 10] = 0; X[q + 11] = fz;
      }
      X[q] = ja[0] + s[1][0]; X[q + 1] = ja[1] + s[1][1]; X[q + 2] = ja[2] + s[1][2];
      P[k + 6] = s[4]; P[k + 7] = s[5]; P[k + 8] = s[6];
    }
    // Frame: body root, body forward, head centre, head forward.
    const F = out.frame;
    F[0] = x; F[1] = y; F[2] = z; F[3] = fx; F[4] = 0; F[5] = fz;
    if (pose) {
      const h = pose.names.indexOf('head'), hx = pp[h * 3], hy = pp[h * 3 + 1], hz = pp[h * 3 + 2], r = h * 9;
      F[6] = x + hx * rx + hz * fx; F[7] = y + hy; F[8] = z + hx * rz + hz * fz;
      // The head's local forward is column z of its rotation.
      const lx = pr[r + 2], ly = pr[r + 5], lz = pr[r + 8];
      F[9] = lx * rx + lz * fx; F[10] = ly; F[11] = lx * rz + lz * fz;
    } else {
      const h = J.head;
      F[6] = x + h[0] * rx + h[2] * fx; F[7] = y + h[1]; F[8] = z + h[0] * rz + h[2] * fz;
      F[9] = fx; F[10] = 0; F[11] = fz;
    }
    out.n = n;
    out.palette = recipe.palette;
    out.glasses = !!recipe.glasses;
    out.kind = recipe.kind || 'seref';
    return out;
  }

  // A distant, faceless crossing. No facial materials, hair, glasses or fur.
  const TRACE = {
    kind:'trace', height:1.69, palette:{0:[.18,.17,.14],3:[.24,.23,.2],4:[.12,.12,.1]},
    joints:{head:[0,1.58,0],neck:[0,1.43,0],chest:[0,1.28,0],hip:[0,.87,0]},
    shapes:[['neck',[0,.084,0],'head',[0,.005,0],.089,.105,3],
      ['chest',[0,.055,0],'hip',[0,.05,0],.183,.145,3]]
  };
  for (const side of [-1,1]) {
    for (const [name,x,y] of [['sh',.17,1.36],['el',.22,1.08],['hand',.24,.82],
      ['leg',.09,.89],['knee',.1,.48],['foot',.1,.061]]) TRACE.joints[name+side]=[x*side,y,0];
    const link=(a,b,r,t,m)=>TRACE.shapes.push([a+side,[0,0,0],b+side,[0,0,0],r,t,m]);
    link('sh','el',.072,.058,3); link('el','hand',.058,.044,3);
    link('leg','knee',.093,.07,4); link('knee','foot',.07,.052,4);
    TRACE.shapes.push(['foot'+side,[0,0,-.025],'foot'+side,[0,0,.13],.06,.048,4]);
  }
  function tracePose(phase) {
    const names=Object.keys(TRACE.joints), pos=new Float64Array(names.length*3), rot=new Float64Array(names.length*9);
    names.forEach((name,i)=>{
      pos.set(TRACE.joints[name],3*i);rot.set(IDENT,i*9);
      const side=name.endsWith('-1')?-1:1, swing=Math.cos(phase)*side;
      if (name.startsWith('foot')) {
        pos[3*i+2]=.29*swing;
        pos[3*i+1]+=.12*Math.max(0,-side*Math.sin(phase));
      } else if (name.startsWith('knee')) pos[3*i+2]=.09+.15*swing;
      else if (name.startsWith('hand')) pos[3*i+2]=.04-.22*swing;
      else if (name.startsWith('el')) pos[3*i+2]=-.035-.11*swing;
      else pos[3*i+1]+=.023*Math.abs(Math.sin(phase));
    });
    return {names,pos,rot};
  }
  const Figure = { M, SEREF, SLEEPER, TRACE, tracePose, STRIDE, XF, place };
  if (typeof window !== 'undefined') window.Figure = Figure;
  if (typeof module !== 'undefined') module.exports = Figure;
})();
