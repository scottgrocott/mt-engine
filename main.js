// main.js — boot sequence, render loop, config switch orchestration

import { engine, scene } from './core.js';
import { CONFIG, setConfig } from './config.js';
import { setLookCamera } from './look.js';
import {
  registerShootCallback,
  registerFreeCamCallback,
  registerSpawnEnemyCallback,
  setFreeCamActive,
} from './input.js';
import { tickInputGuard, suspendMouse, resumeMouse } from './inputGuard.js';
import { initPhysics, resetPhysics, stepPhysics, syncPhysicsReads, physicsReady, addTerrainCollider } from './physics.js';
import { initPlayer, tickPlayer, toggleFreeCam, player, playerRig } from './player.js';
import { initCockpit, tickCockpit, disposeCockpit } from './cockpit.js';
import { tickHUD, hudSetStatus } from './hud.js';
import { initLadders, tickLadders, clearLadders } from './ladders.js';
import { initMinimap, tickMinimap } from './minimap.js';
import { loadHeightmap } from './terrain/heightmap.js';
import { buildTerrain, getTerrainMesh, getTerrainHeightAt, getTerrainPixelData } from './terrain/terrainMesh.js';
import { buildTerrainMaterial, applyTerrainMaterial } from './terrain/terrainMaterial.js';
import { computeTerrainBounds } from './terrain/terrainBounds.js';
import { scanFlatAreas } from './flatnav.js';
import { scatterProps, clearScatter } from './scatter.js';
import { loadBuildings, clearBuildings } from './buildings.js';
import { clearStructures, tickStructures } from './structures.js';
import { dropOnStart } from './spawn.js';
import { initWeapon, shootBullet, tickBullets, clearBullets } from './weapons/basicGun.js';
import { tickYUKA, setPlayerRigRef } from './enemies/enemyBase.js';
import { clearEnemies } from './enemies/enemyRegistry.js';
import { spawnDrones, tickDrones } from './enemies/drones.js';
import { spawnCars, tickCars } from './enemies/cars.js';
import { spawnForklifts, tickForklifts } from './enemies/forklifts.js';
import { tickExplosions } from './explosions.js';
import { clearShelters, tickShelters } from './shelters/shelters.js';
import { initAudio } from './audio.js';
import { initSoundtrack, tickSoundtrack, disposeSoundtrack } from './soundtrack.js';
import { pollGamepad, releaseGamepadAxes, registerGamepadShootCallback, registerGamepadFreeCamCallback, registerGamepadSpawnEnemyCallback } from './gamepad.js';
import { initEditor, tickEditor, onFreeCamEnter, onFreeCamExit, initEditorScene } from './editor/editor.js';
import { camera } from './core.js';
import { initSky } from './sky.js';

const DEFAULT_CONFIG = 'assets/configs/test.json';

// Wait for YUKA CDN global (classic script, may lag behind ES module execution)
function _waitForYuka(timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (window.YUKA) { resolve(); return; }
    console.log('[main] Waiting for YUKA CDN...');
    const start = Date.now();
    const iv = setInterval(() => {
      if (window.YUKA) { clearInterval(iv); console.log('[main] YUKA ready'); resolve(); return; }
      if (Date.now() - start > timeoutMs) {
        clearInterval(iv);
        reject(new Error('YUKA CDN failed to load'));
      }
    }, 50);
  });
}

let _loading = false;
let _audioStarted = false;

// ---- Loading Screen ----
function setLoadStatus(msg, pct) {
  const el  = document.getElementById('load-status');
  const bar = document.getElementById('loading-bar');
  if (el)  el.textContent = msg.toUpperCase();
  if (bar) bar.style.width = (pct || 0) + '%';
}

function hideLoadingScreen() {
  const ls = document.getElementById('loading-screen');
  if (ls) {
    ls.style.opacity = '0';
    ls.style.transition = 'opacity 0.6s';
    setTimeout(() => { ls.style.display = 'none'; }, 600);
  }
}

// ---- Boot ----
async function boot() {
  initSky();
  setLoadStatus('Setting up look & camera', 5);
  setLookCamera(camera);

  setLoadStatus('Registering callbacks', 10);
  registerShootCallback(_shoot);
  registerFreeCamCallback(_freecam);
  registerSpawnEnemyCallback(_spawnEnemy);
  registerGamepadShootCallback(_shoot);
  registerGamepadFreeCamCallback(_freecam);
  registerGamepadSpawnEnemyCallback(_spawnEnemy);

  setLoadStatus('Loading config...', 15);
  await loadGameConfig(DEFAULT_CONFIG);

  // Wire top-bar
  document.getElementById('config-select').addEventListener('change', async (e) => {
    await loadGameConfig(e.target.value);
  });
  document.getElementById('btn-editor').addEventListener('click', _freecam);
  document.getElementById('btn-audio').addEventListener('click', async () => {
    await _startAudio();
    hudSetStatus('🔊 Audio ON');
  });
  document.getElementById('btn-save').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(CONFIG, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (CONFIG.meta?.id || 'config') + '.json';
    a.click();
  });

  // Init editor (no-op on non-localhost)
  initEditor(() => playerRig ? {
    x: +playerRig.position.x, y: +playerRig.position.y, z: +playerRig.position.z
  } : { x:0, y:0, z:0 });
  initEditorScene(scene);

  // Start audio on first user gesture
  const _onGesture = async () => {
    if (!_audioStarted) { await _startAudio(); }
    document.removeEventListener('click', _onGesture);
    document.removeEventListener('keydown', _onGesture);
  };
  document.addEventListener('click', _onGesture);
  document.addEventListener('keydown', _onGesture);

  // Start render loop
  let _lastTime = performance.now();
  engine.runRenderLoop(() => {
    const now = performance.now();
    const dt  = Math.min((now - _lastTime) / 1000, 0.05);
    _lastTime = now;

    tickInputGuard();
    stepPhysics(dt);
    syncPhysicsReads();
    pollGamepad(dt);
    tickPlayer(dt);
    tickLadders(dt);
    tickYUKA();          // drives YUKA EntityManager — must be every frame
    tickDrones(dt);
    tickCars(dt);
    tickForklifts(dt);
    tickBullets(dt);
    tickExplosions(dt);
    tickSoundtrack();
    tickShelters(dt);
    tickStructures(dt);
    tickCockpit(dt);
    tickMinimap();
    tickHUD();
    tickEditor();
    releaseGamepadAxes();
    scene.render();
  });
}

// ---- Config Load ----
async function loadGameConfig(url) {
  if (_loading) return;
  _loading = true;
  setLoadStatus('Tearing down scene...', 10);

  // Full teardown
  clearEnemies();
  clearBullets();
  clearShelters();
  clearStructures();
  clearBuildings();
  clearScatter();
  clearLadders();
  disposeSoundtrack();
  disposeCockpit();

  // Dispose old terrain mesh
  const oldMesh = getTerrainMesh();
  if (oldMesh) { try { oldMesh.dispose(); } catch(e) {} }

  resetPhysics();

  // Fetch config JSON
  setLoadStatus('Fetching ' + url, 20);
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const json = await resp.json();
    setConfig(json);
  } catch(e) {
    console.error('[main] Failed to load config:', url, e);
    hudSetStatus('Config load failed: ' + url);
    _loading = false;
    return;
  }

  setLoadStatus('Initializing physics', 30);
  await initPhysics();

  setLoadStatus('Building terrain', 45);
  await loadHeightmap(CONFIG.terrain.heightmap, CONFIG.terrain.size, CONFIG.terrain.heightScale);
  await buildTerrain(scene, CONFIG);
  const terrainMesh = getTerrainMesh();
  const mat = buildTerrainMaterial(CONFIG.terrain);
  if (terrainMesh) applyTerrainMaterial([terrainMesh]);

  // Build Rapier heightfield collider so player walks on terrain surface
  const _pixelData = getTerrainPixelData();
  if (_pixelData) {
    const t = CONFIG.terrain || {};
    addTerrainCollider(_pixelData, t.sizeX ?? 512, t.sizeZ ?? 512,
                       t.heightScale ?? 50, 64);
  }

  setLoadStatus('Scanning navigation', 55);
  scanFlatAreas();

  setLoadStatus('Loading buildings & structures', 60);
  await loadBuildings();

  setLoadStatus('Spawning player', 70);
  initPlayer();
  dropOnStart();
  initLadders();
  initCockpit();
  initWeapon(CONFIG.weapons?.[0]);

  // Give enemy tick functions a reference to the player rig
  setPlayerRigRef(playerRig);

  setLoadStatus('Scattering environment', 80);
  scatterProps();

  const bounds = computeTerrainBounds(CONFIG.terrain);
  initMinimap(bounds);

  setLoadStatus('Spawning enemies', 88);
  await _waitForYuka();
  _spawnEnemiesFromConfig();

  setLoadStatus('Ready!', 100);
  hideLoadingScreen();
  hudSetStatus(`${CONFIG.meta?.title || 'Game'} loaded`);
  _loading = false;
}

function _spawnEnemiesFromConfig() {
  const defs = CONFIG.enemies || [];
  for (const def of defs) {
    if (def.type === 'drone')         spawnDrones(def);
    else if (def.type === 'car')      spawnCars(def);
    else if (def.type === 'forklift') spawnForklifts(def);
  }
}

// ---- Callbacks ----
function _shoot() {
  shootBullet();
}

function _freecam() {
  const isFree = toggleFreeCam();
  setFreeCamActive(isFree);
  if (isFree) {
    onFreeCamEnter();
    hudSetStatus('🎥 FREECAM  |  shoot: click  |  F: exit');
  } else {
    onFreeCamExit();
    resumeMouse();
    const canvas = document.getElementById('renderCanvas');
    canvas.requestPointerLock();
    hudSetStatus('▶ WALK MODE');
  }
}

function _spawnEnemy() {
  if (!CONFIG.enemies?.length) {
    hudSetStatus('No enemies in config');
    return;
  }
  const def = CONFIG.enemies[Math.floor(Math.random() * CONFIG.enemies.length)];
  if (def.type === 'drone')         spawnDrones({ ...def, maxCount: 1 });
  else if (def.type === 'car')      spawnCars({ ...def, maxCount: 1 });
  else if (def.type === 'forklift') spawnForklifts({ ...def, maxCount: 1 });
  hudSetStatus('Enemy spawned');
}

async function _startAudio() {
  if (_audioStarted) return;
  _audioStarted = true;
  await initAudio();
  initSoundtrack();
}

// Kick off
boot();