// Events: owns the dread, stretch, seal and knock state and drives per-frame scene updates.
import { DIE, ON, FLASH, startSeq } from './07-lamps.js';

const BUDGET_MS = 5;

export function createSilhouette({ THREE, scene }) {
  // ---- silhouette --------------------------------------------------------------------------
  const silMat = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false });
  const sil = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 1.05, 4, 10), silMat);
  body.position.y = 0.73; body.scale.set(1.15, 1, 0.7);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), silMat);
  head.position.y = 1.68;
  const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.32, 4, 8), silMat);
  shoulders.rotation.z = Math.PI / 2; shoulders.position.y = 1.43; shoulders.scale.set(1, 1, 0.8);
  sil.add(body, head, shoulders);
  sil.visible = false;
  scene.add(sil);
  return sil;
}

export function createEvents({ THREE, seed, sil, gen, cell, stream, roomAt, floorAt, refreshFog, updateLamps }) {
  let rnd = seed % 233280;
  const rand = () => { rnd = (rnd * 9301 + 49297) % 233280; return rnd / 233280; };

  // ---- events ------------------------------------------------------------------------------
  const events = [];
  const v3 = new THREE.Vector3();
  const dread = { phase: 'idle', cool: 20, room: null, list: [], i: 0, t: 0, next: 0, dark: 0, sil: 'none', silT: 0, target: null };
  let curRoom = null, knockT = 35 + rand() * 55, sealT = 30, seam = null;

  function eligible(rm) {
    if (!rm || rm.stretch) return false;
    const long = Math.max(rm.x1 - rm.x0, rm.z1 - rm.z0);
    return long >= 12 && rm.lamps.filter((L) => L.mode === 'on' || L.mode === 'bad').length >= 4;
  }
  function armDread(rm) { dread.phase = 'armed'; dread.room = rm; dread.t = 0; }
  function updateDread(dt, p, rm, camera) {
    dread.cool -= dt;
    if (dread.phase === 'idle') return;
    if (dread.phase === 'armed') {
      if (rm !== dread.room) { dread.phase = 'idle'; return; }
      const longX = rm.x1 - rm.x0 >= rm.z1 - rm.z0;
      const lx = -Math.sin(p.yaw), lz = -Math.cos(p.yaw);
      if (Math.abs(longX ? lx : lz) < 0.8) return;
      const live = rm.lamps.filter((L) => L.mode === 'on' || L.mode === 'bad')
        .map((L) => [Math.hypot(L.x - p.x, L.z - p.z), L]).sort((a, b) => b[0] - a[0]);
      dread.list = live.slice(0, Math.max(0, live.length - 2)).map((e) => e[1]);
      if (dread.list.length < 2) { dread.phase = 'idle'; return; }
      dread.target = dread.list[0];
      dread.i = 0; dread.t = 0; dread.next = 0.25;
      dread.phase = 'dying';
      return;
    }
    dread.t += dt;
    if (dread.phase === 'dying') {
      if (dread.i < dread.list.length && dread.t >= dread.next) {
        const L = dread.list[dread.i++];
        startSeq(L, DIE, 'off');
        events.push({ type: 'lampDie', x: L.x, z: L.z });
        dread.next = dread.t + 0.45 + 0.3 * rand();
      }
      if (dread.i >= dread.list.length && dread.t >= dread.next - 0.45 + DIE.length * 0.1) {
        events.push({ type: 'silence' });
        dread.phase = 'dark'; dread.dark = 0; dread.sil = 'none';
      }
    } else if (dread.phase === 'dark') {
      dread.dark += dt;
      const T = dread.target;
      if (dread.sil === 'none' && dread.dark > 0.8 && camera && Math.hypot(T.x - p.x, T.z - p.z) > 5) {
        v3.set(T.x, 1.0, T.z).project(camera);
        if (v3.z < 1 && Math.abs(v3.x) < 0.75 && Math.abs(v3.y) < 0.9) {
          dread.sil = 'on'; dread.silT = 0;
          sil.position.set(T.x, floorAt(T.x, T.z, 0), T.z);
          sil.rotation.y = Math.atan2(p.x - T.x, p.z - T.z);
          sil.visible = true;
          events.push({ type: 'silhouette' });
        }
      } else if (dread.sil === 'on') {
        dread.silT += dt;
        if (dread.silT > 1.5) {
          startSeq(dread.list[dread.list.length - 1], FLASH, 'off');
          sil.visible = false;
          dread.sil = 'gone';
        }
      }
      if (dread.dark > 6 && dread.sil !== 'on') { dread.phase = 'relight'; dread.i = dread.list.length - 1; dread.next = dread.t + 0.2; }
    } else if (dread.phase === 'relight') {
      if (dread.i >= 0 && dread.t >= dread.next) {
        const L = dread.list[dread.i--];
        startSeq(L, ON, L.orig.mode);
        events.push({ type: 'lampOn', x: L.x, z: L.z });
        dread.next = dread.t + 0.4 + 0.35 * rand();
      }
      if (dread.i < 0) { dread.phase = 'idle'; dread.cool = 75; dread.room = null; }
    }
  }

  // The stretch: past its middle the corridor quietly hands you back a few metres.
  function updateSeam(p, rm) {
    const st = rm && rm.stretch;
    if (!st) { seam = null; return; }
    const u = st.axis === 'x' ? p.x : p.z;
    if (!seam || seam.rm !== rm) { seam = { rm, u, f: 0, b: 0 }; return; }
    if (seam.u < st.m && u >= st.m && seam.f < st.n) {
      seam.f++;
      events.push(st.axis === 'x' ? { type: 'shift', dx: -st.D, dz: 0 } : { type: 'shift', dx: 0, dz: -st.D });
      seam.u = u - st.D;
      return;
    }
    if (seam.u > st.m && u <= st.m && seam.b < st.n) {
      seam.b++;
      events.push(st.axis === 'x' ? { type: 'shift', dx: st.D, dz: 0 } : { type: 'shift', dx: 0, dz: st.D });
      seam.u = u + st.D;
      return;
    }
    seam.u = u;
  }

  // Doors that were there are not, and the other way round, when nobody is looking.
  function updateSeals(dt, p, camera) {
    if ((sealT -= dt) > 0 || !camera) return;
    sealT = 2;
    const pi = gen.ix(p.x), pj = gen.iz(p.z), cand = [];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const C = cell(pi + a, pj + b);
      if (C && C.state === 'live') for (const s of C.seals) cand.push(s);
    }
    if (!cand.length) return;
    const s = cand[Math.floor(rand() * cand.length)];
    const d = Math.hypot(s.x - p.x, s.z - p.z);
    if (d < 4 || d > 22) return;
    v3.set(s.x, 1.0, s.z).project(camera);
    if (v3.z < 1 && Math.abs(v3.x) < 1.25 && Math.abs(v3.y) < 1.25) return;
    s.tg.on = !s.tg.on;
    sealT = 40;
    events.push({ type: 'mutate', x: s.x, z: s.z, sealed: s.tg.on });
  }

  function update(dt, t, p, camera) {
    events.length = 0;
    stream(p.x, p.z, BUDGET_MS);
    const rm = roomAt(p.x, p.z);
    if (rm !== curRoom) {
      curRoom = rm;
      if (dread.phase === 'idle' && dread.cool <= 0 && t > 20 && eligible(rm) && rand() < 0.35) armDread(rm);
    }
    updateSeam(p, rm);
    updateDread(dt, p, rm, camera);
    updateSeals(dt, p, camera);
    if ((knockT -= dt) <= 0) {
      knockT = 35 + rand() * 55;
      events.push({ type: 'knock', x: p.x + Math.sin(p.yaw) * 5, z: p.z + Math.cos(p.yaw) * 5 });
    }
    refreshFog();
    updateLamps(dt, t, p);
    return events;
  }

  return {
    update, events, dread,
    debug: {
      dread: () => ({ phase: dread.phase, i: dread.i, n: dread.list.length, sil: dread.sil, cool: dread.cool, room: dread.room && dread.room.id }),
      forceDread: () => { const rm = curRoom; if (!eligible(rm)) return false; dread.cool = 0; armDread(rm); return true; },
    },
  };
}
