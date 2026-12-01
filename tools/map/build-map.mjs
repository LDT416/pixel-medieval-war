#!/usr/bin/env node
/**
 * ART-01 欧洲战略地图离线生成脚本（确定性、两次输出逐字节一致）
 * 投影：Bonne 投影（geoBonne，标准纬线 45°N，中央经线 15.5°E）
 * 范围：西经 11° 到东经 42°，北纬 35° 到 61°
 * 输出：public/campaign/map/L1_sea.webp, L2_land_relief.webp, L3_water.webp,
 *       L4_graticule.webp, ch1_detail.webp, projection.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { geoGraticule } from 'd3-geo';
import { geoBonne } from 'd3-geo-projection';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.join(__dirname, 'data');
const OUT_DIR = path.join(ROOT, 'public', 'campaign', 'map');
const ART_DIR = path.join(ROOT, 'public', 'campaign', 'art');
const SHOTS_DIR = path.join(ROOT, 'docs', 'shots', 'ART-01');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SHOTS_DIR, { recursive: true });

const WIDTH = 4096;
const HEIGHT = 2560;
const FRAME_PAD = 44; // Outer antique border frame width

const PARALLEL = 45;
const CENTRAL_LON = 15.5;
const LON_MIN = -11;
const LON_MAX = 42;
const LAT_MIN = 35;
const LAT_MAX = 61;

// Build MultiPoint covering exact [-11..42, 35..61] so d3 fitExtent frames Europe tightly
function makeBBoxGeoJSON(lon0, lon1, lat0, lat1) {
  const pts = [];
  for (let lon = lon0; lon <= lon1; lon += 1) {
    pts.push([lon, lat0]);
    pts.push([lon, lat1]);
  }
  for (let lat = lat0; lat <= lat1; lat += 1) {
    pts.push([lon0, lat]);
    pts.push([lon1, lat]);
  }
  return { type: 'MultiPoint', coordinates: pts };
}

const bboxFeature = makeBBoxGeoJSON(LON_MIN, LON_MAX, LAT_MIN, LAT_MAX);
const proj = geoBonne().parallel(PARALLEL).rotate([-CENTRAL_LON, 0]);
proj.fitExtent(
  [
    [FRAME_PAD + 16, FRAME_PAD + 16],
    [WIDTH - FRAME_PAD - 16, HEIGHT - FRAME_PAD - 16],
  ],
  bboxFeature,
);

// Round scale/translate for bit-identical determinism
const SCALE = Math.round(proj.scale() * 1000) / 1000;
const TRANSLATE = proj.translate().map(v => Math.round(v * 1000) / 1000);
proj.scale(SCALE).translate(TRANSLATE);

// Chapter 1 Belgium detail bounds (exact sub-rect inside main Bonne projection pixel space!)
const CH1_LON_MIN = 1.6;
const CH1_LON_MAX = 6.9;
const CH1_LAT_MIN = 49.35;
const CH1_LAT_MAX = 51.65;

const ch1Corners = [
  proj([CH1_LON_MIN, CH1_LAT_MAX]),
  proj([CH1_LON_MAX, CH1_LAT_MAX]),
  proj([CH1_LON_MAX, CH1_LAT_MIN]),
  proj([CH1_LON_MIN, CH1_LAT_MIN]),
];
const rawX0 = Math.min(...ch1Corners.map(p => p[0]));
const rawX1 = Math.max(...ch1Corners.map(p => p[0]));
const rawY0 = Math.min(...ch1Corners.map(p => p[1]));
const rawY1 = Math.max(...ch1Corners.map(p => p[1]));
// Expand to exact 16:10 (4096:2560) aspect ratio around center so detail overlay maps 1:1 with zero stretch
const cx = (rawX0 + rawX1) / 2;
const cy = (rawY0 + rawY1) / 2;
let rectW = (rawX1 - rawX0) * 1.15;
let rectH = (rawY1 - rawY0) * 1.15;
const targetAspect = WIDTH / HEIGHT;
if (rectW / rectH < targetAspect) rectW = rectH * targetAspect;
else rectH = rectW / targetAspect;

const ch1Rect = {
  x: Math.round((cx - rectW / 2) * 100) / 100,
  y: Math.round((cy - rectH / 2) * 100) / 100,
  width: Math.round(rectW * 100) / 100,
  height: Math.round(rectH * 100) / 100,
};

const ch1Zoom = WIDTH / ch1Rect.width;
const ch1Proj = geoBonne()
  .parallel(PARALLEL)
  .rotate([-CENTRAL_LON, 0])
  .scale(SCALE * ch1Zoom)
  .translate([(TRANSLATE[0] - ch1Rect.x) * ch1Zoom, (TRANSLATE[1] - ch1Rect.y) * ch1Zoom]);

// Project GeoJSON geometries into compact integer/tenth-pixel polylines for deterministic rasterization
function roundPt(p) {
  return [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
}

function projectRing(ring, projection) {
  const out = [];
  for (const coord of ring) {
    const p = projection(coord);
    if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) out.push(roundPt(p));
  }
  return out;
}

function inCanvasBounds(pts, pad = 200) {
  for (const [x, y] of pts) {
    if (x >= -pad && x <= WIDTH + pad && y >= -pad && y <= HEIGHT + pad) return true;
  }
  return false;
}

function projectPolygons(geojson, projection) {
  const polys = [];
  for (const f of geojson.features) {
    const g = f.geometry;
    if (!g) continue;
    const rank = f.properties?.scalerank ?? 5;
    if (g.type === 'Polygon') {
      const rings = g.coordinates.map(r => projectRing(r, projection)).filter(r => r.length >= 3);
      if (rings.length && inCanvasBounds(rings[0])) polys.push({ rings, rank });
    } else if (g.type === 'MultiPolygon') {
      for (const poly of g.coordinates) {
        const rings = poly.map(r => projectRing(r, projection)).filter(r => r.length >= 3);
        if (rings.length && inCanvasBounds(rings[0])) polys.push({ rings, rank });
      }
    }
  }
  return polys;
}

function projectLines(geojson, projection) {
  const lines = [];
  for (const f of geojson.features) {
    const g = f.geometry;
    if (!g) continue;
    const rank = f.properties?.scalerank ?? 5;
    const weight = f.properties?.strokeweig ?? 0.4;
    if (g.type === 'LineString') {
      const pts = projectRing(g.coordinates, projection);
      if (pts.length >= 2 && inCanvasBounds(pts)) lines.push({ pts, rank, weight });
    } else if (g.type === 'MultiLineString') {
      for (const ls of g.coordinates) {
        const pts = projectRing(ls, projection);
        if (pts.length >= 2 && inCanvasBounds(pts)) lines.push({ pts, rank, weight });
      }
    }
  }
  return lines;
}

function buildGraticuleLines(projection, stepLon, stepLat, lonMin, lonMax, latMin, latMax) {
  const grat = geoGraticule()
    .step([stepLon, stepLat])
    .extent([[lonMin, latMin], [lonMax, latMax]])
    .precision(0.25);
  const ml = grat();
  return ml.coordinates
    .map(coords => projectRing(coords, projection))
    .filter(pts => pts.length >= 2 && inCanvasBounds(pts));
}

// Compute frame tick crossings every 5 deg along the outer frame border
function buildFrameTicks(projection) {
  const topTicks = [];
  const bottomTicks = [];
  const leftTicks = [];
  const rightTicks = [];
  for (let lon = -15; lon <= 45; lon += 5) {
    const pTop = projection([lon, LAT_MAX]);
    const pBot = projection([lon, LAT_MIN]);
    if (pTop && pTop[0] >= FRAME_PAD && pTop[0] <= WIDTH - FRAME_PAD) topTicks.push(Math.round(pTop[0]));
    if (pBot && pBot[0] >= FRAME_PAD && pBot[0] <= WIDTH - FRAME_PAD) bottomTicks.push(Math.round(pBot[0]));
  }
  for (let lat = 35; lat <= 60; lat += 5) {
    const pL = projection([LON_MIN, lat]);
    const pR = projection([LON_MAX, lat]);
    if (pL && pL[1] >= FRAME_PAD && pL[1] <= HEIGHT - FRAME_PAD) leftTicks.push(Math.round(pL[1]));
    if (pR && pR[1] >= FRAME_PAD && pR[1] <= HEIGHT - FRAME_PAD) rightTicks.push(Math.round(pR[1]));
  }
  return { topTicks, bottomTicks, leftTicks, rightTicks };
}

console.log('[build-map] Loading clipped Natural Earth 1:10m Europe datasets...');
const landGeo = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ne_10m_land_eu.geojson'), 'utf-8'));
const coastGeo = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ne_10m_coastline_eu.geojson'), 'utf-8'));
const riversGeo = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ne_10m_rivers_eu.geojson'), 'utf-8'));
const lakesGeo = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ne_10m_lakes_eu.geojson'), 'utf-8'));
const reliefMeta = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ne_50m_relief_eu.json'), 'utf-8'));

// Write projection.json for frontend runtime alignment
const projectionSpec = {
  projection: 'geoBonne',
  parallel: PARALLEL,
  rotate: [-CENTRAL_LON, 0],
  scale: SCALE,
  translate: TRANSLATE,
  width: WIDTH,
  height: HEIGHT,
  framePad: FRAME_PAD,
  bounds: { lonMin: LON_MIN, lonMax: LON_MAX, latMin: LAT_MIN, latMax: LAT_MAX },
  ch1Detail: {
    width: WIDTH,
    height: HEIGHT,
    rect: ch1Rect,
    zoom: Math.round(ch1Zoom * 10000) / 10000,
    bounds: { lonMin: CH1_LON_MIN, lonMax: CH1_LON_MAX, latMin: CH1_LAT_MIN, latMax: CH1_LAT_MAX },
  },
};
fs.writeFileSync(
  path.join(OUT_DIR, 'projection.json'),
  JSON.stringify(projectionSpec, null, 2) + '\n',
  'utf-8',
);

// Precompute exact inverse projection grid via d3-geo-projection so relief aligns to <0.1px
function buildInverseGrid(projection, gw, gh) {
  const lons = new Array(gw * gh);
  const lats = new Array(gw * gh);
  for (let j = 0; j < gh; j++) {
    const py = (j / (gh - 1)) * HEIGHT;
    for (let i = 0; i < gw; i++) {
      const px = (i / (gw - 1)) * WIDTH;
      const inv = projection.invert([px, py]);
      const idx = j * gw + i;
      if (inv && Number.isFinite(inv[0]) && Number.isFinite(inv[1])) {
        lons[idx] = Math.round(inv[0] * 10000) / 10000;
        lats[idx] = Math.round(inv[1] * 10000) / 10000;
      } else {
        lons[idx] = -999;
        lats[idx] = -999;
      }
    }
  }
  return { gw, gh, lons, lats };
}

// Build deterministic render payload for Python high-precision rasterizer
const payload = {
  width: WIDTH,
  height: HEIGHT,
  framePad: FRAME_PAD,
  outDir: OUT_DIR,
  shotsDir: SHOTS_DIR,
  reliefPath: path.join(DATA_DIR, 'ne_50m_relief_eu.png'),
  reliefMeta,
  hatchPath: path.join(ART_DIR, 'relief_hatch_tile.webp'),
  main: {
    invGrid: buildInverseGrid(proj, 256, 160),
    land: projectPolygons(landGeo, proj),
    coastline: projectLines(coastGeo, proj),
    rivers: projectLines(riversGeo, proj),
    lakes: projectPolygons(lakesGeo, proj),
    graticule: buildGraticuleLines(proj, 5, 5, -20, 50, 30, 65),
    ticks: buildFrameTicks(proj),
  },
  ch1: {
    invGrid: buildInverseGrid(ch1Proj, 128, 80),
    land: projectPolygons(landGeo, ch1Proj),
    coastline: projectLines(coastGeo, ch1Proj),
    rivers: projectLines(riversGeo, ch1Proj),
    lakes: projectPolygons(lakesGeo, ch1Proj),
    graticule: buildGraticuleLines(ch1Proj, 0.5, 0.5, 0, 9, 48.5, 52.5),
  },
};

const payloadPath = path.join(__dirname, '.render_payload.tmp.json');
fs.writeFileSync(payloadPath, JSON.stringify(payload), 'utf-8');

console.log('[build-map] Rasterizing 4096x2560 copperplate map layers + ch1_detail + coastline verification...');
const res = spawnSync('python', [path.join(__dirname, 'render_map.py'), payloadPath], {
  stdio: 'inherit',
});
try {
  fs.unlinkSync(payloadPath);
} catch {
  /* ignore */
}
if (res.status !== 0) {
  process.exit(res.status ?? 1);
}

// Verify total size budget of 4 base layers <= 2.5 MB
const baseFiles = ['L1_sea.webp', 'L2_land_relief.webp', 'L3_water.webp', 'L4_graticule.webp'];
let baseTotal = 0;
for (const f of baseFiles) {
  const sz = fs.statSync(path.join(OUT_DIR, f)).size;
  baseTotal += sz;
  console.log(`  ${f.padEnd(22)} ${(sz / 1024).toFixed(1)} KB`);
}
const detailSz = fs.statSync(path.join(OUT_DIR, 'ch1_detail.webp')).size;
console.log(`  ${'ch1_detail.webp'.padEnd(22)} ${(detailSz / 1024).toFixed(1)} KB`);
console.log(`  Base 4 layers total:   ${(baseTotal / (1024 * 1024)).toFixed(2)} MB (budget <= 2.50 MB)`);
if (baseTotal > 2.5 * 1024 * 1024) {
  console.error('ERROR: Base 4 layers exceeded 2.5 MB budget!');
  process.exit(1);
}
console.log('[build-map] Done.');
