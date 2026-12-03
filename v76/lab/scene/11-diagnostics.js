// Diagnostics: describes the current scene and assembles its debug-only inspection API.
import { hashInt } from '../planner/gen.js';

export function createDiagnostics({ seed, gen, cells, surfaces, lit, toggles, cell, roomAt, siteInfo, regionOf }, streaming, E, spawn, landmarks) {
  const { stream, streamStats } = streaming;
  const { dread } = E;

  // ---- describe ----------------------------------------------------------------------------
  function describe() {
    let boxes = 0, lamps = 0, meshes = 0, verts = 0, live = 0;
    const viewpoints = [];
    for (const C of cells.values()) {
      boxes += C.boxes.length; lamps += C.lamps.length;
      if (C.state === 'live') { live++; meshes += C.meshes.length + (C.panel ? 1 : 0); verts += C.verts; }
      if (C.state !== 'live') continue;
      for (const rm of C.rooms) {
        const longX = rm.x1 - rm.x0 >= rm.z1 - rm.z0, at = siteInfo(C.i, C.j, rm);
        viewpoints.push({
          name: `${C.key} ${at.zone} ${at.role} ${rm.cellType}/${rm.kind}${rm.prog ? ' ' + rm.prog : ''}${rm.odd ? ' [' + rm.odd + ']' : ''}`,
          x: longX ? rm.x0 + 0.8 : (rm.x0 + rm.x1) / 2, z: longX ? (rm.z0 + rm.z1) / 2 : rm.z0 + 0.8, yaw: longX ? -90 : 180,
          y: at.y0, ...at,
        });
      }
    }
    return {
      seed, spawn, dread: dread.phase,
      stats: { cells: cells.size, live, boxes, lamps, meshes, verts, textures: surfaces.size(), bakeMs: Math.round(streaming.bakeMsTotal), ...streamStats },
      viewpoints,
    };
  }

  return {
    describe,
    debug: {
      regionOf, gen,
      dread: E.debug.dread,
      forceDread: E.debug.forceDread,
      cells: () => [...cells.values()].map((C) => ({ key: C.key, epoch: C.epoch, type: C.P.type, state: C.state, rooms: C.rooms.length, boxes: C.boxes.length, lamps: C.lamps.length, verts: C.verts, layoutMs: Math.round(C.layoutMs) })),
      raw: (i, j) => cell(i, j),
      get lamps() { return lit; },
      seals: () => [...toggles.values()].filter((t) => t.on).map((t) => t.key),
      bakeAround: (x, z) => stream(x, z, Infinity),
      room: roomAt,
      hash: hashInt,
      landmarks,
    },
  };
}
