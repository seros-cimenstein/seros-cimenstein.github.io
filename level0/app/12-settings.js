/* Free-roam settings in the lab HUD (H): render quality, view distance, look speed and
   direction, tilt to look, vibration, plain rooms, VHS, animations, breadcrumbs, the map trail, the sketch
   map, people in the halls, the Sleeper on the map and noclip. Each choice except noclip and tilt is
   remembered per browser. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { root, L, $, canvas, aim } = S;
    let setRenderQuality, setVhs, setNoclip, syncMotion, setCrumbs, setSketch, clearTrail, scheduleStill, requestFrame;

    // px multiplies the still's pixel cap, fast is the largest moving frame (a fraction of the
    // still), budget multiplies the moving frame's time budget (more ms is fewer frames).
    const QUALITY = {
      low: { px: 0.5, fast: 0.6, budget: 0.85 },
      normal: { px: 1, fast: 0.82, budget: 1 },
      high: { px: 2, fast: 0.9, budget: 1.2 },
      max: { px: 3.6, fast: 1, budget: 1.45 },
    };
    const DISTANCES = [18, 26, 36];

    const get = (k) => { try { return localStorage.getItem('level0-' + k); } catch (e) { return null; } };
    const put = (k, v) => { try { localStorage.setItem('level0-' + k, v); } catch (e) { /* private mode */ } };

    const form = $('roam-settings');
    const f = form.elements;
    const pick = {
      quality: QUALITY[get('quality')] ? get('quality') : 'normal',
      distance: DISTANCES.includes(+get('distance')) ? +get('distance') : 36,
    };
    // Animations: 'off' and 'on' override the system's reduced-motion preference.
    const motion = get('motion');
    root.classList.toggle('calm', motion === 'off');
    root.classList.toggle('lively', motion === 'on');
    aim.speed = Math.min(2.5, Math.max(0.4, +get('look') || 1));
    aim.invert = get('invert') === 'on';
    aim.haptics = get('haptics') !== 'off';
    // Plain rooms (on unless turned off): a room once seen keeps its plan (13-system.js keep).
    state.plain = get('plain') !== 'off';
    state.age = get('age') === 'on';
    state.echoes = get('echoes') === 'on';
    const showLook = () => { f.lookval.value = aim.speed.toFixed(1) + '×'; };

    // The form shows the live state: VHS and noclip also change by key (V, N), crumbs (B) and
    // the sketch (P) too.
    function syncSettings() {
      f.quality.value = pick.quality;
      f.distance.value = String(pick.distance);
      f.vhs.checked = !!state.vhs;
      f.motion.checked = !S.reducedMotion();
      f.crumbs.checked = !!S.crumbsOn();
      f.trail.checked = !!S.trailOn();
      f.sketch.checked = !!S.sketchOn();
      f.people.checked = !!S.peopleOn();
      f.sleepermap.checked = !!S.sleeperMapOn();
      f.wholemap.checked = !!S.wholeMapOn();
      f.noclip.checked = !!state.noclip;
      f.look.value = String(aim.speed);
      showLook();
      f.invert.checked = aim.invert;
      f.tilt.checked = S.tiltOn();
      f.haptics.checked = aim.haptics;
      f.plain.checked = !!state.plain;
      f.age.checked = state.age;
      f.echoes.checked = state.echoes;
      f.age.disabled = f.echoes.disabled = state.plain;
    }

    function applyView() {
      L.setDrawDistance(pick.distance);
      setRenderQuality(QUALITY[pick.quality]);
      state.stale = true;
      scheduleStill(0);
      requestFrame();
    }

    form.addEventListener('submit', (e) => e.preventDefault());
    // The look speed reads out while the slider moves; it is kept when let go.
    f.look.addEventListener('input', () => { aim.speed = +f.look.value; showLook(); });
    form.addEventListener('change', (e) => {
      const t = e.target;
      if (t.name === 'tilt') { S.setTilt(t.checked); return; }   // async: iOS may ask first
      if (t.name === 'quality' && QUALITY[t.value]) { pick.quality = t.value; put('quality', t.value); applyView(); }
      else if (t.name === 'distance') { pick.distance = +t.value; put('distance', t.value); applyView(); }
      else if (t.name === 'vhs') setVhs(t.checked);
      else if (t.name === 'motion') {
        const want = t.checked ? 'on' : 'off';
        put('motion', want);
        root.classList.toggle('calm', want === 'off');
        root.classList.toggle('lively', want === 'on');
        syncMotion('settings');
        requestFrame();
      } else if (t.name === 'crumbs') setCrumbs(t.checked);
      else if (t.name === 'trail') S.setTrail(t.checked);
      else if (t.name === 'people') S.setPeople(t.checked);
      else if (t.name === 'sleepermap') S.setSleeperMap(t.checked);
      else if (t.name === 'sketch') setSketch(t.checked);
      else if (t.name === 'wholemap') S.setWholeMap(t.checked);
      else if (t.name === 'noclip') setNoclip(t.checked);
      else if (t.name === 'look') put('look', String(aim.speed));
      else if (t.name === 'invert') { aim.invert = t.checked; put('invert', t.checked ? 'on' : 'off'); }
      else if (t.name === 'haptics') {
        aim.haptics = t.checked;
        put('haptics', t.checked ? 'on' : 'off');
        S.buzz(15);
      } else if (['plain','age','echoes'].includes(t.name)) {
        state[t.name] = t.checked;
        put(t.name, t.checked ? 'on' : 'off');
        S.applyWorldSettings();
      }
      syncSettings();
    });
    f.sweep.addEventListener('click', () => { clearTrail(); canvas.focus({ preventScroll: true }); });
    // Take me to the Sleeper: there and facing him, with the HUD out of the way.
    f.meet.addEventListener('click', () => {
      if (S.meetSleeper()) { $('hud-settings').open = false; S.setRoamHud(false); }
      else S.notice('No room for him here. Walk on a little and try again.');
      canvas.focus({ preventScroll: true });
    });
    // Opening the sheet always shows the current values.
    $('hud-settings').addEventListener('toggle', syncSettings);

    S.syncSettings = syncSettings;
    return function link() {
      ({ setRenderQuality, setVhs, setNoclip, syncMotion, setCrumbs, setSketch, clearTrail, scheduleStill, requestFrame } = S);
      L.setDrawDistance(pick.distance);
      // Controls the device can't use stay out of the sheet (15-phone.js knows about tilt).
      f.tilt.closest('label').hidden = !S.canTilt;
      f.haptics.closest('label').hidden = !(S.coarse && navigator.vibrate);
      S.applyWorldSettings();
      setRenderQuality(QUALITY[pick.quality]);
      syncSettings();
    };
  }
  (win.WorldParts || (win.WorldParts = {}))['12-settings'] = install;
})(window);
