// The /?lab building: endless and generated (lab/planner/gen.js), streamed in cells around the walker.
// Geometry is boxes meshed into per-(room, texture, 10 m tile) buffers. Light is baked per vertex
// per lamp (direct + one floor bounce, occluded by the same boxes, plus contact AO) into 24
// channels per mesh; three uniforms per channel carry each lamp's live level x tint, so
// circuits, dying rooms and every flicker are exact without real-time lights.
// Bakes run as time-sliced jobs nearest-first; a cell that falls far enough behind is forgotten
// and comes back as something else.
import { createGen } from '../planner/gen.js';
import { createCellStore } from './01-cell-store.js';
import { createMaterials } from './02-materials.js';
import { createBake } from './04-bake.js';
import { createStreaming } from './05-streaming.js';
import { createQueries } from './06-queries.js';
import { createLamps } from './07-lamps.js';
import { createSoundField } from './08-sound.js';
import { createSilhouette, createEvents } from './09-events.js';
import { createLandmarks } from './10-landmarks.js';
import { createDiagnostics } from './11-diagnostics.js';

export async function buildWorld({ THREE, scene, seed = 19961123 }) {
  seed >>>= 0;
  const gen = createGen(seed);
  const W = {
    THREE, scene, seed, gen, NSEED: seed % 9973,
    cells: new Map(), epochs: new Map(), toggles: new Map(), now: () => performance.now(),
  };
  Object.assign(W, createMaterials(W), createCellStore(W));
  W.sil = createSilhouette(W);
  Object.assign(W, createQueries(W));
  Object.assign(W, createBake(W));
  const streaming = createStreaming(W);
  W.stream = streaming.stream;
  Object.assign(W, createLamps(W));
  const soundField = createSoundField(W);
  const E = createEvents(W);
  const { update, events } = E;
  const { ensure, move, floorAt, headroomAt, prepare, rayDistance } = W;

  // ---- start -------------------------------------------------------------------------------
  const P0 = ensure(0, 0).P;
  const spawn = { x: P0.spawn.x, z: P0.spawn.z, yaw: P0.spawn.yaw };
  streaming.prime(spawn);
  update(0, 0, { x: spawn.x, z: spawn.z, yaw: spawn.yaw, pitch: 0 }, null);
  events.length = 0;

  const landmarks = createLandmarks(W, spawn);
  const { describe, debug } = createDiagnostics(W, streaming, E, spawn, landmarks);
  return {
    spawn, move, floorAt, headroomAt, prepare, rayDistance, update, soundField, describe,
    debug,
  };
}
