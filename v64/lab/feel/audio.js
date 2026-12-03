// lab/audio.js: procedural Web Audio for /?lab (no files, no imports).
// A ballast hum voice per light circuit, a room-tone bed, generated-IR reverb per space,
// silence ducking, lamp die/on, distant knocking, the silhouette "absence", the phantom
// fountain in hall C, the EXIT-sign buzz and damp-carpet footsteps.
//
// Coordinates follow lab-vision.md: +x east, +z south. player.yaw is in radians with the
// three.js 'YXZ' camera convention (yaw 0 looks toward -z, positive yaw turns left), so
// forward = (-sin yaw, -cos yaw) and right = (cos yaw, -sin yaw).
//
// Graph:
//   hum voices x4 -> humBus -> duck -+-> dry ------------------+-> compressor -> master -> out
//   roomTone -> roomLevel -> roomDip +-> humSend -> sendBus    |
//   sendBus -> {small, tight, long} xfade -> convolvers -> wet-+
//   longDirect (knocks) -> long convolver
//   fountain, exitBuzz, steps, positional events -> dry (+ sendBus)

const LEVEL = 0.8;          // master gain when unmuted
const HUM_VOICE = 0.035;    // one circuit's ballast at full audible level
const ROOM_BASE = 0.08;     // room-tone bed gain
const ROOM_TONE = { A: 0.9, D: 0.9, B: 1, C: 0.55, pass: 0.8 }; // quieter in the big hall
const FOUNTAIN = 0.05;
const EXIT = { C: 0.012, pass: 0.02, D: 0.004 };
const STEP = 0.28;
const DUCK_FLOOR = 0.012;   // "near zero" during the silence event (about -38 dB)
const STEP_VARIANTS = 6;
const ZERO4 = [0, 0, 0, 0];

// Per-ballast buzz grade: harmonic weights for 100/200/300/400 Hz, waveshaper drive/bias,
// tone lowpass, noise amplitude modulation (grit), detune drift depth (cents) and rate (Hz).
const GRADES = [
  { partials: [1, 0.32, 0.12, 0.05], drive: 1.2, bias: 0, lp: 1800, grit: 0, drift: 3, rate: 0.031, level: 1 },
  { partials: [1, 0.5, 0.22, 0.14], drive: 2.2, bias: 0.05, lp: 3200, grit: 0, drift: 4, rate: 0.047, level: 0.9 },
  { partials: [0.8, 0.6, 0.45, 0.4], drive: 7, bias: 0.18, lp: 5200, grit: 0.35, drift: 6, rate: 0.023, level: 0.7 },
  { partials: [0.9, 0.2, 0.3, 0.08], drive: 1.6, bias: 0.02, lp: 2400, grit: 0.06, drift: 2.5, rate: 0.061, level: 1 },
];

const clamp01 = (v) => (v > 0 ? (v < 1 ? v : 1) : 0);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = Math.random;

export function createAudio() {
  let ctx = null;
  let muted = false;
  let lap = 0;
  const pose = { x: 0, z: 0, yaw: 0 };
  const targets = new Map();

  // Nodes, filled in start().
  let comp, master, dry, sendBus, wet, longDirect, humBus, duck, humSend, roomLevel, roomDip;
  let fountainGain, exitGain, stepFilter, noiseBuf;
  let stepBufs = null, knockBuf = null, lastStep = -1;
  const voices = [];
  const verbs = {};

  // Silence state.
  let silenced = false, silencedAt = 0, silencedRoom = null, minSum = Infinity, relit = false;
  let room = 'A';

  const now = () => ctx.currentTime;

  function gain(v, ...to) {
    const g = ctx.createGain();
    g.gain.value = v;
    for (const n of to) g.connect(n);
    return g;
  }

  function biquad(type, freq, q = 0.707) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  function loopNoise(offset) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.loop = true;
    s.start(now(), offset % noiseBuf.duration);
    return s;
  }

  // Smoothed continuous parameter; skips rescheduling when the target barely moves.
  function glide(param, value, tau) {
    const prev = targets.get(param);
    if (prev !== undefined && Math.abs(prev - value) < 0.0015) return;
    targets.set(param, value);
    param.setTargetAtTime(value, now(), tau);
  }

  function shaperCurve(drive, bias) {
    const n = 1024, c = new Float32Array(n), off = Math.tanh(drive * bias);
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(drive * (x + bias)) - off;
      peak = Math.max(peak, Math.abs(c[i]));
    }
    for (let i = 0; i < n; i++) c[i] /= peak;
    return c;
  }

  // Stereo impulse response: exponential decay (rt60), pre-delay, darkening over time
  // (carpet + acoustic tile), optional early taps and flutter echo; energy normalised.
  function makeIR(seconds, rt60, pre, early, flutter) {
    const sr = ctx.sampleRate, n = Math.floor(sr * seconds), buf = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0, energy = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        if (t < pre) continue;
        const env = Math.exp((-6.9 * (t - pre)) / rt60);
        const a = Math.min(0.94, 0.2 + 0.75 * (t / seconds));
        lp += (1 - a) * (rand() * 2 - 1 - lp);
        d[i] = lp * env;
      }
      for (let k = 0; k < early; k++) {
        const i = Math.floor(sr * (pre + 0.002 + rand() * 0.028));
        if (i < n) d[i] += (rand() < 0.5 ? -1 : 1) * (0.5 + 0.4 * rand()) * (1 - k / (early + 1));
      }
      if (flutter) {
        const step = Math.floor(sr * flutter), shift = ch ? Math.floor(step / 2) : 0;
        for (let i = Math.floor(sr * pre) + shift, k = 0; i < n; i += step, k++) {
          d[i] += 0.45 * Math.exp((-6.9 * (i / sr - pre)) / rt60) * (k & 1 ? -1 : 1);
        }
      }
      for (let i = 0; i < n; i++) energy += d[i] * d[i];
      const s = 0.5 / Math.sqrt(energy || 1);
      for (let i = 0; i < n; i++) d[i] *= s;
    }
    return buf;
  }

  // Damp Berber carpet: heel thud (lowpassed noise ~600-900 Hz) + body thump 80-120 Hz,
  // a softer toe contact, a faint squelch, no tail.
  function makeStep() {
    const sr = ctx.sampleRate, n = Math.floor(sr * 0.22), buf = ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    const fc = 600 + rand() * 300, a = Math.exp((-2 * Math.PI * fc) / sr);
    const f0 = 80 + rand() * 40, toe = 0.04 + rand() * 0.03, sq = 0.05 + rand() * 0.04;
    const sqLo = Math.exp((-2 * Math.PI * 900) / sr), sqHi = Math.exp((-2 * Math.PI * 2400) / sr);
    let l1 = 0, l2 = 0, b1 = 0, b2 = 0, ph = 0, peak = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, w = rand() * 2 - 1;
      l1 = a * l1 + (1 - a) * w;
      l2 = a * l2 + (1 - a) * l1;
      const heel = (1 - Math.exp(-t / 0.004)) * Math.exp(-t / 0.03);
      const tt = t - toe, toeEnv = tt > 0 ? (1 - Math.exp(-tt / 0.005)) * Math.exp(-tt / 0.025) * 0.5 : 0;
      ph += (2 * Math.PI * f0 * (1 - 0.15 * Math.min(1, t / 0.06))) / sr;
      const thump = Math.sin(ph) * (1 - Math.exp(-t / 0.003)) * Math.exp(-t / 0.035);
      b1 = sqLo * b1 + (1 - sqLo) * w;
      b2 = sqHi * b2 + (1 - sqHi) * w;
      const ts = t - sq, sqEnv = ts > 0 ? (1 - Math.exp(-ts / 0.015)) * Math.exp(-ts / 0.04) : 0;
      const squelch = (b2 - b1) * sqEnv * (0.7 + 0.3 * Math.sin(2 * Math.PI * 60 * t));
      d[i] = 2.6 * l2 * (heel + toeEnv) + 0.55 * thump + 0.35 * squelch;
      peak = Math.max(peak, Math.abs(d[i]));
    }
    const fade = Math.floor(sr * 0.01);
    for (let i = 0; i < n; i++) d[i] = (d[i] / peak) * 0.9 * Math.min(1, (n - 1 - i) / fade);
    return buf;
  }

  // One thud for the knock: low body + lowpassed noise; played through a muffling lowpass.
  function makeKnock() {
    const sr = ctx.sampleRate, n = Math.floor(sr * 0.5), buf = ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0), a = Math.exp((-2 * Math.PI * 300) / sr);
    let lp = 0, peak = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      lp = a * lp + (1 - a) * (rand() * 2 - 1);
      const att = 1 - Math.exp(-t / 0.002);
      d[i] = att * (Math.sin(2 * Math.PI * 65 * t) * Math.exp(-t / 0.09)
        + 0.4 * Math.sin(2 * Math.PI * 180 * t) * Math.exp(-t / 0.03)
        + 3 * lp * Math.exp(-t / 0.05));
      peak = Math.max(peak, Math.abs(d[i]));
    }
    for (let i = 0; i < n; i++) d[i] /= peak;
    return buf;
  }

  function makeVoice(gr, i) {
    const t0 = now() + 0.05 + i * 0.0023;
    const total = gr.partials.reduce((s, v) => s + v, 0);
    const sum = gain(1);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = gr.rate * (0.85 + 0.3 * rand());
    const lfoDepth = gain(gr.drift);
    lfo.connect(lfoDepth);
    lfo.start(t0);
    const oscs = gr.partials.map((w, h) => {
      const o = ctx.createOscillator();
      o.frequency.value = 100 * (h + 1);
      o.detune.value = (rand() - 0.5) * 1.5;
      o.connect(gain(w / total, sum));
      lfoDepth.connect(o.detune);
      o.start(t0);
      return o;
    });
    const shaper = ctx.createWaveShaper();
    shaper.curve = shaperCurve(gr.drive, gr.bias);
    shaper.oversample = '2x';
    const tone = biquad('lowpass', gr.lp, 0.6);
    const am = gain(1 - gr.grit * 0.5);
    const out = gain(0, humBus);
    sum.connect(shaper).connect(tone).connect(am).connect(out);
    let grit = null;
    if (gr.grit) {
      grit = gain(gr.grit * 9, am.gain);
      loopNoise(i * 0.71).connect(biquad('lowpass', 45)).connect(grit);
    }
    return { out, oscs, grit, gr };
  }

  // Positional one-shot chain: distance gain, air/behind lowpass, stereo pan, distance-weighted send.
  function placeAt(x, z, o = {}) {
    const dx = x - pose.x, dz = z - pose.z, d = Math.hypot(dx, dz);
    const s = Math.sin(pose.yaw), c = Math.cos(pose.yaw);
    const right = dx * c - dz * s, fwd = -dx * s - dz * c;
    const g = Math.max(o.minGain || 0, 1 / (1 + 0.22 * d));
    const cutoff = o.cutoff || Math.min(16000, (fwd < 0 ? 6000 : 14000) / (1 + 0.06 * d));
    const input = gain(g);
    const lp = biquad('lowpass', cutoff, 0.5);
    input.connect(lp);
    let tail = lp;
    if (ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = clamp(right / Math.max(d, 1), -0.85, 0.85);
      lp.connect(pn);
      tail = pn;
    }
    tail.connect(dry);
    const send = gain((o.wet ?? 0.3) * (0.6 + 0.4 * Math.min(1, d / 12)), sendBus);
    tail.connect(send);
    let hall = null;
    if (o.hall) {
      hall = gain(o.hall, longDirect);
      tail.connect(hall);
    }
    return {
      input,
      release(src) {
        src.onended = () => { input.disconnect(); lp.disconnect(); tail.disconnect(); send.disconnect(); if (hall) hall.disconnect(); };
      },
    };
  }

  // Short filtered noise burst from the shared buffer (no allocation of AudioBuffers).
  function burst(dest, t, dur, type, freq, q, peak, tau) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = biquad(type, freq, q);
    const g = gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.002);
    g.gain.setTargetAtTime(0, t + 0.002, tau);
    src.connect(f).connect(g).connect(dest);
    src.start(t, rand() * (noiseBuf.duration - dur - 0.01), dur);
    return src;
  }

  function tone(dest, t, freq, peak, tau, type = 'sine', to = 0) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + tau * 4);
    const g = gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.003);
    g.gain.setTargetAtTime(0, t + 0.003, tau);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + 0.003 + tau * 7);
    return o;
  }

  const click = (dest, t, peak, freq) => burst(dest, t, 0.006, 'highpass', freq, 0.7, peak, 0.0015);

  function lampDie(x, z) {
    const t = now() + 0.01, p = placeAt(x, z, { wet: 0.35 });
    click(p.input, t, 0.5, 3800);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(2200, t + 0.02);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.3);
    const g = gain(0);
    g.gain.setValueAtTime(0, t + 0.02);
    g.gain.linearRampToValueAtTime(0.1, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.3);
    o.connect(biquad('bandpass', 900, 0.8)).connect(g).connect(p.input);
    o.start(t + 0.02);
    o.stop(t + 0.32);
    burst(p.input, t + 0.02, 0.18, 'bandpass', 3000, 1.2, 0.07, 0.05);
    burst(p.input, t + 0.24, 0.08, 'lowpass', 380, 0.8, 0.45, 0.02);
    p.release(tone(p.input, t + 0.24, 62, 0.35, 0.05, 'sine', 48));
  }

  function lampOn(x, z) {
    const p = placeAt(x, z, { wet: 0.3 });
    let t = now() + 0.02;
    const n = 2 + Math.floor(rand() * 3);
    for (let k = 0; k < n; k++) {
      click(p.input, t, 0.35, 3000);
      const f = 2300 + rand() * 600;
      tone(p.input, t, f, 0.04, 0.03);
      tone(p.input, t, f * 1.47, 0.02, 0.022);
      t += 0.07 + rand() * 0.13;
    }
    // Hum swell of the newly struck tube; the circuit voice (driven by field) takes over.
    const swell = gain(0, p.input);
    swell.gain.setValueAtTime(0, t);
    swell.gain.linearRampToValueAtTime(0.05, t + 0.35);
    swell.gain.setTargetAtTime(0, t + 0.6, 0.6);
    let last = null;
    for (const [f, w] of [[100, 0.6], [200, 0.3], [300, 0.15], [400, 0.08]]) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      o.connect(gain(w, swell));
      o.start(t);
      o.stop(t + 4.5);
      last = o;
    }
    p.release(last);
    if (silenced) relit = true;
  }

  function knock(x, z) {
    const p = placeAt(x, z, { wet: 0.9, hall: 0.6, cutoff: 260, minGain: 0.35 });
    let t = now() + 0.05, src = null;
    for (const [dt, w] of [[0, 1], [0.46, 0.85], [0.4, 1.1]]) {
      t += dt;
      src = ctx.createBufferSource();
      src.buffer = knockBuf;
      src.playbackRate.value = 0.95 + 0.1 * rand();
      src.connect(gain(0.55 * w, p.input));
      src.start(t);
    }
    p.release(src);
  }

  function silhouette() {
    const t = now(), g = roomDip.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.25, t + 0.1);
    g.setValueAtTime(0.25, t + 0.6);
    g.linearRampToValueAtTime(1, t + 1);
    tone(dry, t + 0.05, 38, 0.07, 0.25);
    tone(dry, t + 0.05, 76, 0.012, 0.2);
  }

  function silence() {
    const t = now(), g = duck.gain;
    silenced = true;
    silencedAt = t;
    silencedRoom = room;
    minSum = Infinity;
    relit = false;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.setTargetAtTime(DUCK_FLOOR, t, 0.42); // ~97% down after 1.5 s
  }

  function recover() {
    const t = now(), g = duck.gain;
    silenced = false;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.setTargetAtTime(1, t, 0.7);
  }

  // Each lap one ballast drifts slightly off and the gritty one gets grittier.
  function mutate(n) {
    lap = n | 0;
    if (!ctx) return;
    const v = voices[lap % 4], t = now();
    for (const o of v.oscs) o.detune.setTargetAtTime((lap & 1 ? -1 : 1) * lap * 3.5, t, 3);
    const gritty = voices[2].grit;
    if (gritty) gritty.gain.setTargetAtTime(Math.min(0.6, voices[2].gr.grit + 0.04 * lap) * 9, t, 3);
  }

  function build() {
    const sr = ctx.sampleRate;
    noiseBuf = ctx.createBuffer(1, Math.floor(sr * 3), sr);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = rand() * 2 - 1;

    master = gain(muted ? 0 : LEVEL, ctx.destination);
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.006;
    comp.release.value = 0.25;
    comp.connect(master);
    dry = gain(1, comp);
    wet = gain(0.25, comp);
    sendBus = gain(1);
    for (const [k, sec, rt, pre, early, flutter] of [
      ['small', 0.9, 0.55, 0.004, 6, 0],
      ['tight', 0.6, 0.32, 0.002, 3, (2 * 1.9) / 343],
      ['long', 2.6, 1.8, 0.022, 4, 0],
    ]) {
      const conv = ctx.createConvolver();
      conv.normalize = false;
      conv.buffer = makeIR(sec, rt, pre, early, flutter);
      conv.connect(wet);
      verbs[k] = gain(k === 'small' ? 1 : 0, conv);
      sendBus.connect(verbs[k]);
      if (k === 'long') longDirect = gain(1, conv);
    }

    duck = gain(1, dry);
    humSend = gain(0.25, sendBus);
    duck.connect(humSend);
    humBus = gain(1, duck);
    roomDip = gain(1, duck);
    roomLevel = gain(ROOM_BASE * ROOM_TONE.A, roomDip);

    // Room tone: brown noise, 40-220 Hz.
    const brown = ctx.createBuffer(1, Math.floor(sr * 4), sr), bd = brown.getChannelData(0);
    let b = 0, peak = 0;
    for (let i = 0; i < bd.length; i++) { b = (b + 0.02 * (rand() * 2 - 1)) / 1.02; bd[i] = b; peak = Math.max(peak, Math.abs(b)); }
    for (let i = 0; i < bd.length; i++) bd[i] /= peak;
    const rt = ctx.createBufferSource();
    rt.buffer = brown;
    rt.loop = true;
    rt.connect(biquad('highpass', 40)).connect(biquad('lowpass', 220)).connect(roomLevel);
    rt.start();

    GRADES.forEach((gr, i) => voices.push(makeVoice(gr, i)));

    // Phantom drinking fountain: band-passed noise, slow swell + irregular gurgle.
    const fAm = gain(0.6);
    loopNoise(1.1).connect(biquad('bandpass', 1500, 1.1)).connect(biquad('lowpass', 4200)).connect(fAm);
    const fLfo = ctx.createOscillator();
    fLfo.frequency.value = 0.13;
    fLfo.connect(gain(0.18, fAm.gain));
    fLfo.start();
    loopNoise(2.0).connect(biquad('lowpass', 9)).connect(gain(18, fAm.gain));
    fountainGain = gain(0, sendBus);
    fAm.connect(fountainGain);
    if (ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = 0.25;
      fountainGain.connect(pn).connect(dry);
    } else fountainGain.connect(dry);

    // EXIT sign: thin 100 Hz buzz (sawtooth with the fundamental filtered away), slow waver.
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = 100;
    const eAm = gain(0.8);
    saw.connect(biquad('highpass', 1400, 0.8)).connect(biquad('lowpass', 5000)).connect(eAm);
    const eLfo = ctx.createOscillator();
    eLfo.frequency.value = 0.37;
    eLfo.connect(gain(0.2, eAm.gain));
    saw.start();
    eLfo.start();
    exitGain = gain(0, dry);
    exitGain.connect(gain(0.2, sendBus));
    eAm.connect(exitGain);

    // Footsteps: pre-generated variants through one shared lowpass; tiny send, no long tail.
    stepBufs = Array.from({ length: STEP_VARIANTS }, makeStep);
    knockBuf = makeKnock();
    stepFilter = biquad('lowpass', 1600, 0.5);
    stepFilter.connect(dry);
    stepFilter.connect(gain(0.06, sendBus));

    if (lap) mutate(lap);
  }

  return {
    start() {
      if (ctx) { if (ctx.state !== 'running') ctx.resume().catch(() => {}); return; }
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      try {
        ctx = new AC({ latencyHint: 'interactive' });
        build();
      } catch (err) {
        console.warn('[lab/audio] disabled:', err);
        if (ctx) ctx.close().catch(() => {});
        ctx = null;
        return;
      }
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
    },

    update(dt, player, field) {
      if (player) {
        pose.x = player.x;
        pose.z = player.z;
        pose.yaw = player.yaw || 0;
      }
      if (!ctx || !field) return;
      const c = field.circuits || ZERO4;
      let sum = 0;
      for (let i = 0; i < 4; i++) {
        const v = clamp01(c[i] || 0);
        sum += v;
        glide(voices[i].out.gain, v * HUM_VOICE * GRADES[i].level, 0.18);
      }
      glide(humBus.gain, 0.45 + 0.55 * clamp01(field.hum ?? 1), 0.3);
      room = field.room || 'pass';
      glide(roomLevel.gain, ROOM_BASE * (ROOM_TONE[room] ?? 0.8), 0.8);
      const kind = room === 'C' ? 'long' : room === 'B' ? 'tight' : 'small';
      for (const k in verbs) glide(verbs[k].gain, k === kind ? 1 : 0, 0.5);
      glide(wet.gain, 0.12 + 0.5 * clamp01(field.reverb ?? 0.3), 0.5);
      glide(fountainGain.gain, room === 'C' ? FOUNTAIN : 0, 1.2);
      glide(exitGain.gain, EXIT[room] || 0, 0.6);
      if (silenced) {
        const held = now() - silencedAt;
        minSum = Math.min(minSum, sum);
        if ((held > 1.8 && (relit || sum > minSum + 0.2 || room !== silencedRoom)) || held > 40) recover();
      }
    },

    step(intensity = 0.5) {
      if (!ctx || !stepBufs) return;
      const k = clamp01(intensity);
      let i = Math.floor(rand() * STEP_VARIANTS);
      if (i === lastStep) i = (i + 1) % STEP_VARIANTS;
      lastStep = i;
      const t = now();
      const src = ctx.createBufferSource();
      src.buffer = stepBufs[i];
      src.playbackRate.value = (0.93 + 0.12 * rand()) * (1 + 0.04 * k);
      const g = gain(STEP * (0.55 + 0.45 * k) * (0.85 + 0.3 * rand()), stepFilter);
      src.connect(g);
      stepFilter.frequency.setTargetAtTime(1100 + 1500 * k, t, 0.02);
      src.start(t);
      src.onended = () => g.disconnect();
    },

    event(e) {
      if (!e) return;
      if (e.type === 'mutate') { mutate(e.lap); return; }
      if (!ctx) return;
      switch (e.type) {
        case 'lampDie': lampDie(e.x, e.z); break;
        case 'lampOn': lampOn(e.x, e.z); break;
        case 'silence': silence(); break;
        case 'knock': knock(e.x, e.z); break;
        case 'silhouette': silhouette(); break;
      }
    },

    setMuted(b) {
      muted = !!b;
      if (ctx) master.gain.setTargetAtTime(muted ? 0 : LEVEL, now(), 0.05);
    },
  };
}
