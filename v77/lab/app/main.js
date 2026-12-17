// /?lab entry: renderer, scene, loop with dynamic resolution, and the wiring
// world -> player -> audio -> post. window.__lab is the test/screenshot hook.
import * as THREE from 'three';
import { buildWorld } from '../scene/world.js';
import { createPlayer } from '../body/player.js';
import { createPost } from '../feel/post.js';
import { createAudio } from '../feel/audio.js';

const DPR_CAP = 1.5;
const SCALE_MIN = 0.5, SCALE_MAX = 1.0, SCALE_STEP = 0.1;
const FRAME_BUDGET_MS = 17;
const TRAUMA = { lampDie: 0.12, knock: 0.18, silhouette: 0.22 };

const doc = document, root = doc.documentElement;
const canvas = doc.getElementById('view');
const gate = doc.getElementById('gate');
const gateTitle = doc.getElementById('gate-title');
const gateText = doc.getElementById('gate-text');
const counterEl = doc.getElementById('osd-counter');
const coarse = matchMedia('(pointer: coarse)').matches;

function fail(msg) {
  gate.hidden = false;
  gate.classList.add('failed');
  gateTitle.textContent = 'NO SIGNAL';
  gateText.textContent = msg;
}

function webgl2() {
  try { return !!(window.WebGL2RenderingContext && doc.createElement('canvas').getContext('webgl2')); } catch (e) { return false; }
}

async function main() {
  if (!webgl2()) { fail('this browser cannot play the tape (WebGL 2 unavailable)'); return; }
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, alpha: false });
  } catch (e) {
    fail('this browser cannot play the tape (WebGL failed to start)');
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
  renderer.outputColorSpace = THREE.SRGBColorSpace;   // the camcorder pass encodes sRGB itself
  renderer.toneMapping = THREE.NoToneMapping;         // exposure + knee live in post
  renderer.setClearColor(0x000000, 1);
  renderer.shadowMap.enabled = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.fog = new THREE.FogExp2(0x050604, 0.05);   // the far dark; world may replace it
  const camera = new THREE.PerspectiveCamera(58, 1, 0.05, 80);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  const seedParam = Number(new URLSearchParams(location.search).get('seed'));
  const seed = Number.isFinite(seedParam) && seedParam > 0 ? Math.floor(seedParam) : 19961123;
  const world = await buildWorld({ THREE, scene, seed });
  const player = createPlayer({ THREE, camera, dom: canvas, world, gait: window.Gait });
  const post = createPost({ THREE, renderer });
  const audio = createAudio();

  // ---- size + dynamic resolution ------------------------------------------------------
  let scale = coarse ? 0.75 : 1.0, scaleCap = SCALE_MAX, capTimer = 0, adjustTimer = 0, ema = FRAME_BUDGET_MS;
  const db = new THREE.Vector2();
  function baseFov(aspect) {
    // Landscape keeps 58 deg vertical; portrait holds ~74 deg horizontal instead.
    if (aspect >= 1.2) return 58;
    return Math.min(100, 2 * Math.atan(Math.tan(37 * Math.PI / 180) / aspect) * 180 / Math.PI);
  }
  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.userData.baseFov = baseFov(camera.aspect);
    camera.fov = camera.userData.baseFov;
    camera.updateProjectionMatrix();
    renderer.getDrawingBufferSize(db);
    post.setSize(db.x, db.y, scale);
  }
  function setScale(s) {
    s = Math.round(Math.max(SCALE_MIN, Math.min(scaleCap, s)) * 20) / 20;
    if (s === scale) return;
    scale = s;
    post.setSize(db.x, db.y, scale);
  }
  // Frame time EMA against ~17 ms. Down fast when over budget; up slowly, never back above
  // a scale that just failed (for 10 s), so a GPU-bound device doesn't oscillate.
  function adaptResolution(frameMs, dt) {
    ema += (Math.min(frameMs, 100) - ema) * 0.08;
    adjustTimer += dt;
    if (capTimer > 0 && (capTimer -= dt) <= 0) scaleCap = SCALE_MAX;
    if (ema > FRAME_BUDGET_MS + 1.5 && adjustTimer > 0.5 && scale > SCALE_MIN) {
      scaleCap = Math.max(SCALE_MIN, scale - 0.05); capTimer = 10;
      setScale(scale - SCALE_STEP); adjustTimer = 0;
    } else if (ema < FRAME_BUDGET_MS + 0.2 && adjustTimer > 1.5 && scale < scaleCap) {
      setScale(scale + SCALE_STEP); adjustTimer = 0;
    }
  }
  resize();
  window.addEventListener('resize', resize);

  // ---- start gesture / pause ------------------------------------------------------------
  let started = false, hidden = doc.hidden, rendered = false;
  async function start(e) {
    if (e && e.target && e.target.closest && e.target.closest('a')) return;   // the back link
    if (gate.classList.contains('failed')) return;
    if (!coarse) player.lock();          // must be called inside the gesture
    if (!started) {
      started = true;
      root.classList.add('lab-started');
      try { await audio.start(); } catch (err) { /* silent tape */ }
    }
    gate.hidden = true;
    canvas.focus({ preventScroll: true });
  }
  gate.addEventListener('click', start);
  gate.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start(e); } });
  canvas.addEventListener('click', () => { if (started && !coarse && !player.locked()) player.lock(); });
  doc.addEventListener('pointerlockchange', () => {
    if (!started || coarse) return;
    if (player.locked()) { gate.hidden = true; return; }
    player.clearKeys();
    gateTitle.textContent = 'PAUSE \u2016';
    gateText.textContent = 'click to continue the tape';
    gate.hidden = false;
  });

  // ---- loop -------------------------------------------------------------------------------
  let t = 0, tape = 0, lastSec = -1, raf = 0, last = 0;
  let pstate = player.update(0);

  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function osd() {
    const sec = Math.floor(tape);
    if (sec === lastSec) return;
    lastSec = sec;
    counterEl.textContent = pad(Math.floor(sec / 3600)) + ':' + pad(Math.floor(sec / 60) % 60) + ':' + pad(sec % 60);
  }

  function step(dt) {
    t += dt;
    if (started) tape += dt;
    pstate = player.update(dt);
    const events = world.update(dt, t, pstate, camera) || [];
    for (let i = 0; i < events.length; i++) {
      const e = events[i];
      if (e.type === 'shift') { player.shift(e.dx, e.dz); continue; }
      if (started) audio.event(e);
      if (TRAUMA[e.type]) player.addTrauma(TRAUMA[e.type]);
    }
    if (started) {
      audio.update(dt, pstate, world.soundField(pstate.x, pstate.z));
      if (pstate.stepped) audio.step(Math.max(0.35, Math.min(1, pstate.speed / 2.6)));
      if (pstate.jumped) audio.step(0.45);
      if (pstate.landed > 0.5) audio.step(Math.min(1, 0.4 + pstate.landed / 6));
    }
    post.render(scene, camera, dt, { focusBlur: pstate.focusBlur, trauma: pstate.trauma });
    osd();
    if (!rendered) { rendered = true; root.classList.add('lab-ready'); }
  }

  function tick(now) {
    raf = requestAnimationFrame(tick);
    const frameMs = last ? now - last : FRAME_BUDGET_MS;
    last = now;
    const dt = Math.min(frameMs / 1000, 0.05);
    step(dt);
    adaptResolution(frameMs, dt);
  }
  function run() { if (!raf && !hidden) { last = 0; raf = requestAnimationFrame(tick); } }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }

  doc.addEventListener('visibilitychange', () => {
    hidden = doc.hidden;
    if (hidden) { stop(); player.clearKeys(); } else run();
  });

  const DEG = Math.PI / 180;
  const api = window.__lab = {
    teleport(x, z, yawDeg, y) { player.teleport(x, z, Number.isFinite(yawDeg) ? yawDeg * DEG : undefined, y); post.resetExposure(); return api.state(); },
    look(yawDeg, pitchDeg) { player.look(Number.isFinite(yawDeg) ? yawDeg * DEG : undefined, Number.isFinite(pitchDeg) ? pitchDeg * DEG : undefined); return api.state(); },
    state() {
      return Object.assign({}, pstate, {
        yawDeg: pstate.yaw / DEG, pitchDeg: pstate.pitch / DEG, feetY: pstate.floor + pstate.air, t, tape, scale,
        frameMs: ema, exposure: post.exposure(), darkGain: post.darkGain(), started,
      });
    },
    frame(dt = 1 / 60) { step(dt); return api.state(); },
    world, renderer, scene, camera, player, post, audio,
  };

  run();
}

main().catch((err) => {
  console.error(err);
  fail('the tape is damaged (' + (err && err.message ? err.message : err) + ')');
});
