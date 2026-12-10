/**
 * Shared 24-bit Terrarium DEM loader, progressive AWS Terrain Tile streamer,
 * land/inland-water masking, and 2D hypsometric hillshade renderer.
 *
 * Elevation data sources:
 *  - Baked offline Terrarium packs (`packs/dem-biblical-world.png`, `packs/dem-levant-hd.png`)
 *  - Progressive AWS Open Data Terrain Tiles (`elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`)
 *    combining NASA/USGS SRTM, USGS GMTED2010, and NOAA ETOPO1.
 */

export interface GeoBounds {
  minLon: number;
  maxLon: number;
  minLat: number;
  maxLat: number;
}

interface OfflineGrid {
  width: number;
  height: number;
  bounds: GeoBounds;
  elev: Float32Array;
}

interface LiveTile {
  key: string;
  z: number;
  x: number;
  y: number;
  bounds: GeoBounds;
  elev: Float32Array; // 256 x 256
}

const MAX_CACHED_TILES = 64;
const AWS_TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';

const WORLD_BOUNDS: GeoBounds = { minLon: -10.0, maxLon: 62.0, minLat: 18.0, maxLat: 48.0 };
const LEVANT_BOUNDS: GeoBounds = { minLon: 33.4, maxLon: 37.2, minLat: 29.2, maxLat: 34.4 };

let worldGrid: OfflineGrid | null = null;
let levantGrid: OfflineGrid | null = null;
let offlineLoadPromise: Promise<void> | null = null;

const liveTiles = new Map<string, LiveTile>();
const inFlightTiles = new Map<string, Promise<LiveTile | null>>();

export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256.0 + g + b / 256.0 - 32768.0;
}

function getBaseUrl(): string {
  const base =
    typeof import.meta !== 'undefined' && import.meta.env && typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  return base.endsWith('/') ? base : `${base}/`;
}

function decodeImageToMeters(img: HTMLImageElement, width: number, height: number): Float32Array {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return new Float32Array(width * height);
  ctx.drawImage(img, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = decodeTerrarium(rgba[p], rgba[p + 1], rgba[p + 2]);
  }
  return out;
}

function loadPngImage(url: string, crossOrigin = false): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function loadOfflinePackImage(filename: string): Promise<HTMLImageElement | null> {
  const base = getBaseUrl();
  const rootUrl = `/packs/${filename}`;
  const img = await loadPngImage(rootUrl);
  if (img) return img;
  if (base !== '/') {
    return loadPngImage(`${base}packs/${filename}`);
  }
  return null;
}

async function loadOfflinePacks(): Promise<void> {
  if (offlineLoadPromise) return offlineLoadPromise;
  offlineLoadPromise = (async () => {
    if (typeof document === 'undefined') return;
    const [wImg, lImg] = await Promise.all([
      loadOfflinePackImage('dem-biblical-world.png'),
      loadOfflinePackImage('dem-levant-hd.png'),
    ]);
    if (wImg && wImg.width > 0 && wImg.height > 0) {
      worldGrid = {
        width: wImg.width,
        height: wImg.height,
        bounds: WORLD_BOUNDS,
        elev: decodeImageToMeters(wImg, wImg.width, wImg.height),
      };
    }
    if (lImg && lImg.width > 0 && lImg.height > 0) {
      levantGrid = {
        width: lImg.width,
        height: lImg.height,
        bounds: LEVANT_BOUNDS,
        elev: decodeImageToMeters(lImg, lImg.width, lImg.height),
      };
    }
  })();
  return offlineLoadPromise;
}

function lonToTileXFloat(lon: number, z: number): number {
  return ((lon + 180.0) / 360.0) * (1 << z);
}

function latToTileYFloat(lat: number, z: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180.0;
  return ((1.0 - Math.asinh(Math.tan(rad)) / Math.PI) * 0.5) * (1 << z);
}

function tileXToLon(tx: number, z: number): number {
  return (tx / (1 << z)) * 360.0 - 180.0;
}

function tileYToLat(ty: number, z: number): number {
  const n = Math.PI - (2.0 * Math.PI * ty) / (1 << z);
  return (180.0 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function chooseTileZoom(bounds: GeoBounds): number {
  for (let z = 10; z >= 6; z--) {
    const x0 = Math.floor(lonToTileXFloat(bounds.minLon, z));
    const x1 = Math.floor(lonToTileXFloat(bounds.maxLon, z));
    const y0 = Math.floor(latToTileYFloat(bounds.maxLat, z));
    const y1 = Math.floor(latToTileYFloat(bounds.minLat, z));
    const cols = x1 - x0 + 1;
    const rows = y1 - y0 + 1;
    if (cols * rows <= 12) return z;
  }
  return 6;
}

function cacheLiveTile(tile: LiveTile): void {
  if (liveTiles.has(tile.key)) {
    liveTiles.delete(tile.key);
  }
  liveTiles.set(tile.key, tile);
  while (liveTiles.size > MAX_CACHED_TILES) {
    const oldestKey = liveTiles.keys().next().value;
    if (oldestKey === undefined) break;
    liveTiles.delete(oldestKey);
  }
}

async function fetchLiveTile(z: number, x: number, y: number): Promise<LiveTile | null> {
  const key = `${z}/${x}/${y}`;
  const existing = liveTiles.get(key);
  if (existing) {
    cacheLiveTile(existing);
    return existing;
  }
  const inflight = inFlightTiles.get(key);
  if (inflight) return inflight;

  const p = (async (): Promise<LiveTile | null> => {
    try {
      const img = await loadPngImage(`${AWS_TERRARIUM_URL}/${z}/${x}/${y}.png`, true);
      if (!img) return null;
      const elev = decodeImageToMeters(img, 256, 256);
      const tile: LiveTile = {
        key,
        z,
        x,
        y,
        bounds: {
          minLon: tileXToLon(x, z),
          maxLon: tileXToLon(x + 1, z),
          minLat: tileYToLat(y + 1, z),
          maxLat: tileYToLat(y, z),
        },
        elev,
      };
      cacheLiveTile(tile);
      return tile;
    } catch {
      return null;
    } finally {
      inFlightTiles.delete(key);
    }
  })();

  inFlightTiles.set(key, p);
  return p;
}

function sampleTileBilinear(tile: LiveTile, lon: number, lat: number): number {
  const fx = (lonToTileXFloat(lon, tile.z) - tile.x) * 256.0 - 0.5;
  const fy = (latToTileYFloat(lat, tile.z) - tile.y) * 256.0 - 0.5;
  const x0 = Math.max(0, Math.min(255, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(255, Math.floor(fy)));
  const x1 = Math.max(0, Math.min(255, x0 + 1));
  const y1 = Math.max(0, Math.min(255, y0 + 1));
  const wx = Math.max(0, Math.min(1, fx - x0));
  const wy = Math.max(0, Math.min(1, fy - y0));

  const e00 = tile.elev[y0 * 256 + x0];
  const e10 = tile.elev[y0 * 256 + x1];
  const e01 = tile.elev[y1 * 256 + x0];
  const e11 = tile.elev[y1 * 256 + x1];

  return (
    e00 * (1 - wx) * (1 - wy) +
    e10 * wx * (1 - wy) +
    e01 * (1 - wx) * wy +
    e11 * wx * wy
  );
}

function sampleEquirectBilinear(grid: OfflineGrid, lon: number, lat: number): number {
  const { minLon, maxLon, minLat, maxLat } = grid.bounds;
  const fx = ((lon - minLon) / (maxLon - minLon)) * grid.width - 0.5;
  const fy = ((maxLat - lat) / (maxLat - minLat)) * grid.height - 0.5;
  const x0 = Math.max(0, Math.min(grid.width - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(grid.height - 1, Math.floor(fy)));
  const x1 = Math.max(0, Math.min(grid.width - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(grid.height - 1, y0 + 1));
  const wx = Math.max(0, Math.min(1, fx - x0));
  const wy = Math.max(0, Math.min(1, fy - y0));

  const w = grid.width;
  const e00 = grid.elev[y0 * w + x0];
  const e10 = grid.elev[y0 * w + x1];
  const e01 = grid.elev[y1 * w + x0];
  const e11 = grid.elev[y1 * w + x1];

  return (
    e00 * (1 - wx) * (1 - wy) +
    e10 * wx * (1 - wy) +
    e01 * (1 - wx) * wy +
    e11 * wx * wy
  );
}

function inBounds(bounds: GeoBounds, lon: number, lat: number): boolean {
  return (
    lon >= bounds.minLon &&
    lon <= bounds.maxLon &&
    lat >= bounds.minLat &&
    lat <= bounds.maxLat
  );
}

function hasCachedTilesForBounds(bounds: GeoBounds, z: number): boolean {
  const x0 = Math.floor(lonToTileXFloat(bounds.minLon, z));
  const x1 = Math.floor(lonToTileXFloat(bounds.maxLon, z));
  const y0 = Math.floor(latToTileYFloat(bounds.maxLat, z));
  const y1 = Math.floor(latToTileYFloat(bounds.minLat, z));
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      if (!liveTiles.has(`${z}/${x}/${y}`)) return false;
    }
  }
  return true;
}

/**
 * Ensures offline DEM packs are decoded and kicks off non-blocking progressive
 * AWS SRTM Terrarium tile fetches for `bounds`.
 */
export async function ensureDemForBounds(
  bounds: GeoBounds,
  onUpgraded?: (sourceLabel: string) => void
): Promise<string> {
  await loadOfflinePacks();
  const z = chooseTileZoom(bounds);
  if (hasCachedTilesForBounds(bounds, z)) {
    return `SRTM HD (z${z})`;
  }

  const x0 = Math.floor(lonToTileXFloat(bounds.minLon, z));
  const x1 = Math.floor(lonToTileXFloat(bounds.maxLon, z));
  const y0 = Math.floor(latToTileYFloat(bounds.maxLat, z));
  const y1 = Math.floor(latToTileYFloat(bounds.minLat, z));
  const n = 1 << z;

  const jobs: Promise<LiveTile | null>[] = [];
  for (let x = x0; x <= x1; x++) {
    if (x < 0 || x >= n) continue;
    for (let y = y0; y <= y1; y++) {
      if (y < 0 || y >= n) continue;
      if (!liveTiles.has(`${z}/${x}/${y}`)) {
        jobs.push(fetchLiveTile(z, x, y));
      }
    }
  }

  if (jobs.length > 0 && onUpgraded) {
    void Promise.all(jobs).then((results) => {
      if (results.some((t) => t !== null)) {
        onUpgraded(`SRTM HD (z${z})`);
      }
    });
  }

  return levantGrid &&
    bounds.minLon >= LEVANT_BOUNDS.minLon - 0.5 &&
    bounds.maxLon <= LEVANT_BOUNDS.maxLon + 0.5 &&
    bounds.minLat >= LEVANT_BOUNDS.minLat - 0.5 &&
    bounds.maxLat <= LEVANT_BOUNDS.maxLat + 0.5
    ? 'Offline HD DEM'
    : 'Offline DEM';
}

export function sampleElevationMeters(lon: number, lat: number): number {
  let bestTile: LiveTile | null = null;
  for (const tile of liveTiles.values()) {
    if (inBounds(tile.bounds, lon, lat)) {
      if (!bestTile || tile.z > bestTile.z) {
        bestTile = tile;
      }
    }
  }
  if (bestTile) {
    return sampleTileBilinear(bestTile, lon, lat);
  }
  if (levantGrid && inBounds(levantGrid.bounds, lon, lat)) {
    return sampleEquirectBilinear(levantGrid, lon, lat);
  }
  if (worldGrid && inBounds(worldGrid.bounds, lon, lat)) {
    return sampleEquirectBilinear(worldGrid, lon, lat);
  }
  return 0;
}

export function buildElevationGrid(bounds: GeoBounds, cols: number, rows: number): Float32Array {
  const out = new Float32Array(cols * rows);
  const lonSpan = bounds.maxLon - bounds.minLon;
  const latSpan = bounds.maxLat - bounds.minLat;
  const denomX = Math.max(1, cols - 1);
  const denomY = Math.max(1, rows - 1);
  for (let r = 0; r < rows; r++) {
    const lat = bounds.maxLat - (r / denomY) * latSpan;
    for (let c = 0; c < cols; c++) {
      const lon = bounds.minLon + (c / denomX) * lonSpan;
      out[r * cols + c] = sampleElevationMeters(lon, lat);
    }
  }
  return out;
}

export function buildLandMask(
  bounds: GeoBounds,
  width: number,
  height: number,
  landRings: [number, number][][]
): Uint8Array {
  const mask = new Uint8Array(width * height);
  if (typeof document === 'undefined' || landRings.length === 0) {
    mask.fill(1);
    return mask;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    mask.fill(1);
    return mask;
  }

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  const lonSpan = bounds.maxLon - bounds.minLon;
  const latSpan = bounds.maxLat - bounds.minLat;

  for (const ring of landRings) {
    if (ring.length < 3) continue;
    ctx.beginPath();
    for (let i = 0; i < ring.length; i++) {
      const x = ((ring[i][0] - bounds.minLon) / lonSpan) * width;
      const y = ((bounds.maxLat - ring[i][1]) / latSpan) * height;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  }

  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
    mask[i] = data[p + 3] >= 96 ? 1 : 0;
  }
  return mask;
}

export function isInlandWater(lon: number, lat: number, elevMeters: number): boolean {
  // Dead Sea basin surface (~ -415m to -430m)
  if (lon >= 35.3 && lon <= 35.68 && lat >= 30.95 && lat <= 31.82 && elevMeters <= -395) {
    return true;
  }
  // Sea of Galilee (~ -209m to -216m)
  if (lon >= 35.53 && lon <= 35.66 && lat >= 32.7 && lat <= 32.91 && elevMeters <= -198) {
    return true;
  }
  return false;
}

export function formatElevation(meters: number): string {
  const m = Math.round(meters);
  const ft = Math.round(meters * 3.28084);
  return `${m.toLocaleString()} m (${ft.toLocaleString()} ft)`;
}

function lerpRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function landHypsometricColor(elev: number, darkTheme: boolean): [number, number, number] {
  if (darkTheme) {
    if (elev < -50) return lerpRgb([112, 88, 66], [142, 114, 84], (elev + 450) / 400);
    if (elev < 180) return lerpRgb([142, 114, 84], [108, 122, 86], (elev + 50) / 230);
    if (elev < 650) return lerpRgb([108, 122, 86], [132, 126, 98], (elev - 180) / 470);
    if (elev < 1400) return lerpRgb([132, 126, 98], [148, 134, 118], (elev - 650) / 750);
    if (elev < 2200) return lerpRgb([148, 134, 118], [168, 168, 174], (elev - 1400) / 800);
    return lerpRgb([168, 168, 174], [228, 236, 245], (elev - 2200) / 900);
  }
  if (elev < -50) return lerpRgb([198, 162, 120], [224, 198, 152], (elev + 450) / 400);
  if (elev < 180) return lerpRgb([224, 198, 152], [180, 196, 146], (elev + 50) / 230);
  if (elev < 650) return lerpRgb([180, 196, 146], [202, 192, 154], (elev - 180) / 470);
  if (elev < 1400) return lerpRgb([202, 192, 154], [186, 168, 146], (elev - 650) / 750);
  if (elev < 2200) return lerpRgb([186, 168, 146], [205, 206, 212], (elev - 1400) / 800);
  return lerpRgb([205, 206, 212], [244, 248, 252], (elev - 2200) / 900);
}

/**
 * Renders a 2D hypsometric shaded-relief + bathymetry bitmap onto `canvas`.
 */
export function renderHillshade2D(
  canvas: HTMLCanvasElement,
  bounds: GeoBounds,
  landRings: [number, number][][],
  opts?: {
    exaggeration?: number;
    sunAzimuthDeg?: number;
    sunElevDeg?: number;
    darkTheme?: boolean;
  }
): void {
  const w = canvas.width;
  const h = canvas.height;
  if (w <= 0 || h <= 0) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const elev = buildElevationGrid(bounds, w, h);
  const landMask = buildLandMask(bounds, w, h, landRings);
  const dark =
    opts?.darkTheme ??
    (typeof document !== 'undefined' &&
      (document.documentElement.dataset.theme === 'dark' ||
        window.matchMedia?.('(prefers-color-scheme: dark)').matches));

  const azRad = ((opts?.sunAzimuthDeg ?? 315) * Math.PI) / 180;
  const elRad = ((opts?.sunElevDeg ?? 40) * Math.PI) / 180;
  const sunX = Math.cos(elRad) * Math.sin(azRad);
  const sunY = -Math.cos(elRad) * Math.cos(azRad);
  const sunZ = Math.sin(elRad);

  const midLatRad = (((bounds.minLat + bounds.maxLat) * 0.5) * Math.PI) / 180;
  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.max(0.25, Math.cos(midLatRad));
  const cellX = Math.max(20, ((bounds.maxLon - bounds.minLon) / w) * metersPerDegLon);
  const cellY = Math.max(20, ((bounds.maxLat - bounds.minLat) / h) * metersPerDegLat);
  const zScale = opts?.exaggeration ?? 2.6;

  const img = ctx.createImageData(w, h);
  const out = img.data;
  const lonSpan = bounds.maxLon - bounds.minLon;
  const latSpan = bounds.maxLat - bounds.minLat;

  for (let r = 0; r < h; r++) {
    const rPrev = Math.max(0, r - 1);
    const rNext = Math.min(h - 1, r + 1);
    const lat = bounds.maxLat - (r / Math.max(1, h - 1)) * latSpan;
    for (let c = 0; c < w; c++) {
      const idx = r * w + c;
      const lon = bounds.minLon + (c / Math.max(1, w - 1)) * lonSpan;
      const e = elev[idx];
      const isLand = landMask[idx] === 1;
      const p = idx * 4;

      if (!isLand) {
        // Sea bathymetry
        const depth = Math.max(0, -e);
        const t = Math.min(1, depth / 2400);
        const rgb = dark
          ? lerpRgb([34, 78, 108], [16, 36, 58], t)
          : lerpRgb([146, 198, 224], [84, 138, 178], t);
        out[p] = rgb[0];
        out[p + 1] = rgb[1];
        out[p + 2] = rgb[2];
        out[p + 3] = 255;
        continue;
      }

      if (isInlandWater(lon, lat, e)) {
        out[p] = dark ? 34 : 88;
        out[p + 1] = dark ? 112 : 162;
        out[p + 2] = dark ? 148 : 204;
        out[p + 3] = 255;
        continue;
      }

      const cPrev = Math.max(0, c - 1);
      const cNext = Math.min(w - 1, c + 1);
      const dzdx = ((elev[r * w + cNext] - elev[r * w + cPrev]) / (cellX * (cNext - cPrev || 1))) * zScale;
      const dzdy = ((elev[rNext * w + c] - elev[rPrev * w + c]) / (cellY * (rNext - rPrev || 1))) * zScale;

      const nx = -dzdx;
      const ny = -dzdy;
      const nz = 1.0;
      const invLen = 1.0 / Math.hypot(nx, ny, nz);
      const dot = Math.max(0.15, (nx * sunX + ny * sunY + nz * sunZ) * invLen);
      const shade = 0.56 + dot * 0.58;

      const base = landHypsometricColor(e, dark);
      out[p] = Math.max(0, Math.min(255, Math.round(base[0] * shade)));
      out[p + 1] = Math.max(0, Math.min(255, Math.round(base[1] * shade)));
      out[p + 2] = Math.max(0, Math.min(255, Math.round(base[2] * shade)));
      out[p + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
}
