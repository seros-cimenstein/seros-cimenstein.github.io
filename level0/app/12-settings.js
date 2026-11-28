/* Free-roam settings in the lab HUD (H): render quality, view distance, VHS, animations,
   breadcrumbs, the sketch map and noclip. Each choice is remembered per browser. */
'use strict';
(function (win) {
  function install(S) {
    const state = S.st;
    const { root, L, $, canvas } = S;
    let setRenderQuality, setVhs, setNoclip, syncMotion, setCrumbs, setSketch, sweepCrumbs, scheduleStill, requestFrame;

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

    // The form shows the live state: VHS and noclip also change by key (V, N), crumbs (B) and
    // the sketch (P) too.
    function syncSettings() {
      f.quality.value = pick.quality;
      f.distance.value = String(pick.distance);
      f.vhs.checked = !!state.vhs;
      f.motion.checked = !S.reducedMotion();
      f.crumbs.checked = !!S.crumbsOn();
      f.sketch.checked = !!S.sketchOn();
      f.noclip.checked = !!state.noclip;
    }

    function applyView() {
      L.setDrawDistance(pick.distance);
      setRenderQuality(QUALITY[pick.quality]);
      state.stale = true;
      scheduleStill(0);
      requestFrame();
    }

    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('change', (e) => {
      const t = e.target;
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
      else if (t.name === 'sketch') setSketch(t.checked);
      else if (t.name === 'noclip') setNoclip(t.checked);
      syncSettings();
    });
    f.sweep.addEventListener('click', () => { sweepCrumbs(); canvas.focus({ preventScroll: true }); });
    // Opening the sheet always shows the current values.
    $('hud-settings').addEventListener('toggle', syncSettings);

    S.syncSettings = syncSettings;
    return function link() {
      ({ setRenderQuality, setVhs, setNoclip, syncMotion, setCrumbs, setSketch, sweepCrumbs, scheduleStill, requestFrame } = S);
      L.setDrawDistance(pick.distance);
      setRenderQuality(QUALITY[pick.quality]);
      syncSettings();
    };
  }
  (win.WorldParts || (win.WorldParts = {}))['12-settings'] = install;
})(window);
