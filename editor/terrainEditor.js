// editor/terrainEditor.js
// Terrain editor panel — heightmap upload, height-scale slider, rebuild button.
// FIX: previously set config values but never called rebuildTerrain → mesh never changed.

import { getConfig } from '../config.js';
import { applyHeightmapFromDataUrl } from '../terrain/terrainMesh.js';

let _scene = null;
let _panel = null;
let _pendingDataUrl = null;   // holds chosen file's data URL until Apply is clicked

export function initTerrainEditor(scene) {
  _scene = scene;
}

export function buildTerrainEditorPanel(container) {
  if (_panel) return;

  _panel = document.createElement('div');
  _panel.style.cssText = 'padding:8px;color:#fff;font-size:13px;';

  // ── Height scale slider ──────────────────────────────────────────────────
  const cfg = getConfig();
  const currentScale = cfg.terrain?.heightScale ?? 50;

  _panel.innerHTML = `
    <div style="margin-bottom:8px;font-weight:bold;color:#adf">🏔 Terrain Editor</div>

    <label style="display:block;margin-bottom:4px">
      Height Scale: <span id="te-scale-val">${currentScale}</span>
      <input id="te-scale" type="range" min="1" max="400" value="${currentScale}"
             style="width:100%;margin-top:2px">
    </label>

    <label style="display:block;margin-bottom:8px;cursor:pointer">
      <span style="background:#334;padding:3px 8px;border-radius:3px;border:1px solid #556">
        📂 Choose Heightmap PNG
      </span>
      <input id="te-file" type="file" accept="image/png,image/jpeg" style="display:none">
    </label>

    <div id="te-preview-label" style="font-size:11px;color:#8b8;margin-bottom:6px"></div>

    <button id="te-apply" style="background:#3a5;color:#fff;border:none;padding:4px 12px;
      border-radius:3px;cursor:pointer;width:100%">
      Apply to Terrain
    </button>
    <div id="te-status" style="font-size:11px;color:#fa8;margin-top:4px"></div>
  `;

  container.appendChild(_panel);

  // Scale slider — live preview of value
  const scaleSlider = _panel.querySelector('#te-scale');
  const scaleVal    = _panel.querySelector('#te-scale-val');
  scaleSlider.addEventListener('input', () => {
    scaleVal.textContent = scaleSlider.value;
  });

  // File picker → read as data URL, store for apply
  const fileInput    = _panel.querySelector('#te-file');
  const previewLabel = _panel.querySelector('#te-preview-label');
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      _pendingDataUrl = e.target.result;
      previewLabel.textContent = `✔ ${file.name} ready — click Apply`;
      previewLabel.style.color = '#8f8';
    };
    reader.onerror = () => {
      previewLabel.textContent = '✘ File read error';
      previewLabel.style.color = '#f88';
    };
    reader.readAsDataURL(file);
  });

  // Apply button — THIS is the missing link that was never called before
  const applyBtn = _panel.querySelector('#te-apply');
  const statusEl = _panel.querySelector('#te-status');
  applyBtn.addEventListener('click', async () => {
    if (!_scene) {
      statusEl.textContent = 'Scene not ready.';
      return;
    }
    const scale = parseInt(scaleSlider.value, 10);

    if (!_pendingDataUrl) {
      // No new file — just update height scale on current config and rebuild
      const cfg = getConfig();
      if (!cfg.terrain) cfg.terrain = {};
      cfg.terrain.heightScale = scale;
      // If there's already a heightmap url in config, rebuild with new scale
      if (cfg.terrain.heightmapUrl) {
        statusEl.textContent = 'Rescaling…';
        applyBtn.disabled = true;
        try {
          await applyHeightmapFromDataUrl(_scene, cfg.terrain.heightmapUrl, scale);
          statusEl.textContent = `✔ Scale updated to ${scale}`;
        } catch(e) {
          statusEl.textContent = '✘ Rebuild failed: ' + e.message;
        }
        applyBtn.disabled = false;
      } else {
        statusEl.textContent = 'No heightmap loaded yet — choose a PNG first.';
      }
      return;
    }

    statusEl.textContent = 'Building terrain…';
    applyBtn.disabled = true;
    try {
      await applyHeightmapFromDataUrl(_scene, _pendingDataUrl, scale);
      statusEl.textContent = `✔ Terrain updated (scale ${scale})`;
      previewLabel.textContent = '';
      _pendingDataUrl = null;
    } catch (e) {
      console.error('[terrainEditor] apply failed:', e);
      statusEl.textContent = '✘ Failed: ' + e.message;
    }
    applyBtn.disabled = false;
  });
}