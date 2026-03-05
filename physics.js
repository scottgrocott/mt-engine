// physics.js — Rapier physics world, fixed-step, sync, query
import * as RAPIER_MODULE from 'https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-compat@0.19.3/+esm';

// Make RAPIER globally accessible so enemies/weapons/shelters can use it without importing
window.RAPIER = RAPIER_MODULE;

export let physicsWorld   = null;
export let physicsReady   = false;

// Mesh set for raycasting (with push/includes proxy)
const _raycastMeshSet = new Set();
export const raycastMeshes = {
  add(m)      { _raycastMeshSet.add(m); },
  push(m)     { _raycastMeshSet.add(m); },
  delete(m)   { _raycastMeshSet.delete(m); },
  includes(m) { return _raycastMeshSet.has(m); },
  has(m)      { return _raycastMeshSet.has(m); },
  forEach(fn) { _raycastMeshSet.forEach(fn); },
  get size()  { return _raycastMeshSet.size; },
  [Symbol.iterator]() { return _raycastMeshSet[Symbol.iterator](); },
};

// Position cache — filled by syncPhysicsReads each frame
export const physCache = new Map();

// Query results for wall-avoidance
export const rayQueryResults = [];

// Fixed timestep accumulator
const FIXED_DT   = 1 / 60;
let   _accumulator = 0;

export async function initPhysics() {
  // RAPIER_MODULE is the ESM import — rapier3d-compat needs an async init()
  await RAPIER_MODULE.init();
  const gravity = { x: 0.0, y: -20.0, z: 0.0 };
  physicsWorld = new RAPIER_MODULE.World(gravity);
  physicsReady = true;
  console.log('[physics] Rapier world ready');
}

export function resetPhysics() {
  if (physicsWorld) {
    try { physicsWorld.free(); } catch(e) {}
    physicsWorld = null;
  }
  physicsReady = false;
  physCache.clear();
  _accumulator = 0;
}

export function stepPhysics(dt) {
  if (!physicsReady || !physicsWorld) return;
  _accumulator += dt;
  while (_accumulator >= FIXED_DT) {
    physicsWorld.step();
    _accumulator -= FIXED_DT;
  }
}

export function syncPhysicsReads() {
  if (!physicsReady || !physicsWorld) return;
  physicsWorld.bodies.forEach(body => {
    const t = body.translation();
    physCache.set(body.handle, { x: t.x, y: t.y, z: t.z });
  });
}

// Wall-avoidance raycasts — 8 directions around an entity
export function queryPhysics(origin, radius) {
  if (!physicsReady) return [];
  const results = [];
  const dirs = [
    {x:1,y:0,z:0},{x:-1,y:0,z:0},{x:0,y:0,z:1},{x:0,y:0,z:-1},
    {x:0.707,y:0,z:0.707},{x:-0.707,y:0,z:0.707},
    {x:0.707,y:0,z:-0.707},{x:-0.707,y:0,z:-0.707},
  ];
  const ray = new RAPIER_MODULE.Ray(origin, {x:1,y:0,z:0});
  for (const d of dirs) {
    ray.origin = origin;
    ray.dir    = d;
    const hit = physicsWorld.castRay(ray, radius * 3, true);
    if (hit) results.push({ dir: d, toi: hit.timeOfImpact });
  }
  return results;
}

// NaN guard helper — use before every setTranslation
export function safeVec3(x, y, z, label) {
  const px = +x, py = +y, pz = +z;
  if (isNaN(px) || isNaN(py) || isNaN(pz)) {
    console.error(`[physics] NaN position at: ${label}`, x, y, z);
    return null;
  }
  return { x: px, y: py, z: pz };
}