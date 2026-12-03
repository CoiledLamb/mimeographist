import {
  GeneratedVectorDoc,
  GeneratorContext,
  GeneratorDefinition,
  VectorLayer,
} from '../types';
import { createDensitySampler } from '../engine/densityField';
import {
  buildKnockoutDistressLayer,
  buildVectorGritOverlay,
  createDistortionContext,
  distortPoint,
} from '../engine/distort';
import { clamp01, Noise2D, smoothstep } from '../engine/noise';
import { PRNG } from '../engine/prng';
import { fmt } from '../engine/vectorizer';

type DitherMode = 'atkinson' | 'floyd-steinberg' | 'stucki' | 'bayer-4' | 'bayer-8';
type SurfaceMode = 'silk-folds' | 'liquid-marble' | 'soft-wash' | 'exposure-only';

// Normalized Bayer ordered dithering matrices (values in 0..1)
const BAYER_4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
].map((v) => (v + 0.5) / 16);

const BAYER_8 = [
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
].map((v) => (v + 0.5) / 64);

/**
 * Watertight orthogonal grid-boundary contour tracer.
 *
 * Walks directed boundary edges between filled (`1`) and empty (`0`) cells using
 * a single 4-bit outgoing-direction mask per grid vertex (zero HashMaps/object churn).
 * Adjacent pixels merge seamlessly into closed rectilinear polygons with pure `H`/`V`
 * commands (zero hairline anti-aliasing cracks in Figma/Illustrator) and split cleanly
 * at diagonal checkerboard corners with no self-intersections.
 */
function traceBitmapGridToPathD(
  bits: Uint8Array,
  cols: number,
  rows: number,
  cellW: number,
  cellH: number,
  useDistort: boolean,
  distCtx: ReturnType<typeof createDistortionContext>
): { d: string; vertices: number } {
  const stride = cols + 1;
  const outMask = new Uint8Array(stride * (rows + 1));

  // Direction bits: 0=East(1), 1=South(2), 2=West(4), 3=North(8)
  // Clockwise winding around filled cells (interior is to the right of directed edge)
  for (let r = 0; r < rows; r++) {
    const rowOff = r * cols;
    const vRow0 = r * stride;
    const vRow1 = (r + 1) * stride;
    for (let c = 0; c < cols; c++) {
      if (bits[rowOff + c] === 0) continue;
      // Top edge: (c, r) -> (c+1, r) East
      if (r === 0 || bits[rowOff - cols + c] === 0) {
        outMask[vRow0 + c] |= 1;
      }
      // Right edge: (c+1, r) -> (c+1, r+1) South
      if (c === cols - 1 || bits[rowOff + c + 1] === 0) {
        outMask[vRow0 + c + 1] |= 2;
      }
      // Bottom edge: (c+1, r+1) -> (c, r+1) West
      if (r === rows - 1 || bits[rowOff + cols + c] === 0) {
        outMask[vRow1 + c + 1] |= 4;
      }
      // Left edge: (c, r+1) -> (c, r) North
      if (c === 0 || bits[rowOff + c - 1] === 0) {
        outMask[vRow1 + c] |= 8;
      }
    }
  }

  const dx = [1, 0, -1, 0];
  const dy = [0, 1, 0, -1];
  const parts: string[] = [];
  let totalVerts = 0;

  // Scratch coordinate arrays for current loop (reused across loops)
  const loopX: number[] = [];
  const loopY: number[] = [];
  const loopDir: number[] = [];

  for (let svy = 0; svy <= rows; svy++) {
    const baseIdx = svy * stride;
    for (let svx = 0; svx <= cols; svx++) {
      let m = outMask[baseIdx + svx];
      while (m !== 0) {
        // Pick lowest available outgoing direction bit
        let dir = 0;
        if (m & 1) dir = 0;
        else if (m & 2) dir = 1;
        else if (m & 4) dir = 2;
        else dir = 3;

        loopX.length = 0;
        loopY.length = 0;
        loopDir.length = 0;

        let vx = svx;
        let vy = svy;
        let curDir = dir;

        // Trace closed orthogonal contour
        let guard = 0;
        const maxSteps = (cols + 1) * (rows + 1) * 4;
        do {
          const vIdx = vy * stride + vx;
          outMask[vIdx] &= ~(1 << curDir);

          loopX.push(vx);
          loopY.push(vy);
          loopDir.push(curDir);

          vx += dx[curDir];
          vy += dy[curDir];
          if (vx === svx && vy === svy) break;

          const nextMask = outMask[vy * stride + vx];

          // Prefer right turn (keeps diagonal checkerboard pixels separated cleanly), then straight, then left
          const right = (curDir + 1) & 3;
          const straight = curDir;
          const left = (curDir + 3) & 3;

          if (nextMask & (1 << right)) {
            curDir = right;
          } else if (nextMask & (1 << straight)) {
            curDir = straight;
          } else if (nextMask & (1 << left)) {
            curDir = left;
          } else {
            break;
          }

          guard++;
        } while ((vx !== svx || vy !== svy) && guard < maxSteps);

        const n = loopX.length;
        if (n >= 4) {
          // Collapse collinear grid steps into corner vertices only
          const cx: number[] = [];
          const cy: number[] = [];
          for (let i = 0; i < n; i++) {
            const prevDir = loopDir[(i - 1 + n) % n];
            if (loopDir[i] !== prevDir) {
              cx.push(loopX[i]);
              cy.push(loopY[i]);
            }
          }

          const cn = cx.length;
          if (cn >= 4) {
            totalVerts += cn;
            if (!useDistort) {
              let seg = `M${fmt(cx[0] * cellW)} ${fmt(cy[0] * cellH)}`;
              for (let i = 1; i < cn; i++) {
                if (cy[i] === cy[i - 1]) {
                  seg += `H${fmt(cx[i] * cellW)}`;
                } else {
                  seg += `V${fmt(cy[i] * cellH)}`;
                }
              }
              seg += 'Z';
              parts.push(seg);
            } else {
              const p0 = distortPoint({ x: cx[0] * cellW, y: cy[0] * cellH }, distCtx);
              let seg = `M${fmt(p0.x)} ${fmt(p0.y)}`;
              for (let i = 1; i < cn; i++) {
                const pi = distortPoint({ x: cx[i] * cellW, y: cy[i] * cellH }, distCtx);
                seg += `L${fmt(pi.x)} ${fmt(pi.y)}`;
              }
              seg += 'Z';
              parts.push(seg);
            }
          }
        }

        m = outMask[baseIdx + svx];
      }
    }
  }

  return { d: parts.join(' '), vertices: totalVerts };
}

/**
 * Generates a continuous 0..1 ink-density field combining domain-warped silk/liquid
 * topography with the user's Exposure field (including uploaded custom photo masks).
 */
function buildToneGrid(
  cols: number,
  rows: number,
  width: number,
  height: number,
  seed: string,
  surface: SurfaceMode,
  flowScale: number,
  warpDepth: number,
  inkWeight: number,
  contrast: number,
  ditherNoise: number,
  densitySampler: (x: number, y: number) => number,
  exposureStrength: number,
  isCustomMask: boolean,
  rng: PRNG
): Float32Array {
  const nA = new Noise2D(`${seed}-bm-a`);
  const nB = new Noise2D(`${seed}-bm-b`);
  const nC = new Noise2D(`${seed}-bm-c`);
  const nD = new Noise2D(`${seed}-bm-d`);

  const grid = new Float32Array(cols * rows);
  const aspect = width / Math.max(1, height);
  const warp = (warpDepth / 100) * 1.45;
  const weightBias = (inkWeight - 50) / 82; // shifts midtone brightness cleanly
  const contrastPow = 0.55 + (contrast / 100) * 2.15;
  const jitterAmp = (ditherNoise / 100) * 0.24;
  const expMix = isCustomMask ? Math.max(0.75, exposureStrength) : exposureStrength;

  // Deterministic fold orientation for silk-folds & soft-wash
  const theta = rng.range(0, Math.PI * 2);
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const phaseX = rng.range(-4, 4);
  const phaseY = rng.range(-4, 4);

  for (let r = 0; r < rows; r++) {
    const ny = (r + 0.5) / rows;
    const rowOff = r * cols;

    for (let c = 0; c < cols; c++) {
      const nx = (c + 0.5) / cols;

      // Rotated aspect-preserving coordinates
      const u0 = (nx - 0.5) * aspect;
      const v0 = ny - 0.5;
      const rx = (u0 * cosT - v0 * sinT) * flowScale + phaseX;
      const ry = (u0 * sinT + v0 * cosT) * flowScale + phaseY;

      const expVal = densitySampler(nx, ny);
      let field = 0.5;

      if (surface === 'exposure-only') {
        field = expVal;
      } else if (surface === 'soft-wash') {
        // Broad velvet atmospheric gradient + gentle silk ripple
        const wx = nA.fbm(rx * 0.85, ry * 0.85, 3, 2.0, 0.52) * 0.45;
        const wy = nB.fbm(rx * 0.85 + 7.1, ry * 0.85 - 4.3, 3, 2.0, 0.52) * 0.45;
        const baseCloud = nC.fbm(rx * 0.72 + wx, ry * 0.72 + wy, 4, 2.0, 0.54) * 0.5 + 0.5;
        // Gentle directional sheen
        const sheen = 0.5 + 0.32 * Math.sin((u0 * cosT - v0 * sinT) * Math.PI * 1.15 + wx * 2.2);
        field = baseCloud * 0.66 + sheen * 0.34;
        field = field * (1 - expMix * 0.65) + expVal * (expMix * 0.65);
      } else if (surface === 'liquid-marble') {
        // Two-stage curl/domain-warped fluid ribbons & crisp caustic eddies
        const qx = nA.fbm(rx * 1.05, ry * 1.05, 3, 2.05, 0.54);
        const qy = nB.fbm(rx * 1.05 + 5.2, ry * 1.05 + 1.3, 3, 2.05, 0.54);
        const wx = nC.fbm(rx * 1.15 + qx * warp * 1.35 + 1.7, ry * 1.15 + qy * warp * 1.35 + 9.2, 4, 2.0, 0.54);
        const wy = nD.fbm(rx * 1.15 + qx * warp * 1.35 + 8.3, ry * 1.15 + qy * warp * 1.35 + 2.8, 4, 2.0, 0.54);

        const raw = nA.fbm(rx * 0.95 + wx * warp * 1.55, ry * 0.95 + wy * warp * 1.55, 4, 2.0, 0.5);
        // Sculpt both dark folded caustics and broad shaded pools with full highlight-to-shadow range
        const ridge = 1 - Math.abs(raw);
        const foldBand = Math.pow(clamp01(ridge), 2.15);
        const pool = smoothstep(-0.62, 0.62, raw);
        field = clamp01(pool * 0.58 + foldBand * 0.52 - 0.1);
        field = field * (1 - expMix * 0.48) + expVal * (expMix * 0.48);
      } else {
        // 'silk-folds' — Sweeping draped fabric / silk waves with airy luminous highlights & deep shadow valleys
        const qx = nA.fbm(rx * 0.82, ry * 0.64, 3, 2.0, 0.52);
        const qy = nB.fbm(rx * 0.82 + 4.7, ry * 0.64 - 3.1, 3, 2.0, 0.52);
        // Anisotropic stretch along fold axis creates broad sweeping fabric drapery
        const sx = rx * 1.15 + qx * warp * 1.35;
        const sy = ry * 0.68 + qy * warp * 1.35;
        const waveN = nC.fbm(sx, sy, 4, 2.0, 0.5);
        const wave = 0.5 + 0.5 * Math.sin((sx * 1.9 + waveN * 3.0) * Math.PI * 0.62);
        const crease = Math.pow(clamp01(1 - Math.abs(nD.fbm(sx * 0.85 + 3.2, sy * 0.85 - 2.1, 3, 2.0, 0.5))), 2.35);
        const macro = smoothstep(-0.65, 0.65, nB.fbm(rx * 0.46, ry * 0.46, 2, 2.0, 0.5));
        // Wide dynamic range: luminous highlight swells fade smoothly into deep caustic folds
        field = clamp01(wave * 0.48 + crease * 0.36 + macro * 0.34 - 0.14);
        field = field * (1 - expMix * 0.52) + expVal * (expMix * 0.52);
      }

      // Apply ink weight bias + smooth S-curve contrast shaping
      let v = clamp01(field + weightBias);
      if (contrastPow !== 1) {
        // Symmetric S-curve around 0.5 so highlights stay crisp and shadows stay rich
        const s = v < 0.5 ? 0.5 * Math.pow(2 * v, contrastPow) : 1 - 0.5 * Math.pow(2 * (1 - v), contrastPow);
        v = v * 0.25 + s * 0.75;
      }

      // Optional micro-jitter before dithering to dissolve synthetic banding
      if (jitterAmp > 0) {
        v = clamp01(v + (rng.next() - 0.5) * jitterAmp);
      }

      grid[rowOff + c] = v;
    }
  }

  return grid;
}

/**
 * Quantizes the 0..1 tone grid into `0..tones` discrete ink levels using either
 * serpentine error-diffusion (Atkinson, Floyd-Steinberg, Stucki) or ordered Bayer matrices.
 */
function quantizeDitherGrid(
  toneGrid: Float32Array,
  cols: number,
  rows: number,
  mode: DitherMode,
  tones: number
): Uint8Array {
  const levels = Math.max(1, Math.min(3, Math.round(tones)));
  const out = new Uint8Array(cols * rows);

  if (mode === 'bayer-4' || mode === 'bayer-8') {
    const mat = mode === 'bayer-4' ? BAYER_4 : BAYER_8;
    const mSize = mode === 'bayer-4' ? 4 : 8;
    const mMask = mSize - 1;
    for (let r = 0; r < rows; r++) {
      const rowOff = r * cols;
      const mRow = (r & mMask) * mSize;
      for (let c = 0; c < cols; c++) {
        const thresh = mat[mRow + (c & mMask)];
        const scaled = toneGrid[rowOff + c] * levels;
        const base = Math.floor(scaled);
        const frac = scaled - base;
        out[rowOff + c] = Math.min(levels, base + (frac > thresh ? 1 : 0));
      }
    }
    return out;
  }

  // Serpentine error-diffusion dithering (prevents directional diagonal streaking!)
  const buf = new Float32Array(toneGrid);

  for (let r = 0; r < rows; r++) {
    const ltr = (r & 1) === 0;
    const cStart = ltr ? 0 : cols - 1;
    const cEnd = ltr ? cols : -1;
    const step = ltr ? 1 : -1;
    const rowOff = r * cols;

    for (let c = cStart; c !== cEnd; c += step) {
      const idx = rowOff + c;
      const oldVal = clamp01(buf[idx]);
      const q = Math.round(oldVal * levels);
      out[idx] = q;
      const err = oldVal - q / levels;
      if (Math.abs(err) < 1e-4) continue;

      if (mode === 'atkinson') {
        // Bill Atkinson kernel (6/8 diffused -> punchy airy highlights & crisp darks)
        const e = err * 0.125;
        const c1 = c + step;
        const c2 = c + step * 2;
        const cm1 = c - step;
        if (c1 >= 0 && c1 < cols) buf[rowOff + c1] += e;
        if (c2 >= 0 && c2 < cols) buf[rowOff + c2] += e;
        if (r + 1 < rows) {
          const r1 = rowOff + cols;
          if (cm1 >= 0 && cm1 < cols) buf[r1 + cm1] += e;
          buf[r1 + c] += e;
          if (c1 >= 0 && c1 < cols) buf[r1 + c1] += e;
        }
        if (r + 2 < rows) {
          buf[rowOff + cols * 2 + c] += e;
        }
      } else if (mode === 'floyd-steinberg') {
        // Classic serpentine Floyd-Steinberg (7/16, 3/16, 5/16, 1/16)
        const c1 = c + step;
        const cm1 = c - step;
        if (c1 >= 0 && c1 < cols) buf[rowOff + c1] += err * (7 / 16);
        if (r + 1 < rows) {
          const r1 = rowOff + cols;
          if (cm1 >= 0 && cm1 < cols) buf[r1 + cm1] += err * (3 / 16);
          buf[r1 + c] += err * (5 / 16);
          if (c1 >= 0 && c1 < cols) buf[r1 + c1] += err * (1 / 16);
        }
      } else {
        // Stucki wide 12-neighbor kernel (/42) — silky organic fluid stipple
        const inv42 = err / 42;
        const c1 = c + step;
        const c2 = c + step * 2;
        const cm1 = c - step;
        const cm2 = c - step * 2;
        if (c1 >= 0 && c1 < cols) buf[rowOff + c1] += inv42 * 8;
        if (c2 >= 0 && c2 < cols) buf[rowOff + c2] += inv42 * 4;
        if (r + 1 < rows) {
          const r1 = rowOff + cols;
          if (cm2 >= 0 && cm2 < cols) buf[r1 + cm2] += inv42 * 2;
          if (cm1 >= 0 && cm1 < cols) buf[r1 + cm1] += inv42 * 4;
          buf[r1 + c] += inv42 * 8;
          if (c1 >= 0 && c1 < cols) buf[r1 + c1] += inv42 * 4;
          if (c2 >= 0 && c2 < cols) buf[r1 + c2] += inv42 * 2;
        }
        if (r + 2 < rows) {
          const r2 = rowOff + cols * 2;
          if (cm2 >= 0 && cm2 < cols) buf[r2 + cm2] += inv42 * 1;
          if (cm1 >= 0 && cm1 < cols) buf[r2 + cm1] += inv42 * 2;
          buf[r2 + c] += inv42 * 4;
          if (c1 >= 0 && c1 < cols) buf[r2 + c1] += inv42 * 2;
          if (c2 >= 0 && c2 < cols) buf[r2 + c2] += inv42 * 1;
        }
      }
    }
  }

  return out;
}

export const bitmapDitherGenerator: GeneratorDefinition = {
  id: 'bitmap-dither',
  code: '05',
  name: 'BITMAP DITHER',
  shortName: 'BITMAP',
  description: '1-bit error-diffusion & Bayer dithered silk, liquid folds, and custom image masks.',
  subStyleKey: 'ditherMode',
  controls: [
    {
      type: 'select',
      key: 'ditherMode',
      label: 'DITHER ENGINE',
      defaultValue: 'atkinson',
      options: [
        { value: 'atkinson', label: 'ATKINSON 1-BIT' },
        { value: 'floyd-steinberg', label: 'FLOYD-STEINBERG' },
        { value: 'stucki', label: 'STUCKI SILK' },
        { value: 'bayer-4', label: 'BAYER 4×4' },
        { value: 'bayer-8', label: 'BAYER 8×8' },
      ],
    },
    {
      type: 'select',
      key: 'surface',
      label: 'SURFACE FIELD',
      defaultValue: 'silk-folds',
      options: [
        { value: 'silk-folds', label: 'SILK FOLDS' },
        { value: 'liquid-marble', label: 'LIQUID MARBLE' },
        { value: 'soft-wash', label: 'SOFT WASH' },
        { value: 'exposure-only', label: 'EXPOSURE / MASK' },
      ],
    },
    { type: 'range', key: 'pixelSize', label: 'PIXEL SIZE', min: 2.0, max: 12, step: 0.5, defaultValue: 3.5, unit: 'px' },
    { type: 'range', key: 'flowScale', label: 'FOLD SCALE', min: 0.6, max: 5.0, step: 0.1, defaultValue: 1.8 },
    { type: 'range', key: 'warpDepth', label: 'LIQUID WARP', min: 0, max: 100, step: 1, defaultValue: 68, unit: '%' },
    { type: 'range', key: 'inkWeight', label: 'INK WEIGHT', min: 10, max: 90, step: 1, defaultValue: 48, unit: '%' },
    { type: 'range', key: 'contrast', label: 'CONTRAST', min: 10, max: 100, step: 1, defaultValue: 58, unit: '%' },
    { type: 'range', key: 'ditherNoise', label: 'GRAIN JITTER', min: 0, max: 60, step: 1, defaultValue: 10, unit: '%' },
    { type: 'range', key: 'tones', label: 'TONAL LEVELS', min: 1, max: 3, step: 1, defaultValue: 1 },
  ],
  generate(ctx: GeneratorContext): GeneratedVectorDoc {
    const t0 = performance.now();
    const { width, height, seed, params, density, customDensityMap, distortion, skipPostOverlays } = ctx;

    const ditherMode = String(params.ditherMode ?? 'atkinson') as DitherMode;
    const surface = String(params.surface ?? 'silk-folds') as SurfaceMode;
    const pixelSize = Math.max(2.0, Number(params.pixelSize ?? 3.5));
    const flowScale = Number(params.flowScale ?? 1.8);
    const warpDepth = Number(params.warpDepth ?? 68);
    const inkWeight = Number(params.inkWeight ?? 48);
    const contrast = Number(params.contrast ?? 58);
    const ditherNoise = Number(params.ditherNoise ?? 10);
    const tones = Math.max(1, Math.min(3, Math.round(Number(params.tones ?? 1))));

    const rng = new PRNG(`${seed}-bitmap`);
    const distCtx = createDistortionContext(width, height, seed, distortion);
    const useDistort = distCtx.active;

    // Cap logical grid cell budget (~76,000 cells) so fine 3px stipple stays velvety & 2400×2400 stays fast
    let cols = Math.max(24, Math.round(width / pixelSize));
    let rows = Math.max(24, Math.round(height / pixelSize));
    const maxCells = 76000;
    if (cols * rows > maxCells) {
      const shrink = Math.sqrt(maxCells / (cols * rows));
      cols = Math.max(24, Math.round(cols * shrink));
      rows = Math.max(24, Math.round(rows * shrink));
    }
    const cellW = width / cols;
    const cellH = height / rows;

    const densitySampler = createDensitySampler(width, height, seed, density, customDensityMap);
    const isCustomMask = density.mode === 'custom-image' && Boolean(customDensityMap);
    const expStrength = smoothstep(0, 100, density.strength);

    const toneGrid = buildToneGrid(
      cols,
      rows,
      width,
      height,
      seed,
      surface,
      flowScale,
      warpDepth,
      inkWeight,
      contrast,
      ditherNoise,
      densitySampler.sample,
      expStrength,
      isCustomMask,
      rng
    );

    const quant = quantizeDitherGrid(toneGrid, cols, rows, ditherMode, tones);
    const layers: VectorLayer[] = [];

    // Emit tone layers from lightest accent -> darkest primary ink so dark ink prints cleanly on top
    const levelBits = new Uint8Array(cols * rows);
    for (let lvl = 1; lvl <= tones; lvl++) {
      let hasAny = false;
      for (let i = 0; i < quant.length; i++) {
        const hit = quant[i] === lvl ? 1 : 0;
        levelBits[i] = hit;
        if (hit) hasAny = true;
      }
      if (!hasAny) continue;

      const traced = traceBitmapGridToPathD(levelBits, cols, rows, cellW, cellH, useDistort, distCtx);
      if (!traced.d) continue;

      // Darkest level (`lvl === tones`) gets primary ink `toneIndex = 0`
      const toneIndex =
        tones === 1
          ? 0
          : tones === 2
          ? lvl === 2
            ? 0
            : 1
          : lvl === 3
          ? 0
          : lvl === 2
          ? 1
          : 2;

      layers.push({
        id: `bitmap-tone-${toneIndex}`,
        toneIndex,
        fill: true,
        fillRule: 'evenodd',
        paths: [traced.d],
        vertexCount: traced.vertices,
      });
    }

    // Optional post-process extra dust & alpha knockout distress
    if (!skipPostOverlays) {
      const gritLayer = buildVectorGritOverlay(width, height, seed, distortion.grainOverlay);
      if (gritLayer) layers.push(gritLayer);
      const koLayer = buildKnockoutDistressLayer(width, height, seed, distortion.knockoutDistress);
      if (koLayer) layers.push(koLayer);
    }

    const pathCount = layers.reduce((acc, l) => acc + l.paths.length, 0);
    const vertexCount = layers.reduce((acc, l) => acc + l.vertexCount, 0);
    return {
      width,
      height,
      layers,
      stats: {
        pathCount,
        vertexCount,
        computeMs: Math.max(1, Math.round(performance.now() - t0)),
      },
    };
  },
};
