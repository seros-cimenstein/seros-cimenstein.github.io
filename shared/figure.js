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
  const M = { SKIN: 0, HEAD: 1, HAIR: 2, SHIRT: 3, TROUSERS: 4, SHOE: 5, SLEEVE: 6, TEE: 7, SCARF: 8, FUR: 9, FUR_HEAD: 10, APPLE: 11 };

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

  // Pushistov ("Newton"), ~1.80 m: faceless humanoid covered all over in short, dense white fur,
  // lean athletic build, plump rounded fur mitts (no fingers), furry feet, and an apple lodged
  // in the top of his head with dark blood soaking the crown and dripping onto neck and chest.
  const PUSHISTOV = {
    name: 'Pushistov',
    kind: 'pushistov',
    height: 1.80,
    glasses: false,
    palette: {
      [M.FUR]: [0.78, 0.80, 0.83],
      [M.FUR_HEAD]: [0.79, 0.81, 0.84],
      [M.APPLE]: [0.84, 0.24, 0.17],
    },
    joints: {
      head: [0, 1.652, 0.014],
      neck: [0, 1.512, -0.006],
      chest: [0, 1.335, 0.012],
      waist: [0, 1.070, 0.004],
      pelvis: [0, 0.905, -0.004],
      shR: [0.174, 1.394, -0.010],
      shL: [-0.174, 1.394, -0.008],
      elR: [0.232, 1.120, -0.020],
      elL: [-0.234, 1.120, -0.016],
      wrR: [0.248, 0.878, 0.022],
      wrL: [-0.250, 0.878, 0.016],
      haR: [0.250, 0.788, 0.040],
      haL: [-0.252, 0.788, 0.034],
      hipR: [0.088, 0.840, -0.004],
      hipL: [-0.088, 0.840, -0.006],
      knR: [0.100, 0.480, 0.014],
      knL: [-0.102, 0.480, 0.006],
      anR: [0.108, 0.110, -0.002],
      anL: [-0.108, 0.110, -0.014],
      ftR: [0.116, 0.032, 0.062],
      ftL: [-0.114, 0.032, 0.050],
    },
    // Radii define the inner undercoat core; internal joint endpoints match smoothly and are
    // slightly recessed so K_PUSH smooth union blends limbs without doughnut cuffs.
    shapes: [
      // Faceless humanoid head: single smooth oval cranium/face/jaw without central cleft.
      ['head', [0, 0.022, -0.006], 'head', [0, 0.050, -0.012], 0.068, 0.063, M.FUR_HEAD],
      ['head', [0, 0.010, 0.012], 'head', [0, -0.036, 0.016], 0.064, 0.052, M.FUR_HEAD],
      ['head', [0, -0.024, 0.010], 'head', [0, -0.068, 0.020], 0.049, 0.032, M.FUR_HEAD],
      ['head', [0, 0.012, -0.024], 'head', [0, -0.038, -0.026], 0.062, 0.048, M.FUR_HEAD],

      // Neck & smooth sloped trapezius into rounded shoulders.
      ['head', [0, -0.056, -0.002], 'neck', [0, -0.022, -0.004], 0.040, 0.048, M.FUR],
      ['neck', [0.020, -0.002, -0.010], 'shR', [-0.016, 0.012, -0.004], 0.044, 0.044, M.FUR],
      ['neck', [-0.020, -0.002, -0.010], 'shL', [0.016, 0.012, -0.004], 0.044, 0.044, M.FUR],

      // Lean anatomical torso with natural S-curve front-to-back depth and smooth waist/pelvis.
      ['chest', [0.050, 0.036, 0.026], 'shR', [-0.010, 0.002, 0.004], 0.064, 0.042, M.FUR],
      ['chest', [-0.050, 0.036, 0.026], 'shL', [0.010, 0.002, 0.004], 0.064, 0.042, M.FUR],
      ['chest', [0.058, 0.022, 0.010], 'waist', [0.058, 0.004, 0.008], 0.068, 0.060, M.FUR],
      ['chest', [-0.058, 0.022, 0.010], 'waist', [-0.058, 0.004, 0.008], 0.068, 0.060, M.FUR],
      ['chest', [0.050, 0.028, -0.034], 'waist', [0.048, 0.014, -0.018], 0.058, 0.052, M.FUR],
      ['chest', [-0.050, 0.028, -0.034], 'waist', [-0.048, 0.014, -0.018], 0.058, 0.052, M.FUR],
      ['chest', [0, 0.026, 0.020], 'waist', [0, 0.0, 0.018], 0.070, 0.066, M.FUR],
      ['waist', [0, 0.0, 0.008], 'pelvis', [0, -0.012, 0.006], 0.072, 0.072, M.FUR],
      ['waist', [0.056, 0.0, -0.004], 'hipR', [0, -0.004, -0.006], 0.062, 0.062, M.FUR],
      ['waist', [-0.056, 0.0, -0.004], 'hipL', [0, -0.004, -0.006], 0.062, 0.062, M.FUR],
      ['pelvis', [0.046, -0.004, -0.022], 'hipR', [0, -0.012, -0.018], 0.066, 0.064, M.FUR],
      ['pelvis', [-0.046, -0.004, -0.022], 'hipL', [0, -0.012, -0.018], 0.066, 0.064, M.FUR],
      ['pelvis', [0, -0.022, -0.010], 'pelvis', [0, -0.052, 0.004], 0.060, 0.046, M.FUR],

      // Arms: continuous deltoid -> upper arm -> forearm -> plump rounded fur mitts.
      ['shR', [0, 0.002, 0], 'elR', [0, -0.022, 0.002], 0.046, 0.025, M.FUR],
      ['shL', [0, 0.002, 0], 'elL', [0, -0.022, 0.002], 0.046, 0.025, M.FUR],
      ['elR', [0, 0.022, -0.002], 'wrR', [0, 0.004, 0], 0.025, 0.023, M.FUR],
      ['elL', [0, 0.022, -0.002], 'wrL', [0, 0.004, 0], 0.025, 0.023, M.FUR],
      ['wrR', [0.003, -0.010, -0.002], 'haR', [0.002, -0.014, -0.004], 0.022, 0.033, M.FUR],
      ['wrL', [-0.003, -0.010, -0.002], 'haL', [-0.002, -0.014, -0.004], 0.022, 0.033, M.FUR],
      ['wrR', [-0.003, -0.010, 0.008], 'haR', [-0.004, -0.012, 0.010], 0.021, 0.031, M.FUR],
      ['wrL', [0.003, -0.010, 0.008], 'haL', [0.004, -0.012, 0.010], 0.021, 0.031, M.FUR],
      ['haR', [0, -0.012, 0.003], 'haR', [0, -0.024, 0.005], 0.032, 0.026, M.FUR],
      ['haL', [0, -0.012, 0.003], 'haL', [0, -0.024, 0.005], 0.032, 0.026, M.FUR],

      // Legs: single continuous shin cone + subtle posterior gastrocnemius calf belly (zero shin rings).
      ['hipR', [0, -0.010, 0], 'knR', [0, 0, 0], 0.064, 0.036, M.FUR],
      ['hipL', [0, -0.010, 0], 'knL', [0, 0, 0], 0.064, 0.036, M.FUR],
      ['knR', [0, 0, 0], 'anR', [0, -0.008, -0.004], 0.036, 0.024, M.FUR],
      ['knL', [0, 0, 0], 'anL', [0, -0.008, -0.004], 0.036, 0.024, M.FUR],
      ['knR', [0, -0.045, -0.008], 'knR', [0, -0.145, -0.014], 0.030, 0.033, M.FUR],
      ['knL', [0, -0.045, -0.008], 'knL', [0, -0.145, -0.014], 0.030, 0.033, M.FUR],
      ['anR', [0, -0.066, -0.018], 'ftR', [0, 0.004, -0.004], 0.024, 0.021, M.FUR],
      ['anL', [0, -0.066, -0.018], 'ftL', [0, 0.004, -0.004], 0.024, 0.021, M.FUR],
      ['ftR', [-0.007, 0.000, -0.002], 'ftR', [-0.005, -0.002, 0.050], 0.019, 0.018, M.FUR],
      ['ftL', [0.007, 0.000, -0.002], 'ftL', [0.005, -0.002, 0.050], 0.019, 0.018, M.FUR],
      ['ftR', [0.011, 0.000, -0.002], 'ftR', [0.014, -0.002, 0.044], 0.018, 0.017, M.FUR],
      ['ftL', [-0.011, 0.000, -0.002], 'ftL', [-0.014, -0.002, 0.044], 0.018, 0.017, M.FUR],

      // Apple lodged into the top crown of the head (a = centre, b = stem direction tip).
      ['head', [0.010, 0.123, -0.005], 'head', [0.017, 0.160, -0.008], 0.036, 0.036, M.APPLE],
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
    out.kind = recipe.kind || 'seref';
    return out;
  }

  const Figure = { M, SEREF, PUSHISTOV, STRIDE, place };
  if (typeof window !== 'undefined') window.Figure = Figure;
  if (typeof module !== 'undefined') module.exports = Figure;
})();
