import {
  GeneratedVectorDoc,
  GeneratorContext,
  GeneratorDefinition,
  Point2D,
  VectorLayer,
} from '../types';
import {
  buildOrganicSpeckD,
  createDensitySampler,
  generateStratifiedPoints,
} from '../engine/densityField';
import {
  buildKnockoutDistressLayer,
  buildVectorGritOverlay,
  createDistortionContext,
  distortPoint,
} from '../engine/distort';
import { clamp01, Noise2D } from '../engine/noise';
import { PRNG } from '../engine/prng';
import { fmt, pointsToBezierPathD, pointsToPathD } from '../engine/vectorizer';

/**
 * Builds an organic ink-bleed / dry-transfer halftone dot sampled against ONE shared
 * continuous paper-tooth noise field, so neighboring dots bleed and erode along the
 * exact same underlying paper fibers.
 *
 * Encoded as a smooth C1 quadratic Bezier blob (not a sharp hexagonal polygon!),
 * with dry-transfer edge chipping when flaking wear bites into the dot.
 */
function buildPaperToothDot(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotRad: number,
  wear: number,
  flakeEdge: number, // 0..1 local flaking pressure near dry-transfer rub-off cracks
  paperTooth: Noise2D,
  rng: PRNG
): { d: string; verts: number } {
  // Clean compact 2-arc SVG circle when wear is off and shape is circular
  if (wear < 0.04 && flakeEdge < 0.08 && Math.abs(rx - ry) < 0.08) {
    const r = Math.max(0.45, rx);
    const rStr = fmt(r);
    return {
      d: `M${fmt(cx - r)} ${fmt(cy)}a${rStr} ${rStr} 0 1 0 ${fmt(r * 2)} 0a${rStr} ${rStr} 0 1 0 ${fmt(-r * 2)} 0Z`,
      verts: 4,
    };
  }

  const sides = rx > 4.2 ? 7 : 6;
  const ca = Math.cos(rotRad);
  const sa = Math.sin(rotRad);
  const pts: Point2D[] = new Array(sides);

  const toothFreq = 0.085;
  // Sheared/chipped dry-transfer bite right along flaking rub-off borders
  const chipIdx =
    (wear > 0.22 || flakeEdge > 0.18) && rng.next() < wear * 0.35 + flakeEdge * 0.78
      ? Math.floor(rng.next() * sides)
      : -1;
  const chipDepth = chipIdx >= 0 ? rng.range(0.38, 0.78) * Math.max(wear * 0.8, flakeEdge) : 0;
  const chipSpan2 = flakeEdge > 0.45 && chipIdx >= 0 ? (chipIdx + 1) % sides : -1;

  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const baseLx = Math.cos(a) * rx;
    const baseLy = Math.sin(a) * ry;
    const wx = cx + baseLx * ca - baseLy * sa;
    const wy = cy + baseLx * sa + baseLy * ca;

    const fiber = paperTooth.fbm(wx * toothFreq, wy * toothFreq * 1.35, 2) - 0.5;
    let radMod = 1 + fiber * (0.68 * wear) + rng.range(-0.08, 0.08) * wear;
    if (i === chipIdx) {
      radMod *= 1 - chipDepth;
    } else if (i === chipSpan2) {
      radMod *= 1 - chipDepth * 0.65;
    }

    const lx = baseLx * radMod;
    const ly = baseLy * radMod;
    pts[i] = {
      x: cx + lx * ca - ly * sa,
      y: cy + lx * sa + ly * ca,
    };
  }

  return { d: pointsToBezierPathD(pts, true), verts: sides };
}

export const halftoneTransferGenerator: GeneratorDefinition = {
  id: 'halftone-transfer',
  name: 'HALFTONE // DRY TRANSFER & NEWSPRINT',
  shortName: 'HALFTONE',
  code: '03',
  subStyleKey: 'pattern',
  description:
    '1-bit distressed dry-transfer dot screens, elliptical newsprint halftones, fine stochastic FM grain, tapered scanlines, and copperplate engraved cross-hatching.',
  controls: [
    {
      type: 'select',
      key: 'pattern',
      label: 'SCREEN PATTERN',
      defaultValue: 'dry-dots',
      options: [
        { value: 'dry-dots', label: 'DRY-TRANSFER DOTS' },
        { value: 'newsprint', label: 'NEWSPRINT ELLIPSE' },
        { value: 'stochastic-fm', label: 'STOCHASTIC FM' },
        { value: 'scanlines', label: 'MOD SCANLINES' },
        { value: 'crosshatch', label: 'ENGRAVED HATCH' },
      ],
    },
    { type: 'range', key: 'density', label: 'SCREEN LPI', min: 14, max: 88, step: 2, defaultValue: 44 },
    { type: 'range', key: 'angle', label: 'SCREEN ANGLE', min: 0, max: 90, step: 1, defaultValue: 45, unit: '°' },
    { type: 'range', key: 'inkGain', label: 'INK GAIN / BLEED', min: 0, max: 100, step: 1, defaultValue: 34, unit: '%' },
    { type: 'range', key: 'dotWear', label: 'DRY-TRANSFER WEAR', min: 0, max: 100, step: 1, defaultValue: 46, unit: '%' },
    { type: 'range', key: 'flaking', label: 'FLAKING DROPOUT', min: 0, max: 100, step: 1, defaultValue: 26, unit: '%' },
    { type: 'range', key: 'gridWarp', label: 'PAPER WARP', min: 0, max: 100, step: 1, defaultValue: 14, unit: '%' },
    { type: 'range', key: 'contrast', label: 'TONAL CONTRAST', min: 15, max: 100, step: 1, defaultValue: 64, unit: '%' },
    { type: 'range', key: 'tones', label: 'TONAL LEVELS', min: 1, max: 4, step: 1, defaultValue: 1 },
  ],
  generate(ctx: GeneratorContext): GeneratedVectorDoc {
    const t0 = performance.now();
    const { width, height, seed, params, density: densityField, customDensityMap, distortion } = ctx;

    const pattern = String(params.pattern ?? 'dry-dots');
    const screenLpi = Math.round(Number(params.density ?? 44));
    const angleDeg = Number(params.angle ?? 45);
    const inkGain = Number(params.inkGain ?? 34) / 100;
    const dotWear = Number(params.dotWear ?? 46) / 100;
    const flaking = Number(params.flaking ?? 26) / 100;
    const gridWarp = Number(params.gridWarp ?? 14) / 100;
    const contrast = Number(params.contrast ?? 64) / 100;
    const tones = Math.max(1, Math.min(4, Math.round(Number(params.tones ?? 1))));

    const rng = new PRNG(`${seed}:halftone-transfer`);
    const warpNoise = new Noise2D(`${seed}:ht-warp`);
    const flakeNoise = new Noise2D(`${seed}:ht-flake`);
    const paperTooth = new Noise2D(`${seed}:ht-paper-tooth`);
    const densitySampler = createDensitySampler(width, height, seed, densityField, customDensityMap);
    const distCtx = createDistortionContext(width, height, seed, distortion);

    const aspect = width / height;

    const sampleTone = (x: number, y: number): number => {
      const u = clamp01(x / width);
      const v = clamp01(y / height);
      const raw = densitySampler.sample(u, v);
      const shaped = (raw - 0.5) * (0.75 + contrast * 1.85) + 0.5;
      return clamp01(shaped);
    };

    /**
     * Evaluates authentic Letraset / dry-transfer rub-off flaking field:
     * combines irregular bald rub patches with subtle directional scuff streaks,
     * returning high `edgePressure` along rub-off rims so border dots get visibly sheared/chipped.
     */
    const evalFlaking = (x: number, y: number, val: number): { dropped: boolean; edgePressure: number } => {
      if (flaking <= 0.01) return { dropped: false, edgePressure: 0 };
      const u = (x / width) * aspect;
      const v = y / height;
      const broadPatch = flakeNoise.fbm(u * 4.4 + 3.2, v * 4.4 + 7.8, 3);
      const rubStreak = flakeNoise.fbm(u * 10.5 + v * 3.1 + 1.4, v * 3.6 + 5.9, 2);
      const patch = broadPatch * 0.68 + rubStreak * 0.32;
      // Calibrated against FBM distribution (~0.28..0.72) so 35% flaking creates genuine rub-off voids!
      const vulnerability = 1 - val * 0.26;
      const thresh = (0.21 + flaking * 0.38) * vulnerability;
      if (patch < thresh) {
        const depth = clamp01((thresh - patch) / 0.09);
        return { dropped: rng.next() < 0.62 + depth * 0.34, edgePressure: 1 };
      }
      const margin = patch - thresh;
      const edgePressure = margin < 0.11 ? (1 - margin / 0.11) * Math.min(1, flaking * 1.4) : 0;
      return { dropped: false, edgePressure };
    };

    const warpPos = (x: number, y: number, step: number, isLinePattern = false): Point2D => {
      let px = x;
      let py = y;
      if (gridWarp > 0.01) {
        // Broader, gentler paper curl on engraved/scanline patterns (prevents wiggly noodle lines!)
        const freq = isLinePattern ? 1.15 : 2.35;
        const u = (x / width) * freq * aspect + 2.1;
        const v = (y / height) * freq + 5.7;
        const amp = gridWarp * step * (isLinePattern ? 1.05 : 2.1);
        px += (warpNoise.fbm(u, v, 3) - 0.5) * 2 * amp;
        py += (warpNoise.fbm(u + 6.1, v + 1.9, 3) - 0.5) * 2 * amp;
      }
      if (dotWear > 0.01) {
        const slipScale = isLinePattern ? 0.055 : 0.15;
        px += paperTooth.simplex(x * 0.04, y * 0.04) * step * dotWear * slipScale;
        py += paperTooth.simplex(x * 0.04 + 5.3, y * 0.04 + 2.1) * step * dotWear * slipScale;
      }
      return distCtx.active ? distortPoint({ x: px, y: py }, distCtx) : { x: px, y: py };
    };

    const buckets: { paths: string[]; verts: number }[] = Array.from({ length: tones }, () => ({
      paths: [],
      verts: 0,
    }));

    const pickBucket = (val: number): number => {
      if (tones === 1) return 0;
      // Subtle stochastic jitter prevents razor-sharp grey-vs-black posterized wall when tones > 1
      const jittered = clamp01(1 - val + (rng.next() - 0.5) * 0.14);
      return Math.min(tones - 1, Math.floor(jittered * tones));
    };

    const minRadius = Math.max(0.45, Math.sqrt(Math.max(0, distortion.minSpeckArea) / Math.PI) * 0.55);

    if (pattern === 'scanlines' || pattern === 'crosshatch') {
      const isHatch = pattern === 'crosshatch';
      // Classic copperplate engraving crosses at ~62° (lozenge diamond cross-hatch, not harsh 90° wire fence!)
      const angles = isHatch ? [angleDeg, angleDeg + 62] : [angleDeg];
      const diag = Math.hypot(width, height);
      const lineCount = Math.max(16, Math.round(screenLpi * (isHatch ? 0.96 : 1.15)));
      const step = diag / lineCount;
      const samplesPerLine = 108;

      angles.forEach((deg, passIdx) => {
        const rad = (deg * Math.PI) / 180;
        const ca = Math.cos(rad);
        const sa = Math.sin(rad);
        const nx = -sa;
        const ny = ca;
        const cx = width * 0.5;
        const cy = height * 0.5;
        const minValForPass = passIdx === 0 ? 0.10 : 0.40;
        const sampleSpacing = (diag * 1.15) / samplesPerLine;

        for (let i = -Math.ceil(lineCount * 0.65); i <= Math.ceil(lineCount * 0.65); i++) {
          const offset = i * step;
          const spinePts: { x: number; y: number; hw: number }[] = [];
          let runMaxVal = 0;

          const flushRun = () => {
            if (spinePts.length >= 2) {
              const n = spinePts.length;
              const topPts: Point2D[] = [];
              const botPts: Point2D[] = [];
              const tipExtend = Math.min(step * 1.1, sampleSpacing * 0.85);

              // Sharp needle-tapered burin entry apex (zero blunt flat stubs!)
              const first = spinePts[0];
              topPts.push({ x: first.x - ca * tipExtend, y: first.y - sa * tipExtend });

              for (let k = 0; k < n; k++) {
                const sp = spinePts[k];
                const endTaper =
                  n <= 3
                    ? Math.sin(((k + 0.5) / n) * Math.PI)
                    : Math.min(1, (k + 0.55) / 2.2) * Math.min(1, (n - 0.45 - k) / 2.2);
                const hw = sp.hw * endTaper;
                topPts.push({ x: sp.x + nx * hw, y: sp.y + ny * hw });
                botPts.push({ x: sp.x - nx * hw, y: sp.y - ny * hw });
              }

              // Sharp needle-tapered burin lift apex
              const last = spinePts[n - 1];
              topPts.push({ x: last.x + ca * tipExtend, y: last.y + sa * tipExtend });

              const poly = [...topPts, ...botPts.reverse()];
              const bIdx = pickBucket(runMaxVal);
              buckets[bIdx].paths.push(pointsToPathD(poly, true));
              buckets[bIdx].verts += poly.length;
            }
            spinePts.length = 0;
            runMaxVal = 0;
          };

          for (let s = 0; s <= samplesPerLine; s++) {
            const along = (s / samplesPerLine - 0.5) * diag * 1.15;
            const bx = cx + along * ca - offset * sa;
            const by = cy + along * sa + offset * ca;

            if (bx < -step * 2 || bx > width + step * 2 || by < -step * 2 || by > height + step * 2) {
              flushRun();
              continue;
            }

            const val = sampleTone(bx, by);
            const flk = evalFlaking(bx, by, val);
            // Smooth zero-start ramp eliminates abrupt cross-hatch wall & coarse rectangular hole cutouts
            if (val <= minValForPass || flk.dropped) {
              flushRun();
              continue;
            }

            const normVal = clamp01((val - minValForPass) / (1 - minValForPass));
            const flakeThin = 1 - flk.edgePressure * 0.55;
            const gainBoost = 1 + inkGain * 0.36;
            const toothMod = 1 + (paperTooth.fbm(bx * 0.085, by * 0.085, 2) - 0.5) * dotWear * 0.42;
            const maxHalfFrac = isHatch ? (passIdx === 0 ? 0.20 : 0.17) : 0.42;
            const halfThick =
              step * maxHalfFrac * Math.pow(normVal, isHatch ? 1.02 : 1.08) * gainBoost * toothMod * flakeThin;

            if (halfThick < 0.22) {
              flushRun();
              continue;
            }

            const wPt = warpPos(bx, by, step, true);
            spinePts.push({ x: wPt.x, y: wPt.y, hw: halfThick });
            if (val > runMaxVal) runMaxVal = val;
          }
          flushRun();
        }
      });
    } else if (pattern === 'stochastic-fm') {
      // Fine crystalline blue-noise FM screening (spatial density builds tone, not coarse pebbles!)
      const targetCells = Math.min(6200, Math.round(screenLpi * screenLpi * 2.45));
      const baseR = Math.max(0.55, (Math.min(width, height) / screenLpi) * (0.095 + inkGain * 0.075));
      const shapeRng = rng.fork('fm-shape');

      const pts = generateStratifiedPoints(
        width,
        height,
        targetCells,
        `${seed}:fm-pts`,
        (u, v, prng) => {
          const x = u * width;
          const y = v * height;
          const val = sampleTone(x, y);
          if (val < 0.05 || evalFlaking(x, y, val).dropped) return false;
          return prng.next() < Math.pow(val, 1.12);
        }
      );

      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const val = sampleTone(p.x, p.y);
        const wPt = warpPos(p.x, p.y, baseR * 2.4);
        const r = Math.max(minRadius * 0.85, baseR * shapeRng.range(0.45, 0.88 + val * 0.58));
        const res = buildOrganicSpeckD(
          wPt,
          r,
          shapeRng.range(1.0, 1.24 + dotWear * 0.3),
          shapeRng.range(0, Math.PI * 2),
          shapeRng
        );
        const bIdx = pickBucket(val);
        buckets[bIdx].paths.push(res.d);
        buckets[bIdx].verts += res.verts;
      }
    } else {
      // Rotated halftone grid: 'dry-dots' or 'newsprint' (shared paper-tooth Bezier ink dots)
      const diag = Math.hypot(width, height);
      const step = Math.min(width, height) / screenLpi;
      const halfCount = Math.ceil((diag * 0.65) / step);
      const rad = (angleDeg * Math.PI) / 180;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      const cx = width * 0.5;
      const cy = height * 0.5;

      const maxScale = 0.5 + inkGain * 0.28;

      for (let gy = -halfCount; gy <= halfCount; gy++) {
        for (let gx = -halfCount; gx <= halfCount; gx++) {
          const lx = gx * step;
          const ly = gy * step;
          const bx = cx + lx * ca - ly * sa;
          const by = cy + lx * sa + ly * ca;

          if (bx < -step || bx > width + step || by < -step || by > height + step) continue;

          const val = sampleTone(bx, by);
          if (val < 0.07) continue;

          const flk = evalFlaking(bx, by, val);
          if (flk.dropped) continue;

          const pt = warpPos(bx, by, step);
          const baseRadius = step * maxScale * Math.pow(val, 0.84);
          if (baseRadius < minRadius) continue;

          const bIdx = pickBucket(val);

          if (pattern === 'newsprint') {
            const rx = baseRadius * 1.18;
            const ry = baseRadius * 0.78;
            const res = buildPaperToothDot(
              pt.x,
              pt.y,
              rx,
              ry,
              rad,
              dotWear,
              flk.edgePressure,
              paperTooth,
              rng
            );
            buckets[bIdx].paths.push(res.d);
            buckets[bIdx].verts += res.verts;
          } else {
            const res = buildPaperToothDot(
              pt.x,
              pt.y,
              baseRadius,
              baseRadius,
              rad,
              dotWear,
              flk.edgePressure,
              paperTooth,
              rng
            );
            buckets[bIdx].paths.push(res.d);
            buckets[bIdx].verts += res.verts;
          }
        }
      }
    }

    const layers: VectorLayer[] = [];
    const toneMap: number[][] = [[0], [0, 2], [0, 1, 3], [0, 1, 2, 3]];
    const toneOrder = toneMap[tones - 1];

    for (let i = tones - 1; i >= 0; i--) {
      const b = buckets[i];
      if (b.paths.length > 0) {
        layers.push({
          id: `halftone-tone-${i + 1}`,
          toneIndex: toneOrder[i],
          fill: true,
          fillRule: 'nonzero',
          paths: [b.paths.join(' ')],
          vertexCount: b.verts,
        });
      }
    }

    if (!ctx.skipPostOverlays) {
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
        computeMs: Math.round(performance.now() - t0),
      },
    };
  },
};
