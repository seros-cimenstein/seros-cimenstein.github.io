/* Procedural fluorescent ballast & empty-building air audio for Level 0 free roam.
   Zero external assets, zero network requests, pure Web Audio API. */
'use strict';

(function () {
  const MUTE_KEY = 'level0-mute';
  const MASTER_LEVEL = 0.09;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  let ctx = null;
  let masterGain = null;
  let micInput = null;
  let ballastGain = null;
  let ballastFilter = null;
  let detuneOsc = null;
  let whineGain = null;
  let roomFilter = null;
  let flickerGain = null;
  let flickerSrc = null;
  let flickerBuf = null;
  let flickerPattern = null;
  let flickerWant = null;
  let hallIn = null;
  let hallDelay = null;
  let hallFb = null;
  let crossSlabGain = null;
  let airGain = null;
  let noiseBuf = null;
  let active = false;
  let suspendTimer = 0;

  let muted = false;
  try {
    muted = localStorage.getItem(MUTE_KEY) === '1';
  } catch (e) {
    muted = false;
  }

  function persistMute() {
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
    } catch (e) { /* private mode */ }
  }

  function createNoiseBuffer(audioCtx) {
    const len = audioCtx.sampleRate * 2;
    const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  function ensureGraph() {
    if (ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    const audioCtx = new AudioCtx();
    try {
      buildGraph(audioCtx);
      ctx = audioCtx;
      return true;
    } catch (e) {
      try { audioCtx.close().catch(() => {}); } catch (err) { /* silent no-op */ }
      return false;
    }
  }

  function buildGraph(ctx) {

    masterGain = ctx.createGain();
    masterGain.gain.value = 0;
    // The louder master is held in check by a gentle bus compressor (footsteps, landings).
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.12;
    masterGain.connect(comp);
    comp.connect(ctx.destination);

    // Shared camcorder mic EQ for the room and footsteps.
    micInput = ctx.createBiquadFilter();
    micInput.type = 'highpass';
    micInput.frequency.value = 55;
    micInput.Q.value = 0.7;

    const micPeak = ctx.createBiquadFilter();
    micPeak.type = 'peaking';
    micPeak.frequency.value = 2100;
    micPeak.Q.value = 1.1;
    micPeak.gain.value = 2.5;

    const micLowpass = ctx.createBiquadFilter();
    micLowpass.type = 'lowpass';
    micLowpass.frequency.value = 7200;
    micLowpass.Q.value = 0.7;
    micInput.connect(micPeak);
    micPeak.connect(micLowpass);
    micLowpass.connect(masterGain);

    // Hall: a damped feedback delay, its time set by the ceiling and its tail by the area.
    hallIn = ctx.createGain();
    hallIn.gain.value = 0.3;
    hallDelay = ctx.createDelay(0.5);
    hallDelay.delayTime.value = 0.14;
    const hallLp = ctx.createBiquadFilter();
    hallLp.type = 'lowpass';
    hallLp.frequency.value = 1600;
    hallFb = ctx.createGain();
    hallFb.gain.value = 0.3;
    hallIn.connect(hallDelay);
    hallDelay.connect(hallLp);
    hallLp.connect(hallFb);
    hallFb.connect(hallDelay);
    hallLp.connect(micInput);

    // Ballast lowpass filter & shared gain
    ballastFilter = ctx.createBiquadFilter();
    ballastFilter.type = 'lowpass';
    ballastFilter.frequency.value = 420;
    ballastFilter.Q.value = 1.8;

    ballastGain = ctx.createGain();
    ballastGain.gain.value = 1.0;
    ballastFilter.connect(ballastGain);
    // A failing fixture's dips modulate this gain (flicker()); 1 when the light is steady.
    flickerGain = ctx.createGain();
    flickerGain.gain.value = 1;
    ballastGain.connect(flickerGain);
    flickerGain.connect(micInput);

    // Muffled cross-floor ballast hum heard dimly through solid 0.90 m floor slabs.
    const slabLp = ctx.createBiquadFilter();
    slabLp.type = 'lowpass';
    slabLp.frequency.value = 165;
    slabLp.Q.value = 0.8;
    crossSlabGain = ctx.createGain();
    crossSlabGain.gain.value = 0;
    ballastFilter.connect(slabLp);
    slabLp.connect(crossSlabGain);
    crossSlabGain.connect(micInput);

    // Mains hum core: 60 Hz sine, 120 Hz sawtooth, 240 Hz triangle
    const humSpecs = [
      ['sine', 60, 0.28],
      ['sawtooth', 120, 0.22],
      ['triangle', 240, 0.10],
    ];
    for (const [type, freq, level] of humSpecs) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.value = level;
      osc.connect(g);
      g.connect(ballastFilter);
      osc.start();
    }

    // Secondary slightly detuned ballast oscillator (drifts +-1.35 Hz per fixture/chunk)
    detuneOsc = ctx.createOscillator();
    const detuneGain = ctx.createGain();
    detuneOsc.type = 'sine';
    detuneOsc.frequency.value = 120.45;
    detuneGain.gain.value = 0.16;
    detuneOsc.connect(detuneGain);
    detuneGain.connect(ballastFilter);
    detuneOsc.start();

    // Subtle harmonic detune voice (180 Hz triangle)
    const harmOsc = ctx.createOscillator();
    const harmGain = ctx.createGain();
    harmOsc.type = 'triangle';
    harmOsc.frequency.value = 180;
    harmGain.gain.value = 0.04;
    harmOsc.connect(harmGain);
    harmGain.connect(ballastFilter);
    harmOsc.start();

    // Faint dead-fixture / bad-ballast whine (1860 Hz)
    const whineOsc = ctx.createOscillator();
    const whineFilter = ctx.createBiquadFilter();
    whineGain = ctx.createGain();
    whineOsc.type = 'sine';
    whineOsc.frequency.value = 1860;
    whineFilter.type = 'bandpass';
    whineFilter.frequency.value = 1860;
    whineFilter.Q.value = 12;
    whineGain.gain.value = 0;
    whineOsc.connect(whineFilter);
    whineFilter.connect(whineGain);
    whineGain.connect(micInput);
    whineOsc.start();

    // Soft HVAC / empty-building air bed (2 s looping filtered noise)
    noiseBuf = createNoiseBuffer(ctx);
    const airSrc = ctx.createBufferSource();
    airSrc.buffer = noiseBuf;
    airSrc.loop = true;
    roomFilter = ctx.createBiquadFilter();
    roomFilter.type = 'bandpass';
    roomFilter.frequency.value = 160;
    roomFilter.Q.value = 1.0;
    airGain = ctx.createGain();
    airGain.gain.value = 0.18;
    airSrc.connect(roomFilter);
    roomFilter.connect(airGain);
    airGain.connect(micInput);
    airSrc.start();
  }

  function start() {
    try {
      if (suspendTimer) { clearTimeout(suspendTimer); suspendTimer = 0; }
      if (!ensureGraph() || (active && ctx.state === 'running')) return;
      active = true;
      const p = ctx.resume();
      // A failing fixture's stutter waits for a running clock, then rejoins the visual phase.
      const rejoin = () => { if (active && flickerWant) flicker(flickerWant.pattern, flickerWant.offset + performance.now() - flickerWant.at); };
      if (p && typeof p.then === 'function') p.then(rejoin, () => {}); else rejoin();
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, now, 0.15);
    } catch (e) { /* silent no-op */ }
  }

  function update(field, cx, cz) {
    try {
      if (!ctx || !masterGain) return;
      const { litWeight = 1, deadWeight = 0, mood = 1, ceilH = 2.6, area = 'common', fixtureHash = 0,
        openVolume = 0, crossOpen = 0, crossMuffled = 0 } = field || {};

      const now = ctx.currentTime;
      const tc = 0.25;

      const isDark = area === 'dark';
      const lightLevel = 0.35 + 0.65 * Math.min(1, litWeight);
      const bMin = isDark ? 0.04 : 0.08;
      const bBase = isDark ? 0.04 + 0.96 * Math.min(1, litWeight * 0.55) : 0.18 + 0.82 * Math.min(1, litWeight * 0.55);
      const bGain = clamp(bBase, bMin, 1.0) * (0.4 + 0.6 * mood);
      ballastGain.gain.setTargetAtTime(bGain * lightLevel, now, tc);

      const fh = fixtureHash || ((Math.imul(cx | 0, 73856093) ^ Math.imul(cz | 0, 19349663)) >>> 0);
      const h = fh / 4294967295;
      const drift = (h * 2 - 1) * 1.35;
      detuneOsc.frequency.setTargetAtTime(120.45 + drift, now, tc);

      let cutoff = ceilH >= 3.8 ? 340 : ceilH <= 2.2 ? 520 : 420;
      let roomFreq = 160, roomQ = 1.0, aGain = 0.18;
      if (area === 'pool') { cutoff = 360; roomFreq = 320; roomQ = 2.6; aGain = 0.24; }
      else if (area === 'service') { cutoff = 340; roomFreq = 115; roomQ = 1.1; aGain = 0.22; }
      else if (area === 'clinical' || area === 'white') { cutoff = 540; roomFreq = 210; roomQ = 0.8; aGain = 0.14; }
      else if (area === 'hotel' || area === 'domestic') { cutoff = 310; roomFreq = 140; roomQ = 0.7; aGain = 0.13; }

      const damping = field?.finishMix || 0;
      ballastFilter.frequency.setTargetAtTime(cutoff * (1 - .23 * damping), now, tc);
      if (roomFilter) {
        roomFilter.frequency.setTargetAtTime(roomFreq, now, tc);
        roomFilter.Q.setTargetAtTime(roomQ, now, tc);
      }
      if (airGain) airGain.gain.setTargetAtTime(aGain, now, tc);

      // Architectural acoustics: tall 2-3 storey atria pick up longer, fuller reverb tails;
      // distant hum carries through real openings and muffles through solid floor slabs.
      const tallFactor = clamp((ceilH - 2.6) / 6.5, 0, 1);
      const atrium = clamp(Math.max(tallFactor, openVolume * 2.5), 0, 1);
      hallDelay.delayTime.setTargetAtTime(Math.min(0.36, 0.06 + 0.032 * ceilH), now, tc);
      const baseFb = area === 'pool' ? 0.45 : area === 'service' ? 0.36 : area === 'hotel' || area === 'domestic' ? 0.16 : 0.3;
      hallFb.gain.setTargetAtTime(clamp(baseFb + 0.22 * atrium, 0.14, 0.56) * (1 - .3 * damping), now, tc);
      if (hallIn) hallIn.gain.setTargetAtTime(0.30 + 0.26 * atrium, now, tc);
      if (crossSlabGain) {
        const slabLevel = clamp(crossMuffled * 0.22 * (1 - 0.6 * Math.min(1, crossOpen)), 0, 0.28);
        crossSlabGain.gain.setTargetAtTime(slabLevel, now, tc);
      }

      const wThresh = isDark ? 0.10 : 0.25;
      const wGain = deadWeight > wThresh ? Math.min(isDark ? 0.04 : 0.035, (deadWeight - wThresh) * 0.05) : 0;
      whineGain.gain.setTargetAtTime(wGain * lightLevel, now, tc);
    } catch (e) { /* silent no-op */ }
  }

  function stop() {
    try {
      if (!active || !ctx || !masterGain) return;
      active = false;
      flicker(null);
      for (const src of pendingEchoes) { try { src.stop(); } catch (e) { /* silent */ } }
      pendingEchoes.clear();
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(masterGain.gain.value, now);
      masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.25);
      suspendTimer = setTimeout(() => {
        suspendTimer = 0;
        try {
          if (!active && ctx.state === 'running') {
            const p = ctx.suspend();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          }
        } catch (e) { /* silent no-op */ }
      }, 280);
    } catch (e) { /* silent no-op */ }
  }

  function setMuted(on) {
    muted = !!on;
    persistMute();
    try {
      if (ctx && masterGain && active) {
        masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, ctx.currentTime, 0.08);
      }
    } catch (e) { /* silent no-op */ }
    return muted;
  }

  function isMuted() {
    return muted;
  }

  const pendingEchoes = new Set();

  // One sound's output: a stereo pan (where supported) feeding the dry mic and the hall.
  // It disconnects itself once the sound has rung out.
  function voice(pan, when, life) {
    const out = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
    if (out.pan) out.pan.value = clamp(pan || 0, -1, 1);
    out.connect(micInput);
    out.connect(hallIn);
    setTimeout(() => { try { out.disconnect(); } catch (e) { /* silent */ } }, (when - ctx.currentTime + life + 0.2) * 1000);
    return out;
  }

  function playNoiseBurst(when, filterType, freq, q, dur, gainLevel, lowpassHz, out) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.value = freq;
    flt.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainLevel, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    src.connect(flt);
    let lowpass;
    if (lowpassHz !== undefined) {
      lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = lowpassHz;
      flt.connect(lowpass);
      lowpass.connect(g);
    } else {
      flt.connect(g);
    }
    g.connect(out);
    // Echoes are scheduled ahead; stop() cancels any still pending, so none plays on the next resume.
    if (lowpassHz !== undefined) pendingEchoes.add(src);
    src.onended = () => {
      pendingEchoes.delete(src);
      try { src.disconnect(); flt.disconnect(); lowpass?.disconnect(); g.disconnect(); } catch (e) { /* silent */ }
    };
    const offset = Math.random() * Math.max(0, noiseBuf.duration - dur - 0.05);
    src.start(when, offset, dur + 0.01);
  }

  function tone(out, when, f0, f1, glide, level, dur) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, when);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(f1, when + glide);
    g.gain.setValueAtTime(level, when);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(g);
    g.connect(out);
    osc.onended = () => {
      try { osc.disconnect(); g.disconnect(); } catch (e) { /* silent */ }
    };
    osc.start(when);
    osc.stop(when + dur + 0.003);
  }

  const ready = () => active && !muted && ctx && ctx.state === 'running' && noiseBuf && masterGain;

  // far > 0: someone else's footfall, that loud (0..1) and darkened through a lowpass at lp Hz.
  function footstep(vari, ceilH, fast, isEcho, pan, far = 0, lp = 650, stepHz = 220) {
    try {
      if (!ready()) return false;
      const now = ctx.currentTime + (isEcho ? 0.36 : 0);
      const run = fast && !isEcho;
      const muffled = isEcho || far > 0;
      // A run lands harder and shorter, a little brighter.
      const mul = far > 0 ? far : isEcho ? 0.45 : run ? 1.4 : 1.0, fm = run ? 1.12 : 1, dm = run ? 0.85 : 1;
      const lowpassHz = muffled ? lp : undefined;
      const out = voice(pan, now, 0.2);
      const v = vari | 0;
      if (v === 7) {
        playNoiseBurst(now, 'bandpass', 310 * fm, 3.5, 0.058 * dm, 0.24 * mul, lowpassHz, out);
      } else if (v === 9 || v === window.Arch.level0.WATER) {
        playNoiseBurst(now, 'bandpass', 1050 * fm, 2.4, 0.042 * dm, 0.22 * mul, lowpassHz, out);
        if (muffled) return true;
        const refl = 0.08 * clamp((ceilH || 3.0) / 3.0, 0.5, 1.8) * mul;
        playNoiseBurst(now + 0.095, 'bandpass', 1050 * fm, 2.4, 0.042 * dm, refl, undefined, out);
        const fd = 1050 + Math.random() * 300;
        if (Math.random() < 0.12) tone(out, now + 0.04, fd, fd, 0, 0.045, 0.045);
      } else if (v === 3 || v === 4 || v === 5 || v === 6 || v === 10 || v === 11) {
        playNoiseBurst(now, 'bandpass', 920 * fm, 2.2, 0.042 * dm, 0.22 * mul, lowpassHz, out);
        if (muffled) return true;
        tone(out, now, 150, 150, 0, 0.14 * mul, 0.042 * dm);
      } else {
        playNoiseBurst(now, 'lowpass', stepHz * fm, 0.7, 0.070 * dm, 0.18 * mul, lowpassHz, out);
      }
      return true;
    } catch (e) { return false; }
  }

  // side: -1 left foot, +1 right foot.
  function step(vari, ceilH, fast, side, stepHz = 220) {
    footstep(vari, ceilH, fast, false, (side || 0) * 0.22, 0, 650, stepHz);
  }

  function echo(vari, ceilH, pan = 0, stepHz) {
    footstep(vari, ceilH, false, true, pan, 0, 650, stepHz);
  }

  // Someone else walking: k 0..1 loudness, lp the lowpass (darker through walls).
  function far(vari, ceilH, pan, k, lp, stepHz) {
    return k > 0 && footstep(vari, ceilH, false, false, pan, Math.max(0.001, k), lp, stepHz);
  }

  // A landing, k in 0..1: a falling body thump and a dull floor hit, darker on carpet.
  function land(k, vari, ceilH) {
    try {
      if (!ready()) return;
      const now = ctx.currentTime, kk = clamp(k, 0, 1);
      const v = vari | 0;
      const hard = v === 3 || v === 4 || v === 5 || v === 6 || v === 9 || v === 10 || v === 11;
      const out = voice(0, now, 0.25);
      tone(out, now, 110, 45, 0.12, 0.3 * kk, 0.16);
      const lp = 260 * (hard ? 1.5 : v === 7 ? 1.2 : 1) * clamp((ceilH || 3.0) / 3.0, 0.8, 1.2);
      playNoiseBurst(now, 'lowpass', lp, 0.7, 0.11, 0.2 * kk, undefined, out);
    } catch (e) { /* silent no-op */ }
  }

  // A failing fixture: pattern { period, dips: [[startMs, lenMs, depth], ...] } dips the hum
  // in step with the CSS flicker; offsetMs is where in the period the loop starts. null stops.
  function flicker(pattern, offsetMs = 0) {
    try {
      if (flickerSrc) {
        try { flickerSrc.stop(); flickerSrc.disconnect(); } catch (e) { /* silent */ }
        flickerSrc = null;
      }
      flickerWant = pattern ? { pattern, offset: offsetMs, at: performance.now() } : null;
      // On a suspended clock the loop would drift from the visual dips; start() rejoins it.
      if (!pattern || !ctx || !flickerGain || ctx.state !== 'running') return;
      if (flickerPattern !== pattern) {
        const rate = 8000, n = Math.round(pattern.period / 1000 * rate);
        const buf = ctx.createBuffer(1, n, rate), d = buf.getChannelData(0);
        const ramp = 0.004 * rate;
        for (const [start, len, depth] of pattern.dips) {
          // Both 4 ms ramps sit inside the dip, so a dip lasts exactly len ms.
          const a = start / 1000 * rate, b = (start + len) / 1000 * rate, lo = -0.85 * depth;
          for (let i = Math.max(0, Math.floor(a)); i < Math.min(n, Math.ceil(b)); i++) {
            const w = Math.min(1, (i - a) / ramp, (b - i) / ramp);
            d[i] = Math.min(d[i], lo * clamp(w, 0, 1));
          }
        }
        flickerBuf = buf;
        flickerPattern = pattern;
      }
      const src = ctx.createBufferSource();
      src.buffer = flickerBuf;
      src.loop = true;
      src.connect(flickerGain.gain);
      src.start(0, (((offsetMs % pattern.period) + pattern.period) % pattern.period) / 1000);
      flickerSrc = src;
    } catch (e) { /* silent no-op */ }
  }

  window.BackroomsAudio = { start, stop, update, setMuted, isMuted, step, echo, far, land, flicker,
    running: () => !!ready() };
})();
