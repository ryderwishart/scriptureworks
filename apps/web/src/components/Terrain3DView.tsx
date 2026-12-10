import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { Compass, Pause, Play, RotateCcw, Sun } from 'lucide-solid';
import {
  buildElevationGrid,
  buildLandMask,
  ensureDemForBounds,
  formatElevation,
  isInlandWater,
  sampleElevationMeters,
  type GeoBounds,
} from '../lib/terrainDem';
import { POLITY_COLORS } from '../lib/historyGlobe';
import type { HgPlace, HgPolity, HgRiver, HgRoad, HgTour } from '../types';

export interface Terrain3DViewProps {
  bounds: GeoBounds;
  landRings: [number, number][][];
  polities: HgPolity[];
  rivers: HgRiver[];
  roads: HgRoad[];
  places: HgPlace[];
  versePlaceIds: Set<string>;
  chapterPlaceIds: Set<string>;
  selectedPlaceId: string | null;
  hoveredPlaceId: string | null;
  activeTour: HgTour | null;
  activeStopIdx: number;
  showBorders: boolean;
  showRivers: boolean;
  showRoads: boolean;
  showAllPlaces: boolean;
  year: number;
  onSelectPlace: (placeId: string | null) => void;
  onHoverPlace: (placeId: string | null) => void;
  onPanBounds: (dLon: number, dLat: number) => void;
  onZoomBounds: (factor: number) => void;
  onStepTour: (stopIdx: number) => void;
  onWebGLUnavailable?: () => void;
}

const GRID_COLS = 192;
const GRID_ROWS = 128;
const SW_COLS = 84;
const SW_ROWS = 56;
const HALF_X = 1.65;
const HALF_Z = 1.0;
const SKIRT_Y = -0.22;

type SunPreset = 'nw' | 'golden' | 'dawn';

interface ProjectedPin {
  place: HgPlace;
  screenX: number;
  screenY: number;
  elevMeters: number;
  depth: number;
  isVerse: boolean;
  isSelected: boolean;
  isChapter: boolean;
  isHovered: boolean;
  showLabel: boolean;
}

interface ProjectedStop {
  idx: number;
  screenX: number;
  screenY: number;
  isCurrent: boolean;
}

interface SoftwareGrid {
  cols: number;
  rows: number;
  bounds: GeoBounds;
  elevMeters: Float32Array;
  landMask: Uint8Array;
  metersToWorld: number;
  gx: Float32Array;
  gz: Float32Array;
  isWater: Uint8Array;
}

const VERT_SHADER = `
precision highp float;
attribute vec4 aPosUv;
attribute vec4 aElevFlags;
attribute vec4 aGradSkirtAO;

uniform mat4 uMvp;
uniform float uExag;

varying vec4 vUvFlags;
varying vec4 vNormalSkirt;
varying vec4 vWorldElev;
varying float vAO;

void main() {
  vec2 posXZ = aPosUv.xy;
  float elevWorld = aElevFlags.x;
  float elevRaw = aElevFlags.y;
  float isSea = aElevFlags.z;
  float isWater = aElevFlags.w;
  vec2 grad = aGradSkirtAO.xy;
  float skirt = aGradSkirtAO.z;
  vAO = aGradSkirtAO.w;

  float y = 0.0;
  vec3 norm;
  if (skirt > 0.5) {
    y = ${SKIRT_Y.toFixed(2)};
    vec2 outXZ = normalize(abs(posXZ.x) > abs(posXZ.y) * 1.55
      ? vec2(sign(posXZ.x), 0.0)
      : vec2(0.0, sign(posXZ.y)));
    norm = vec3(outXZ.x, 0.0, outXZ.y);
  } else if (isSea > 0.5) {
    y = -0.002;
    norm = vec3(0.0, 1.0, 0.0);
  } else {
    y = elevWorld * uExag;
    norm = normalize(vec3(-grad.x * uExag, 1.0, -grad.y * uExag));
  }

  vec3 worldPos = vec3(posXZ.x, y, posXZ.y);
  vUvFlags = vec4(aPosUv.zw, isSea, isWater);
  vNormalSkirt = vec4(norm, skirt);
  vWorldElev = vec4(worldPos, elevRaw);
  gl_Position = uMvp * vec4(worldPos, 1.0);
}
`;

const FRAG_SHADER = `
precision highp float;

varying vec4 vUvFlags;
varying vec4 vNormalSkirt;
varying vec4 vWorldElev;
varying float vAO;

uniform sampler2D uOverlayTex;
uniform vec3 uSunDir;
uniform vec3 uCamPos;
uniform float uOverlayAlpha;

vec3 biomeColor(float elev, float slope) {
  vec3 riftSand   = vec3(0.76, 0.63, 0.45);
  vec3 foothill   = vec3(0.55, 0.59, 0.40);
  vec3 highland   = vec3(0.67, 0.62, 0.48);
  vec3 limestone  = vec3(0.59, 0.53, 0.47);
  vec3 alpineRock = vec3(0.50, 0.50, 0.53);
  vec3 snowCap    = vec3(0.92, 0.95, 0.98);

  vec3 c;
  if (elev < 0.0) {
    c = mix(vec3(0.66, 0.50, 0.36), riftSand, clamp((elev + 440.0) / 440.0, 0.0, 1.0));
  } else if (elev < 240.0) {
    c = mix(riftSand, foothill, smoothstep(0.0, 240.0, elev));
  } else if (elev < 780.0) {
    c = mix(foothill, highland, smoothstep(240.0, 780.0, elev));
  } else if (elev < 1450.0) {
    c = mix(highland, limestone, smoothstep(780.0, 1450.0, elev));
  } else if (elev < 2150.0) {
    c = mix(limestone, alpineRock, smoothstep(1450.0, 2150.0, elev));
  } else {
    c = mix(alpineRock, snowCap, smoothstep(2150.0, 2650.0, elev));
  }

  // Stratified cliff rock on steep escarpments (Jordan Valley fault walls, Sinai, Taurus)
  float rockMix = smoothstep(0.16, 0.48, slope) * (1.0 - smoothstep(2250.0, 2700.0, elev) * 0.55);
  vec3 cliffColor = vec3(0.45, 0.39, 0.34);
  c = mix(c, cliffColor, rockMix * 0.72);
  return c;
}

void main() {
  vec2 uv = vUvFlags.xy;
  float isSea = vUvFlags.z;
  float isWater = vUvFlags.w;
  vec3 vNormal = vNormalSkirt.xyz;
  float skirt = vNormalSkirt.w;
  vec3 worldPos = vWorldElev.xyz;
  float elevRaw = vWorldElev.w;

  if (skirt > 0.5) {
    vec3 n = normalize(vNormal);
    float sideLight = clamp(dot(n, uSunDir) * 0.45 + 0.55, 0.25, 1.0);
    vec3 strata = mix(vec3(0.11, 0.13, 0.17), vec3(0.18, 0.20, 0.25), clamp((worldPos.y + 0.22) * 3.5, 0.0, 1.0));
    gl_FragColor = vec4(strata * sideLight, 1.0);
    return;
  }

  vec3 N = normalize(vNormal);
  vec3 L = normalize(uSunDir);
  vec3 V = normalize(uCamPos - worldPos);
  vec3 H = normalize(L + V);

  vec3 base;
  if (isSea > 0.5) {
    float depthT = clamp(-elevRaw / 2400.0, 0.0, 1.0);
    vec3 shallow = vec3(0.20, 0.49, 0.64);
    vec3 deep = vec3(0.06, 0.18, 0.32);
    base = mix(shallow, deep, pow(depthT, 0.62));
    float spec = pow(max(dot(N, H), 0.0), 44.0) * 0.24;
    float diff = max(dot(N, L), 0.0) * 0.45 + 0.55;
    base = base * diff + vec3(0.85, 0.92, 0.98) * spec;
  } else if (isWater > 0.5) {
    vec3 lakeCol = vec3(0.13, 0.46, 0.62);
    float spec = pow(max(dot(N, H), 0.0), 38.0) * 0.22;
    base = lakeCol * (0.65 + max(dot(N, L), 0.0) * 0.35) + vec3(0.8, 0.92, 0.98) * spec;
  } else {
    float slope = 1.0 - clamp(N.y, 0.0, 1.0);
    vec3 albedo = biomeColor(elevRaw, slope);
    float ndotl = max(dot(N, L), 0.0);
    float skyFill = 0.24 + 0.14 * clamp(N.y, 0.0, 1.0);
    vec3 warmSun = vec3(1.03, 0.97, 0.89);
    vec3 coolSky = vec3(0.56, 0.68, 0.86);
    base = albedo * (warmSun * ndotl * 0.92 + coolSky * skyFill) * vAO;
  }

  // Drape vector borders, rivers, roads, and active tour route cleanly onto terrain
  vec4 ov = texture2D(uOverlayTex, uv);
  float ovMask = ov.a * uOverlayAlpha;
  vec3 color = mix(base, ov.rgb, ovMask * 0.88);

  // Gentle edge vignette/atmosphere
  float dist = length(uCamPos - worldPos);
  float fog = smoothstep(4.2, 8.2, dist) * 0.28;
  color = mix(color, vec3(0.08, 0.13, 0.20), fog);

  gl_FragColor = vec4(color, 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn('Terrain shader error:', gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function mat4Multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      out[col * 4 + row] =
        a[0 * 4 + row] * b[col * 4 + 0] +
        a[1 * 4 + row] * b[col * 4 + 1] +
        a[2 * 4 + row] * b[col * 4 + 2] +
        a[3 * 4 + row] * b[col * 4 + 3];
    }
  }
  return out;
}

function mat4Perspective(fovYRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1.0 / Math.tan(fovYRad * 0.5);
  const nf = 1.0 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / Math.max(0.1, aspect);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

function mat4LookAt(eye: [number, number, number], target: [number, number, number]): Float32Array {
  const upX = 0;
  const upY = 1;
  const upZ = 0;
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len;
  zy /= len;
  zz /= len;

  let xx = upY * zz - upZ * zy;
  let xy = upZ * zx - upX * zz;
  let xz = upX * zy - upY * zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len;
  xy /= len;
  xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const out = new Float32Array(16);
  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

function projectPoint(
  mvp: Float32Array,
  wx: number,
  wy: number,
  wz: number,
  viewW: number,
  viewH: number
): { screenX: number; screenY: number; depth: number; visible: boolean } {
  const cx = mvp[0] * wx + mvp[4] * wy + mvp[8] * wz + mvp[12];
  const cy = mvp[1] * wx + mvp[5] * wy + mvp[9] * wz + mvp[13];
  const cz = mvp[2] * wx + mvp[6] * wy + mvp[10] * wz + mvp[14];
  const cw = mvp[3] * wx + mvp[7] * wy + mvp[11] * wz + mvp[15];
  if (cw <= 0.08) {
    return { screenX: 0, screenY: 0, depth: 99, visible: false };
  }
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const depth = cz / cw;
  const visible = ndcX >= -1.04 && ndcX <= 1.04 && ndcY >= -1.04 && ndcY <= 1.04;
  return {
    screenX: (ndcX * 0.5 + 0.5) * viewW,
    screenY: (0.5 - ndcY * 0.5) * viewH,
    depth,
    visible,
  };
}

function getMetersToWorld(bounds: GeoBounds): number {
  const lonSpan = Math.max(0.5, bounds.maxLon - bounds.minLon);
  return 0.000075 / Math.pow(Math.max(1.0, lonSpan / 1.5), 0.35);
}

export function Terrain3DView(props: Terrain3DViewProps) {
  let glCanvasRef: HTMLCanvasElement | undefined;
  let swCanvasRef: HTMLCanvasElement | undefined;
  let gl: WebGLRenderingContext | null = null;
  let program: WebGLProgram | null = null;
  let vbo: WebGLBuffer | null = null;
  let ibo: WebGLBuffer | null = null;
  let overlayTex: WebGLTexture | null = null;
  let overlayCanvas: HTMLCanvasElement | null = null;
  let indexCount = 0;

  let locPosUv = -1;
  let locElevFlags = -1;
  let locGradSkirtAO = -1;
  let locMvp: WebGLUniformLocation | null = null;
  let locExag: WebGLUniformLocation | null = null;
  let locOverlayTex: WebGLUniformLocation | null = null;
  let locSunDir: WebGLUniformLocation | null = null;
  let locCamPos: WebGLUniformLocation | null = null;
  let locOverlayAlpha: WebGLUniformLocation | null = null;

  let swGrid: SoftwareGrid | null = null;
  let swDirty = true;

  const [softwareMode, setSoftwareMode] = createSignal(false);
  const [yaw, setYaw] = createSignal(0.32); // subtle oblique perspective facing North-Northeast
  const [pitch, setPitch] = createSignal(0.74); // ~42 deg above horizon
  const [dist, setDist] = createSignal(3.45);
  const [exag, setExag] = createSignal(2.4);
  const [sunPreset, setSunPreset] = createSignal<SunPreset>('nw');
  const [autoOrbit, setAutoOrbit] = createSignal(false);
  const [demStatus, setDemStatus] = createSignal('Loading DEM…');
  const [demRevision, setDemRevision] = createSignal(0);
  const [viewSize, setViewSize] = createSignal({ w: 760, h: 460 });
  const [landMaskGrid, setLandMaskGrid] = createSignal<Uint8Array | null>(null);

  let dragMode: 'none' | 'orbit' | 'pan' = 'none';
  let dragLast = { x: 0, y: 0 };
  let suppressClick = false;
  let rafId = 0;

  function computeSunDir(preset: SunPreset): [number, number, number] {
    let azDeg = 315;
    let elDeg = 36;
    if (preset === 'golden') {
      azDeg = 258;
      elDeg = 18;
    } else if (preset === 'dawn') {
      azDeg = 82;
      elDeg = 22;
    }
    const az = (azDeg * Math.PI) / 180;
    const el = (elDeg * Math.PI) / 180;
    // Note: in our world coords North = -Z, East = +X
    const sx = Math.cos(el) * Math.sin(az);
    const sz = -Math.cos(el) * Math.cos(az);
    const sy = Math.sin(el);
    const len = Math.hypot(sx, sy, sz) || 1;
    return [sx / len, sy / len, sz / len];
  }

  function currentMvpAndCam(): { mvp: Float32Array; camPos: [number, number, number] } {
    const p = pitch();
    const y = yaw();
    const d = dist();
    const camPos: [number, number, number] = [
      d * Math.cos(p) * Math.sin(y),
      d * Math.sin(p),
      d * Math.cos(p) * Math.cos(y),
    ];
    const target: [number, number, number] = [0, 0.02, 0];
    const sz = viewSize();
    const aspect = Math.max(0.5, sz.w / Math.max(1, sz.h));
    const proj = mat4Perspective((42 * Math.PI) / 180, aspect, 0.1, 24.0);
    const view = mat4LookAt(camPos, target);
    return { mvp: mat4Multiply(proj, view), camPos };
  }

  function swBiomeRgb(elev: number, slope: number): [number, number, number] {
    const lerp = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => {
      const k = Math.max(0, Math.min(1, t));
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    };
    const sand: [number, number, number] = [0.76, 0.63, 0.45];
    const foot: [number, number, number] = [0.55, 0.59, 0.40];
    const high: [number, number, number] = [0.67, 0.62, 0.48];
    const lime: [number, number, number] = [0.59, 0.53, 0.47];
    const rock: [number, number, number] = [0.50, 0.50, 0.53];
    const snow: [number, number, number] = [0.92, 0.95, 0.98];

    let c: [number, number, number];
    if (elev < 0) c = lerp([0.66, 0.50, 0.36], sand, (elev + 440) / 440);
    else if (elev < 240) c = lerp(sand, foot, elev / 240);
    else if (elev < 780) c = lerp(foot, high, (elev - 240) / 540);
    else if (elev < 1450) c = lerp(high, lime, (elev - 780) / 670);
    else if (elev < 2150) c = lerp(lime, rock, (elev - 1450) / 700);
    else c = lerp(rock, snow, (elev - 2150) / 500);

    const cliffT = Math.max(0, Math.min(1, (slope - 0.16) / 0.32)) * (1 - Math.max(0, Math.min(1, (elev - 2250) / 450)) * 0.55);
    return lerp(c, [0.45, 0.39, 0.34], cliffT * 0.72);
  }

  function rebuildSoftwareGrid(bounds: GeoBounds, landRings: [number, number][][]) {
    const cols = SW_COLS;
    const rows = SW_ROWS;
    const elevMeters = buildElevationGrid(bounds, cols, rows);
    const landMask = buildLandMask(bounds, cols, rows, landRings);
    setLandMaskGrid(landMask);

    const metersToWorld = getMetersToWorld(bounds);
    const lonSpan = bounds.maxLon - bounds.minLon;
    const latSpan = bounds.maxLat - bounds.minLat;
    const dxWorld = (2 * HALF_X) / (cols - 1);
    const dzWorld = (2 * HALF_Z) / (rows - 1);
    const gx = new Float32Array(cols * rows);
    const gz = new Float32Array(cols * rows);
    const isWater = new Uint8Array(cols * rows);

    const y1At = (r: number, c: number) => {
      const i = r * cols + c;
      return landMask[i] === 0 ? 0 : elevMeters[i] * metersToWorld;
    };

    for (let r = 0; r < rows; r++) {
      const lat = bounds.maxLat - (r / (rows - 1)) * latSpan;
      const rPrev = Math.max(0, r - 1);
      const rNext = Math.min(rows - 1, r + 1);
      for (let c = 0; c < cols; c++) {
        const lon = bounds.minLon + (c / (cols - 1)) * lonSpan;
        const idx = r * cols + c;
        if (landMask[idx] === 1 && isInlandWater(lon, lat, elevMeters[idx])) {
          isWater[idx] = 1;
        }
        const cPrev = Math.max(0, c - 1);
        const cNext = Math.min(cols - 1, c + 1);
        gx[idx] = (y1At(r, cNext) - y1At(r, cPrev)) / ((cNext - cPrev || 1) * dxWorld);
        gz[idx] = (y1At(rNext, c) - y1At(rPrev, c)) / ((rNext - rPrev || 1) * dzWorld);
      }
    }

    swGrid = { cols, rows, bounds, elevMeters, landMask, metersToWorld, gx, gz, isWater };
    swDirty = true;
  }

  function drawSoftware3D() {
    if (!swCanvasRef || !swGrid) return;
    const rect = swCanvasRef.getBoundingClientRect();
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const cssW = Math.max(300, Math.round(rect.width || 760));
    const cssH = Math.max(200, Math.round(rect.height || 460));
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (swCanvasRef.width !== targetW || swCanvasRef.height !== targetH) {
      swCanvasRef.width = targetW;
      swCanvasRef.height = targetH;
      setViewSize({ w: cssW, h: cssH });
    }
    const ctx = swCanvasRef.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Atmosphere backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, cssH);
    bgGrad.addColorStop(0, '#0a1220');
    bgGrad.addColorStop(1, '#152236');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, cssW, cssH);

    const { mvp } = currentMvpAndCam();
    const sun = computeSunDir(sunPreset());
    const ex = exag();
    const { cols, rows, elevMeters, landMask, metersToWorld, gx, gz, isWater } = swGrid;
    const total = cols * rows;

    const sx = new Float32Array(total);
    const sy = new Float32Array(total);
    const depth = new Float32Array(total);

    for (let r = 0; r < rows; r++) {
      const wz = (r / (rows - 1) - 0.5) * 2 * HALF_Z;
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const wx = (c / (cols - 1) - 0.5) * 2 * HALF_X;
        const wy = landMask[idx] === 1 ? elevMeters[idx] * metersToWorld * ex : -0.002;
        const p = projectPoint(mvp, wx, wy, wz, cssW, cssH);
        sx[idx] = p.screenX;
        sy[idx] = p.screenY;
        depth[idx] = p.visible ? p.depth : 99;
      }
    }

    interface SwQuad {
      x0: number; y0: number;
      x1: number; y1: number;
      x2: number; y2: number;
      x3: number; y3: number;
      d: number;
      color: string;
    }

    const quads: SwQuad[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const i00 = r * cols + c;
        const i10 = i00 + 1;
        const i01 = i00 + cols;
        const i11 = i01 + 1;
        const avgD = (depth[i00] + depth[i10] + depth[i01] + depth[i11]) * 0.25;
        if (avgD > 10) continue;

        const isLand = (landMask[i00] + landMask[i10] + landMask[i01] + landMask[i11]) >= 2;
        const avgElev = (elevMeters[i00] + elevMeters[i10] + elevMeters[i01] + elevMeters[i11]) * 0.25;
        let rgb: [number, number, number];

        if (!isLand) {
          const depthT = Math.max(0, Math.min(1, -avgElev / 2400));
          const k = Math.pow(depthT, 0.62);
          const shade = 0.65 + Math.max(0, sun[1]) * 0.35;
          rgb = [
            (0.20 * (1 - k) + 0.06 * k) * shade,
            (0.49 * (1 - k) + 0.18 * k) * shade,
            (0.64 * (1 - k) + 0.32 * k) * shade,
          ];
        } else if ((isWater[i00] + isWater[i10] + isWater[i01] + isWater[i11]) >= 2) {
          const shade = 0.72 + Math.max(0, sun[1]) * 0.28;
          rgb = [0.13 * shade, 0.46 * shade, 0.62 * shade];
        } else {
          const agx = ((gx[i00] + gx[i10] + gx[i01] + gx[i11]) * 0.25) * ex;
          const agz = ((gz[i00] + gz[i10] + gz[i01] + gz[i11]) * 0.25) * ex;
          const invL = 1 / Math.hypot(-agx, 1, -agz);
          const nx = -agx * invL;
          const ny = 1 * invL;
          const nz = -agz * invL;
          const slope = 1 - Math.max(0, Math.min(1, ny));
          const ndotl = Math.max(0, nx * sun[0] + ny * sun[1] + nz * sun[2]);
          const sky = 0.26 + 0.14 * ny;
          const albedo = swBiomeRgb(avgElev, slope);
          rgb = [
            albedo[0] * (1.02 * ndotl * 0.92 + 0.56 * sky),
            albedo[1] * (0.97 * ndotl * 0.92 + 0.68 * sky),
            albedo[2] * (0.89 * ndotl * 0.92 + 0.86 * sky),
          ];
        }

        const rr = Math.max(0, Math.min(255, Math.round(rgb[0] * 255)));
        const gg = Math.max(0, Math.min(255, Math.round(rgb[1] * 255)));
        const bb = Math.max(0, Math.min(255, Math.round(rgb[2] * 255)));
        quads.push({
          x0: sx[i00], y0: sy[i00],
          x1: sx[i10], y1: sy[i10],
          x2: sx[i11], y2: sy[i11],
          x3: sx[i01], y3: sy[i01],
          d: avgD,
          color: `rgb(${rr},${gg},${bb})`,
        });
      }
    }

    // Add 4 geological cutaway pedestal skirt edges
    const pushSkirt = (edgeIdxs: number[], outN: [number, number]) => {
      const shade = Math.max(0.32, Math.min(0.95, (outN[0] * sun[0] + outN[1] * sun[2]) * 0.4 + 0.58));
      const sr = Math.round(38 * shade);
      const sg = Math.round(45 * shade);
      const sb = Math.round(58 * shade);
      const color = `rgb(${sr},${sg},${sb})`;
      for (let k = 0; k < edgeIdxs.length - 1; k++) {
        const i0 = edgeIdxs[k];
        const i1 = edgeIdxs[k + 1];
        const r0 = Math.floor(i0 / cols);
        const c0 = i0 % cols;
        const r1 = Math.floor(i1 / cols);
        const c1 = i1 % cols;
        const wx0 = (c0 / (cols - 1) - 0.5) * 2 * HALF_X;
        const wz0 = (r0 / (rows - 1) - 0.5) * 2 * HALF_Z;
        const wx1 = (c1 / (cols - 1) - 0.5) * 2 * HALF_X;
        const wz1 = (r1 / (rows - 1) - 0.5) * 2 * HALF_Z;
        const b0 = projectPoint(mvp, wx0, SKIRT_Y, wz0, cssW, cssH);
        const b1 = projectPoint(mvp, wx1, SKIRT_Y, wz1, cssW, cssH);
        const avgD = (depth[i0] + depth[i1] + b0.depth + b1.depth) * 0.25;
        if (avgD > 10) continue;
        quads.push({
          x0: sx[i0], y0: sy[i0],
          x1: sx[i1], y1: sy[i1],
          x2: b1.screenX, y2: b1.screenY,
          x3: b0.screenX, y3: b0.screenY,
          d: avgD,
          color,
        });
      }
    };

    const topIds: number[] = [];
    const botIds: number[] = [];
    for (let c = 0; c < cols; c++) {
      topIds.push(c);
      botIds.push((rows - 1) * cols + c);
    }
    const leftIds: number[] = [];
    const rightIds: number[] = [];
    for (let r = 0; r < rows; r++) {
      leftIds.push(r * cols);
      rightIds.push(r * cols + (cols - 1));
    }
    pushSkirt(topIds, [0, -1]);
    pushSkirt(botIds, [0, 1]);
    pushSkirt(leftIds, [-1, 0]);
    pushSkirt(rightIds, [1, 0]);

    quads.sort((a, b) => b.d - a.d);
    ctx.lineWidth = 0.7;
    for (let i = 0; i < quads.length; i++) {
      const q = quads[i];
      ctx.fillStyle = q.color;
      ctx.strokeStyle = q.color;
      ctx.beginPath();
      ctx.moveTo(q.x0, q.y0);
      ctx.lineTo(q.x1, q.y1);
      ctx.lineTo(q.x2, q.y2);
      ctx.lineTo(q.x3, q.y3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Drape 3D rivers, roads, and active tour over projected terrain surface
    const b = props.bounds;
    const lonSpan = b.maxLon - b.minLon;
    const latSpan = b.maxLat - b.minLat;
    const projectGeo = (lon: number, lat: number) => {
      const u = (lon - b.minLon) / lonSpan;
      const v = (b.maxLat - lat) / latSpan;
      const wx = (u - 0.5) * 2 * HALF_X;
      const wz = (v - 0.5) * 2 * HALF_Z;
      const elev = sampleElevationMeters(lon, lat);
      const wy = worldYForGeo(lon, lat, elev) + 0.004;
      return projectPoint(mvp, wx, wy, wz, cssW, cssH);
    };

    if (props.showRivers) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
      ctx.lineCap = 'round';
      for (const riv of props.rivers) {
        ctx.lineWidth = riv.rank <= 6 ? 1.8 : 1.1;
        for (const line of riv.lines) {
          if (line.length < 2) continue;
          ctx.beginPath();
          let started = false;
          for (const [lo, la] of line) {
            if (lo < b.minLon || lo > b.maxLon || la < b.minLat || la > b.maxLat) continue;
            const pt = projectGeo(lo, la);
            if (!pt.visible) continue;
            if (!started) {
              ctx.moveTo(pt.screenX, pt.screenY);
              started = true;
            } else {
              ctx.lineTo(pt.screenX, pt.screenY);
            }
          }
          if (started) ctx.stroke();
        }
      }
    }

    if (props.showRoads) {
      ctx.save();
      ctx.globalAlpha = props.year >= -312 ? 0.9 : 0.35;
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.88)';
      ctx.lineWidth = 1.3;
      for (const road of props.roads) {
        ctx.setLineDash(road.cert === 'conjectured' ? [4, 3] : []);
        for (const line of road.lines) {
          if (line.length < 2) continue;
          ctx.beginPath();
          let started = false;
          for (const [lo, la] of line) {
            if (lo < b.minLon || lo > b.maxLon || la < b.minLat || la > b.maxLat) continue;
            const pt = projectGeo(lo, la);
            if (!pt.visible) continue;
            if (!started) {
              ctx.moveTo(pt.screenX, pt.screenY);
              started = true;
            } else {
              ctx.lineTo(pt.screenX, pt.screenY);
            }
          }
          if (started) ctx.stroke();
        }
      }
      ctx.restore();
    }

    if (props.activeTour && props.activeTour.stops.length >= 2) {
      const placeMap = new Map(props.places.map((p) => [p.id, p]));
      const coordOf = (st: (typeof props.activeTour.stops)[number]) =>
        st.site ? { lon: st.site.lon, lat: st.site.lat } : st.place ? placeMap.get(st.place) : undefined;
      ctx.save();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.6;
      for (let i = 0; i < props.activeTour.stops.length - 1; i++) {
        const ca = coordOf(props.activeTour.stops[i]);
        const cb = coordOf(props.activeTour.stops[i + 1]);
        if (!ca || !cb) continue;
        const pa = projectGeo(ca.lon, ca.lat);
        const pb = projectGeo(cb.lon, cb.lat);
        if (!pa.visible || !pb.visible) continue;
        ctx.setLineDash(props.activeTour.stops[i + 1].sea ? [6, 4] : []);
        ctx.beginPath();
        ctx.moveTo(pa.screenX, pa.screenY);
        ctx.lineTo(pb.screenX, pb.screenY);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore();
    swDirty = false;
  }

  function drawScene() {
    if (softwareMode()) {
      drawSoftware3D();
      return;
    }
    if (!gl || !program || !vbo || !ibo || indexCount === 0 || !glCanvasRef) return;
    const rect = glCanvasRef.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.max(300, Math.round(rect.width * dpr));
    const targetH = Math.max(200, Math.round(rect.height * dpr));
    if (glCanvasRef.width !== targetW || glCanvasRef.height !== targetH) {
      glCanvasRef.width = targetW;
      glCanvasRef.height = targetH;
      setViewSize({ w: Math.max(300, rect.width), h: Math.max(200, rect.height) });
    }

    gl.viewport(0, 0, glCanvasRef.width, glCanvasRef.height);
    gl.clearColor(0.055, 0.09, 0.145, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(program);

    const stride = 12 * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(locPosUv);
    gl.vertexAttribPointer(locPosUv, 4, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(locElevFlags);
    gl.vertexAttribPointer(locElevFlags, 4, gl.FLOAT, false, stride, 4 * 4);
    gl.enableVertexAttribArray(locGradSkirtAO);
    gl.vertexAttribPointer(locGradSkirtAO, 4, gl.FLOAT, false, stride, 8 * 4);

    const { mvp, camPos } = currentMvpAndCam();
    const sunDir = computeSunDir(sunPreset());
    gl.uniformMatrix4fv(locMvp, false, mvp);
    gl.uniform1f(locExag, exag());
    gl.uniform3fv(locSunDir, sunDir);
    gl.uniform3fv(locCamPos, camPos);
    gl.uniform1f(locOverlayAlpha, 1.0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, overlayTex);
    gl.uniform1i(locOverlayTex, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
  }

  function rebuildMesh(bounds: GeoBounds, landRings: [number, number][][]) {
    if (!gl || !vbo || !ibo) return;
    const cols = GRID_COLS;
    const rows = GRID_ROWS;
    const elevMeters = buildElevationGrid(bounds, cols, rows);
    const landMask = buildLandMask(bounds, cols, rows, landRings);
    setLandMaskGrid(landMask);

    const metersToWorld = getMetersToWorld(bounds);
    const lonSpan = bounds.maxLon - bounds.minLon;
    const latSpan = bounds.maxLat - bounds.minLat;
    const dxWorld = (2 * HALF_X) / (cols - 1);
    const dzWorld = (2 * HALF_Z) / (rows - 1);

    const surfaceCount = cols * rows;
    const perimeterVerts = cols * 2 + rows * 2;
    const totalVerts = surfaceCount + perimeterVerts * 2;
    const verts = new Float32Array(totalVerts * 12);

    const writeVert = (
      vi: number,
      px: number,
      pz: number,
      u: number,
      v: number,
      eWorld: number,
      eRaw: number,
      isSea: number,
      isWater: number,
      skirt: number,
      gx: number,
      gz: number,
      ao: number
    ) => {
      const o = vi * 12;
      verts[o] = px;
      verts[o + 1] = pz;
      verts[o + 2] = u;
      verts[o + 3] = v;
      verts[o + 4] = eWorld;
      verts[o + 5] = eRaw;
      verts[o + 6] = isSea;
      verts[o + 7] = isWater;
      verts[o + 8] = gx;
      verts[o + 9] = gz;
      verts[o + 10] = skirt;
      verts[o + 11] = ao;
    };

    const getSurfaceY1 = (r: number, c: number): number => {
      const idx = r * cols + c;
      if (landMask[idx] === 0) return 0.0;
      return elevMeters[idx] * metersToWorld;
    };

    for (let r = 0; r < rows; r++) {
      const v = r / (rows - 1);
      const pz = (v - 0.5) * 2 * HALF_Z;
      const lat = bounds.maxLat - v * latSpan;
      const rPrev = Math.max(0, r - 1);
      const rNext = Math.min(rows - 1, r + 1);

      for (let c = 0; c < cols; c++) {
        const u = c / (cols - 1);
        const px = (u - 0.5) * 2 * HALF_X;
        const lon = bounds.minLon + u * lonSpan;
        const idx = r * cols + c;
        const eRaw = elevMeters[idx];
        const isLand = landMask[idx] === 1;
        const isSea = isLand ? 0.0 : 1.0;
        const isWater = isLand && isInlandWater(lon, lat, eRaw) ? 1.0 : 0.0;
        const eWorld = isLand ? eRaw * metersToWorld : 0.0;

        const cPrev = Math.max(0, c - 1);
        const cNext = Math.min(cols - 1, c + 1);
        const yL = getSurfaceY1(r, cPrev);
        const yR = getSurfaceY1(r, cNext);
        const yU = getSurfaceY1(rPrev, c);
        const yD = getSurfaceY1(rNext, c);
        const gx = (yR - yL) / ((cNext - cPrev || 1) * dxWorld);
        const gz = (yD - yU) / ((rNext - rPrev || 1) * dzWorld);

        // Local valley/cavity AO from neighbor elevation average
        const avgNbr = (yL + yR + yU + yD) * 0.25;
        const concavity = Math.max(0, avgNbr - eWorld) * 14.0;
        const ao = Math.max(0.62, Math.min(1.06, 1.0 - concavity));

        writeVert(idx, px, pz, u, v, eWorld, eRaw, isSea, isWater, 0.0, gx, gz, ao);
      }
    }

    // Build indices: main terrain grid + 4 pedestal cutaway skirts
    const surfaceQuads = (cols - 1) * (rows - 1);
    const skirtQuads = (cols - 1) * 2 + (rows - 1) * 2;
    const indices = new Uint16Array((surfaceQuads + skirtQuads) * 6);
    let ii = 0;

    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const i00 = r * cols + c;
        const i10 = r * cols + (c + 1);
        const i01 = (r + 1) * cols + c;
        const i11 = (r + 1) * cols + (c + 1);
        indices[ii++] = i00;
        indices[ii++] = i01;
        indices[ii++] = i10;
        indices[ii++] = i10;
        indices[ii++] = i01;
        indices[ii++] = i11;
      }
    }

    let nextVert = surfaceCount;
    const addSkirtEdge = (surfIndices: number[]) => {
      const topStart = nextVert;
      const botStart = nextVert + surfIndices.length;
      for (let k = 0; k < surfIndices.length; k++) {
        const sIdx = surfIndices[k];
        const so = sIdx * 12;
        const px = verts[so];
        const pz = verts[so + 1];
        const u = verts[so + 2];
        const v = verts[so + 3];
        const eWorld = verts[so + 4];
        const eRaw = verts[so + 5];
        const isSea = verts[so + 6];
        writeVert(topStart + k, px, pz, u, v, eWorld, eRaw, isSea, 0.0, 0.0, 0.0, 0.0, 1.0);
        writeVert(botStart + k, px, pz, u, v, eWorld, eRaw, isSea, 0.0, 1.0, 0.0, 0.0, 1.0);
      }
      nextVert += surfIndices.length * 2;
      for (let k = 0; k < surfIndices.length - 1; k++) {
        const t0 = topStart + k;
        const t1 = topStart + k + 1;
        const b0 = botStart + k;
        const b1 = botStart + k + 1;
        indices[ii++] = t0;
        indices[ii++] = b0;
        indices[ii++] = t1;
        indices[ii++] = t1;
        indices[ii++] = b0;
        indices[ii++] = b1;
      }
    };

    const topEdge: number[] = [];
    const bottomEdge: number[] = [];
    for (let c = 0; c < cols; c++) {
      topEdge.push(c);
      bottomEdge.push((rows - 1) * cols + c);
    }
    const leftEdge: number[] = [];
    const rightEdge: number[] = [];
    for (let r = 0; r < rows; r++) {
      leftEdge.push(r * cols);
      rightEdge.push(r * cols + (cols - 1));
    }

    addSkirtEdge(topEdge);
    addSkirtEdge(bottomEdge);
    addSkirtEdge(leftEdge);
    addSkirtEdge(rightEdge);

    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts.subarray(0, nextVert * 12), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices.subarray(0, ii), gl.STATIC_DRAW);
    indexCount = ii;
  }

  function rebuildOverlayTexture() {
    if (!gl || !overlayTex || !overlayCanvas) return;
    const w = overlayCanvas.width;
    const h = overlayCanvas.height;
    const ctx = overlayCanvas.getContext('2d');
    if (!ctx) return;

    const bounds = props.bounds;
    const lonSpan = bounds.maxLon - bounds.minLon;
    const latSpan = bounds.maxLat - bounds.minLat;
    const projX = (lon: number) => ((lon - bounds.minLon) / lonSpan) * w;
    const projY = (lat: number) => ((bounds.maxLat - lat) / latSpan) * h;

    ctx.clearRect(0, 0, w, h);

    // 1. Polity borders
    if (props.showBorders) {
      for (const pol of props.polities) {
        const fill = POLITY_COLORS[Math.abs(pol.c) % POLITY_COLORS.length];
        ctx.fillStyle = fill;
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.34)';
        ctx.lineWidth = 1.4;
        for (const ring of pol.rings) {
          if (ring.length < 3) continue;
          ctx.beginPath();
          for (let i = 0; i < ring.length; i++) {
            const x = projX(ring[i][0]);
            const y = projY(ring[i][1]);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    // 2. Ancient Rivers
    if (props.showRivers) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
      ctx.lineCap = 'round';
      for (const riv of props.rivers) {
        ctx.lineWidth = riv.rank <= 6 ? 2.2 : 1.4;
        for (const line of riv.lines) {
          if (line.length < 2) continue;
          ctx.beginPath();
          for (let i = 0; i < line.length; i++) {
            const x = projX(line[i][0]);
            const y = projY(line[i][1]);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
    }

    // 3. Roman Roads
    if (props.showRoads) {
      ctx.save();
      ctx.globalAlpha = props.year >= -312 ? 0.92 : 0.35;
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.84)';
      ctx.lineWidth = 1.65;
      ctx.lineCap = 'round';
      for (const road of props.roads) {
        ctx.setLineDash(road.cert === 'conjectured' ? [5, 4] : []);
        for (const line of road.lines) {
          if (line.length < 2) continue;
          ctx.beginPath();
          for (let i = 0; i < line.length; i++) {
            const x = projX(line[i][0]);
            const y = projY(line[i][1]);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 4. Active Tour route draped over terrain
    if (props.activeTour && props.activeTour.stops.length >= 2) {
      const placeMap = new Map(props.places.map((p) => [p.id, p]));
      const stopCoord = (st: (typeof props.activeTour.stops)[number]) =>
        st.site ? { lon: st.site.lon, lat: st.site.lat } : st.place ? placeMap.get(st.place) : undefined;
      ctx.save();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3.4;
      ctx.lineCap = 'round';
      for (let i = 0; i < props.activeTour.stops.length - 1; i++) {
        const a = stopCoord(props.activeTour.stops[i]);
        const b = stopCoord(props.activeTour.stops[i + 1]);
        if (!a || !b) continue;
        ctx.setLineDash(props.activeTour.stops[i + 1].sea ? [8, 6] : []);
        ctx.beginPath();
        ctx.moveTo(projX(a.lon), projY(a.lat));
        ctx.lineTo(projX(b.lon), projY(b.lat));
        ctx.stroke();
      }
      ctx.restore();
    }

    gl.bindTexture(gl.TEXTURE_2D, overlayTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, overlayCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  onMount(() => {
    const startSoftFallback = () => {
      gl = null;
      setSoftwareMode(true);
      queueMicrotask(() => {
        rebuildSoftwareGrid(props.bounds, props.landRings);
        drawSoftware3D();
      });
    };

    const glOpts: WebGLContextAttributes = {
      antialias: true,
      alpha: false,
      failIfMajorPerformanceCaveat: false,
    };
    const ctx = glCanvasRef
      ? glCanvasRef.getContext('webgl2', glOpts) ??
        glCanvasRef.getContext('webgl', glOpts) ??
        glCanvasRef.getContext('experimental-webgl', glOpts)
      : null;

    if (!ctx) {
      startSoftFallback();
    } else {
      gl = ctx as WebGLRenderingContext;
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SHADER);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SHADER);
      const prog = vs && fs ? gl.createProgram() : null;
      if (prog && vs && fs) {
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
      }
      if (!vs || !fs || !prog || !gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        if (prog && gl.getProgramInfoLog(prog)) {
          console.warn('Terrain program link error:', gl.getProgramInfoLog(prog));
        }
        startSoftFallback();
      } else {
        program = prog;
        locPosUv = gl.getAttribLocation(prog, 'aPosUv');
        locElevFlags = gl.getAttribLocation(prog, 'aElevFlags');
        locGradSkirtAO = gl.getAttribLocation(prog, 'aGradSkirtAO');
        locMvp = gl.getUniformLocation(prog, 'uMvp');
        locExag = gl.getUniformLocation(prog, 'uExag');
        locOverlayTex = gl.getUniformLocation(prog, 'uOverlayTex');
        locSunDir = gl.getUniformLocation(prog, 'uSunDir');
        locCamPos = gl.getUniformLocation(prog, 'uCamPos');
        locOverlayAlpha = gl.getUniformLocation(prog, 'uOverlayAlpha');

        vbo = gl.createBuffer();
        ibo = gl.createBuffer();
        overlayTex = gl.createTexture();
        overlayCanvas = document.createElement('canvas');
        overlayCanvas.width = 1024;
        overlayCanvas.height = 640;
      }
    }

    const ro = new ResizeObserver(() => {
      if (softwareMode()) {
        swDirty = true;
        drawSoftware3D();
      } else {
        drawScene();
      }
    });
    if (glCanvasRef) ro.observe(glCanvasRef);

    const onLoop = () => {
      if (autoOrbit()) {
        setYaw((y) => y + 0.0045);
        swDirty = true;
      }
      if (softwareMode()) {
        if (swDirty) drawSoftware3D();
      } else {
        drawScene();
      }
      rafId = requestAnimationFrame(onLoop);
    };
    rafId = requestAnimationFrame(onLoop);

    onCleanup(() => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (gl) {
        if (vbo) gl.deleteBuffer(vbo);
        if (ibo) gl.deleteBuffer(ibo);
        if (overlayTex) gl.deleteTexture(overlayTex);
        if (program) gl.deleteProgram(program);
      }
    });
  });

  // Load DEM & progressively upgrade on bounds change
  createEffect(() => {
    const b = props.bounds;
    void ensureDemForBounds(b, (upgradedLabel) => {
      setDemStatus(upgradedLabel);
      setDemRevision((n) => n + 1);
    }).then((initialLabel) => {
      setDemStatus(initialLabel);
      setDemRevision((n) => n + 1);
    });
  });

  // Rebuild 3D mesh when bounds, coastlines, or upgraded SRTM tiles arrive
  createEffect(() => {
    const b = props.bounds;
    const rings = props.landRings;
    const _rev = demRevision();
    if (softwareMode()) {
      rebuildSoftwareGrid(b, rings);
      drawSoftware3D();
    } else if (gl) {
      rebuildMesh(b, rings);
      drawScene();
    }
  });

  // Mark software 3D dirty whenever interactive controls or overlay layers change
  createEffect(() => {
    void yaw();
    void pitch();
    void dist();
    void exag();
    void sunPreset();
    if (softwareMode()) {
      swDirty = true;
    }
  });

  // Re-drape overlay texture when vector layers or bounds change
  createEffect(() => {
    void props.bounds;
    void props.polities;
    void props.rivers;
    void props.roads;
    void props.activeTour;
    void props.activeStopIdx;
    void props.showBorders;
    void props.showRivers;
    void props.showRoads;
    void props.year;
    if (softwareMode()) {
      swDirty = true;
    } else if (gl) {
      rebuildOverlayTexture();
      drawScene();
    }
  });

  function worldYForGeo(lon: number, lat: number, elevMeters: number): number {
    const b = props.bounds;
    const u = (lon - b.minLon) / (b.maxLon - b.minLon);
    const v = (b.maxLat - lat) / (b.maxLat - b.minLat);
    const mask = landMaskGrid();
    if (mask) {
      const cols = softwareMode() ? SW_COLS : GRID_COLS;
      const rows = softwareMode() ? SW_ROWS : GRID_ROWS;
      const c = Math.max(0, Math.min(cols - 1, Math.round(u * (cols - 1))));
      const r = Math.max(0, Math.min(rows - 1, Math.round(v * (rows - 1))));
      if (mask[r * cols + c] === 0) return 0;
    }
    return elevMeters * getMetersToWorld(b) * exag();
  }

  const projectedPins = createMemo<ProjectedPin[]>(() => {
    // React to camera/exag/dem/viewSize changes
    void yaw();
    void pitch();
    void dist();
    void exag();
    void demRevision();
    const sz = viewSize();
    const b = props.bounds;
    const { mvp } = currentMvpAndCam();
    const lonSpan = b.maxLon - b.minLon;
    const out: ProjectedPin[] = [];

    for (const p of props.places) {
      if (p.lon < b.minLon || p.lon > b.maxLon || p.lat < b.minLat || p.lat > b.maxLat) continue;
      const isVerse = props.versePlaceIds.has(p.id);
      const isSelected = props.selectedPlaceId === p.id;
      const isChapter = props.chapterPlaceIds.has(p.id);
      const isHovered = props.hoveredPlaceId === p.id;
      if (!isVerse && !isSelected && !isChapter && !props.showAllPlaces) continue;

      const u = (p.lon - b.minLon) / (b.maxLon - b.minLon);
      const v = (b.maxLat - p.lat) / (b.maxLat - b.minLat);
      const wx = (u - 0.5) * 2 * HALF_X;
      const wz = (v - 0.5) * 2 * HALF_Z;
      const elevMeters = sampleElevationMeters(p.lon, p.lat);
      const wy = worldYForGeo(p.lon, p.lat, elevMeters);
      const proj = projectPoint(mvp, wx, wy, wz, sz.w, sz.h);
      if (!proj.visible) continue;

      const showLabel =
        isVerse ||
        isSelected ||
        isChapter ||
        isHovered ||
        p.verses >= (lonSpan > 20 ? 30 : 8);

      out.push({
        place: p,
        screenX: proj.screenX,
        screenY: proj.screenY,
        elevMeters,
        depth: proj.depth,
        isVerse,
        isSelected,
        isChapter,
        isHovered,
        showLabel,
      });
    }

    // Back-to-front so nearer pins overlap farther pins cleanly
    out.sort((a, b2) => b2.depth - a.depth);
    return out.slice(-160);
  });

  const projectedTourStops = createMemo<ProjectedStop[]>(() => {
    void yaw();
    void pitch();
    void dist();
    void exag();
    void demRevision();
    const tour = props.activeTour;
    if (!tour) return [];
    const sz = viewSize();
    const b = props.bounds;
    const { mvp } = currentMvpAndCam();
    const placeMap = new Map(props.places.map((p) => [p.id, p]));
    const out: ProjectedStop[] = [];
    tour.stops.forEach((st, idx) => {
      const p = st.site ? { lon: st.site.lon, lat: st.site.lat } : st.place ? placeMap.get(st.place) : undefined;
      if (!p) return;
      const u = (p.lon - b.minLon) / (b.maxLon - b.minLon);
      const v = (b.maxLat - p.lat) / (b.maxLat - b.minLat);
      const wx = (u - 0.5) * 2 * HALF_X;
      const wz = (v - 0.5) * 2 * HALF_Z;
      const elev = sampleElevationMeters(p.lon, p.lat);
      const wy = worldYForGeo(p.lon, p.lat, elev);
      const proj = projectPoint(mvp, wx, wy, wz, sz.w, sz.h);
      if (!proj.visible) return;
      out.push({
        idx,
        screenX: proj.screenX,
        screenY: proj.screenY,
        isCurrent: props.activeStopIdx === idx,
      });
    });
    return out;
  });

  const activeHoverOrSelectedPin = createMemo(() => {
    const id = props.hoveredPlaceId ?? props.selectedPlaceId;
    if (!id) return null;
    return projectedPins().find((p) => p.place.id === id) ?? null;
  });

  function handlePointerDown(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('.atlas-3d-hud, .atlas-3d-pin-hit')) return;
    if (e.button === 2 || e.shiftKey) {
      dragMode = 'pan';
    } else if (e.button === 0) {
      dragMode = 'orbit';
    }
    dragLast = { x: e.clientX, y: e.clientY };
    suppressClick = false;
  }

  function handlePointerMove(e: PointerEvent) {
    if (dragMode === 'none') return;
    const dx = e.clientX - dragLast.x;
    const dy = e.clientY - dragLast.y;
    dragLast = { x: e.clientX, y: e.clientY };
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) suppressClick = true;

    if (dragMode === 'orbit') {
      setAutoOrbit(false);
      setYaw((y) => y - dx * 0.0085);
      setPitch((p) => Math.max(0.28, Math.min(1.46, p + dy * 0.0075)));
    } else if (dragMode === 'pan') {
      const sz = viewSize();
      const b = props.bounds;
      const lonSpan = b.maxLon - b.minLon;
      const latSpan = b.maxLat - b.minLat;
      // Rotate screen pan vector by current camera yaw
      const cy = Math.cos(yaw());
      const sy = Math.sin(yaw());
      const rx = dx * cy - dy * sy;
      const ry = dx * sy + dy * cy;
      props.onPanBounds((-rx / Math.max(200, sz.w)) * lonSpan, (ry / Math.max(150, sz.h)) * latSpan);
    }
  }

  function handlePointerUp() {
    if (suppressClick) {
      setTimeout(() => {
        suppressClick = false;
      }, 60);
    }
    dragMode = 'none';
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      props.onZoomBounds(e.deltaY > 0 ? 1.15 : 0.87);
      return;
    }
    const factor = e.deltaY > 0 ? 1.09 : 0.91;
    setDist((d) => Math.max(1.85, Math.min(6.4, d * factor)));
  }

  return (
    <div
      class="atlas-3d-wrap"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onContextMenu={(e) => e.preventDefault()}
      onWheel={handleWheel}
      onClick={() => {
        if (!suppressClick) props.onSelectPlace(null);
      }}
    >
      <canvas
        ref={glCanvasRef}
        class="atlas-3d-canvas"
        style={{ display: softwareMode() ? 'none' : 'block' }}
      />
      <Show when={softwareMode()}>
        <canvas ref={swCanvasRef} class="atlas-3d-canvas" />
      </Show>

      {/* Projected SVG Pin & Tour Stop Layer */}
      <svg
        class="atlas-3d-pins"
        viewBox={`0 0 ${viewSize().w} ${viewSize().h}`}
        aria-label="3D Topography Place Pins"
      >
        <For each={projectedTourStops()}>
          {(st) => (
            <g
              class="atlas-3d-pin-hit"
              transform={`translate(${st.screenX.toFixed(1)}, ${(st.screenY - 12).toFixed(1)})`}
              style={{ cursor: 'pointer', 'pointer-events': 'auto' }}
              onClick={(e) => {
                e.stopPropagation();
                props.onStepTour(st.idx);
              }}
            >
              <line x1="0" y1="7" x2="0" y2="12" stroke="#fbbf24" stroke-width="1.5" />
              <circle
                r={st.isCurrent ? 9 : 7}
                fill={st.isCurrent ? '#d97706' : '#0f172a'}
                stroke="#fbbf24"
                stroke-width="1.6"
              />
              <text
                y="3"
                text-anchor="middle"
                font-size="8.5"
                font-weight="700"
                fill="#fff"
              >
                {st.idx + 1}
              </text>
            </g>
          )}
        </For>

        <For each={projectedPins()}>
          {(pin) => {
            const fill = () =>
              pin.isVerse
                ? '#f59e0b'
                : pin.isSelected
                  ? '#10b981'
                  : pin.isChapter
                    ? '#38bdf8'
                    : '#cbd5e1';
            const radius = () =>
              pin.isVerse || pin.isSelected || pin.isHovered ? 4.8 : pin.isChapter ? 3.8 : 2.9;
            const stemH = () => (pin.isVerse || pin.isSelected ? 16 : 9);

            return (
              <g
                class="atlas-3d-pin-hit"
                transform={`translate(${pin.screenX.toFixed(1)}, ${pin.screenY.toFixed(1)})`}
                style={{ cursor: 'pointer', 'pointer-events': 'auto' }}
                onPointerEnter={() => props.onHoverPlace(pin.place.id)}
                onPointerLeave={() => {
                  if (props.hoveredPlaceId === pin.place.id) props.onHoverPlace(null);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClick) return;
                  props.onSelectPlace(pin.place.id);
                }}
              >
                <line
                  x1="0"
                  y1={-stemH()}
                  x2="0"
                  y2="0"
                  stroke={fill()}
                  stroke-width={pin.isVerse || pin.isSelected ? '1.6' : '1.1'}
                  stroke-opacity="0.88"
                />
                <circle r="1.8" cx="0" cy="0" fill={fill()} opacity="0.85" />
                <Show when={pin.isVerse || pin.isSelected || pin.isHovered}>
                  <circle
                    r={radius() + 4.5}
                    cx="0"
                    cy={-stemH()}
                    fill={fill()}
                    fill-opacity="0.22"
                  />
                </Show>
                <circle
                  cx="0"
                  cy={-stemH()}
                  r={radius()}
                  fill={fill()}
                  stroke="#0f172a"
                  stroke-width="1.2"
                />
                <Show when={pin.showLabel}>
                  <text
                    x={radius() + 4}
                    y={-stemH() + 3}
                    font-size={pin.isVerse || pin.isSelected ? '11' : '9.5'}
                    font-weight={pin.isVerse || pin.isSelected ? '700' : '600'}
                    fill="#f8fafc"
                    stroke="rgba(15, 23, 42, 0.88)"
                    stroke-width="2.6"
                    paint-order="stroke"
                  >
                    {pin.place.name}
                  </text>
                </Show>
              </g>
            );
          }}
        </For>
      </svg>

      {/* Top-Left Terrain Status + Live Elevation Pill */}
      <div class="atlas-3d-status">
        <span class="atlas-3d-badge">
          {demStatus()}
          {softwareMode() ? ' · 3D SW' : ''}
        </span>
        <Show when={activeHoverOrSelectedPin()}>
          {(pin) => (
            <span class="atlas-3d-elev-pill">
              <strong>{pin().place.name}</strong> · {formatElevation(pin().elevMeters)}
            </span>
          )}
        </Show>
      </div>

      {/* Bottom Floating Camera & Lighting HUD */}
      <div class="atlas-3d-hud" onClick={(e) => e.stopPropagation()}>
        <label class="atlas-3d-hud-group" title="Vertical Terrain Exaggeration">
          <span>Relief {exag().toFixed(1)}×</span>
          <input
            type="range"
            min="1.0"
            max="4.5"
            step="0.1"
            value={exag()}
            onInput={(e) => setExag(parseFloat(e.currentTarget.value))}
          />
        </label>

        <div class="atlas-3d-hud-group">
          <Sun size={11} />
          <button
            type="button"
            class={`btn btn-xs ${sunPreset() === 'nw' ? 'btn-primary' : ''}`}
            onClick={() => setSunPreset('nw')}
          >
            NW
          </button>
          <button
            type="button"
            class={`btn btn-xs ${sunPreset() === 'golden' ? 'btn-primary' : ''}`}
            onClick={() => setSunPreset('golden')}
          >
            Gold
          </button>
          <button
            type="button"
            class={`btn btn-xs ${sunPreset() === 'dawn' ? 'btn-primary' : ''}`}
            onClick={() => setSunPreset('dawn')}
          >
            Dawn
          </button>
        </div>

        <button
          type="button"
          class={`btn btn-xs ${autoOrbit() ? 'btn-primary' : ''}`}
          onClick={() => setAutoOrbit((v) => !v)}
          title="Toggle smooth 3D diorama turntable orbit"
        >
          {autoOrbit() ? <Pause size={11} /> : <Play size={11} />}
          Orbit
        </button>

        <button
          type="button"
          class="btn btn-xs"
          onClick={() => {
            setAutoOrbit(false);
            setYaw(0.32);
            setPitch(0.74);
            setDist(3.45);
          }}
          title="Reset 3D camera"
        >
          <RotateCcw size={11} />
        </button>

        <span class="atlas-3d-hint">
          <Compass size={11} /> Drag orbit · Shift+Drag pan · Wheel zoom
        </span>
      </div>
    </div>
  );
}
