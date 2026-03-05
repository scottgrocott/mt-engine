// terrain/terrainMesh.js
// Manually applies heightmap pixel data to vertex positions.
// Avoids CreateGroundFromHeightMap entirely — that API's internal image
// loader silently rejects data URLs in some Babylon builds.

import { getConfig } from '../config.js';

let _mesh = null;
let _groundMaterial = null;

// ── Image → pixel data ───────────────────────────────────────────────────────

function _loadPixels(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width  = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      resolve(ctx.getImageData(0, 0, canvas.width, canvas.height));
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

// ── Apply pixel data to an existing updatable GroundMesh ────────────────────

function _applyHeightData(mesh, imgData, sizeX, sizeZ, subdiv, heightScale) {
  const positions = mesh.getVerticesData(BABYLON.VertexBuffer.PositionKind);
  if (!positions) { console.warn('[terrain] No position data on mesh'); return; }

  const iw = imgData.width;
  const ih = imgData.height;

  // Ground mesh vertices are laid out in a (subdiv+1) x (subdiv+1) grid
  const verts = subdiv + 1;

  for (let row = 0; row < verts; row++) {
    for (let col = 0; col < verts; col++) {
      // UV in [0,1]
      const u = col / subdiv;
      const v = row / subdiv;

      // Sample pixel (nearest neighbour)
      const px = Math.min(Math.floor(u * iw), iw - 1);
      const py = Math.min(Math.floor(v * ih), ih - 1);
      const idx = (py * iw + px) * 4;
      const grey = imgData.data[idx] / 255;   // red channel
      const h = grey * heightScale;

      // Vertex index in the flat positions array
      const vi = (row * verts + col) * 3;
      positions[vi + 1] = h;   // Y component
    }
  }

  mesh.updateVerticesData(BABYLON.VertexBuffer.PositionKind, positions);
  mesh.refreshBoundingInfo();
  console.log('[terrain] Vertex heights applied, scale:', heightScale);
}

// ── Public API ───────────────────────────────────────────────────────────────

export async function buildTerrain(scene, cfg) {
  cfg = cfg || getConfig();
  const t           = cfg.terrain    || {};
  const sizeX       = t.sizeX        ?? 512;
  const sizeZ       = t.sizeZ        ?? 512;
  const subdiv      = t.subdivisions ?? 128;
  const heightScale = t.heightScale  ?? 50;
  const heightmapUrl = t.heightmapUrl || null;

  if (_mesh) {
    _mesh.dispose();
    _mesh = null;
  }

  // Always build a flat updatable ground first
  _mesh = BABYLON.MeshBuilder.CreateGround('terrain', {
    width: sizeX, height: sizeZ,
    subdivisions: subdiv,
    updatable: true,
  }, scene);
  console.log('[terrain] Ground mesh created', sizeX, 'x', sizeZ);

  // If we have a heightmap, load pixels and push into vertices
  if (heightmapUrl) {
    try {
      const imgData = await _loadPixels(heightmapUrl);
      _applyHeightData(_mesh, imgData, sizeX, sizeZ, subdiv, heightScale);
    } catch (e) {
      console.warn('[terrain] Heightmap pixel load failed:', e);
    }
  }

  _applyMaterial(scene, _mesh);
  return _mesh;
}

function _applyMaterial(scene, mesh) {
  if (!_groundMaterial) {
    _groundMaterial = new BABYLON.StandardMaterial('terrainMat', scene);
    _groundMaterial.diffuseColor  = new BABYLON.Color3(0.3, 0.5, 0.2);
    _groundMaterial.specularColor = new BABYLON.Color3(0, 0, 0);
  }
  mesh.material        = _groundMaterial;
  mesh.receiveShadows  = true;
  mesh.checkCollisions = true;
}

export function getTerrainMesh() { return _mesh; }

export async function applyHeightmapFromDataUrl(scene, dataUrl, heightScale) {
  const cfg = getConfig();
  if (!cfg.terrain) cfg.terrain = {};
  cfg.terrain.heightmapUrl = dataUrl;
  if (heightScale != null) cfg.terrain.heightScale = heightScale;
  console.log('[terrain] Applying heightmap dataUrl, scale:', cfg.terrain.heightScale);
  await buildTerrain(scene, cfg);
}