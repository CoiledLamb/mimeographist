import {
  GeneratedVectorDoc,
  GeneratorContext,
  GeneratorDefinition,
  Point2D,
  VectorLayer,
} from '../types';
import {
  buildOrganicDustCluster,
  createDensitySampler,
  generateStratifiedPoints,
} from '../engine/densityField';
import {
  buildKnockoutDistressLayer,
  buildVectorGritOverlay,
  createDistortionContext,
  distortPoint,
} from '../engine/distort';
import { clamp01, Noise2D, smoothstep } from '../engine/noise';
import { PRNG } from '../engine/prng';
import { extractFilledContours, extractIsolines, pointsToPathD } from '../engine/vectorizer';

/**
 * Parses simple `M x y L x y ...` or `M x y Q ...` isoline path strings into polylines
 * or converts raw isoline chains into broken, variable-width organic pigment-pooling rims
 * (eliminating uniform "topographic contour map" stroke lines on archival washes).
 */
function buildBrokenWashRims(
  field: Float32Array,
  cols: number,
  rows: number,
  width: number,
  height: number,
  thresholds: number[],
  simplifyTol: number,
  rimNoise: Noise2D,
  transform?: (p: Point2D) => Point2D
): { paths: string[]; verts: number } {
  const outPaths: string[] = [];
  let outVerts = 0;

  for (let ti = 0; ti < thresholds.length; ti++) {
    const iso = extractIsolines(field, cols, rows, width, height, thresholds[ti], {
      simplifyTolerance: simplifyTol,
      smoothPasses: 0,
      minLength: 18,
    });

    for (let pi = 0; pi < iso.paths.length; pi++) {
      // Parse polyline vertices from M/L path string
      const nums = iso.paths[pi].match(/-?\d+(?:\.\d+)?/g);
      if (!nums || nums.length < 6) continue;
      const pts: Point2D[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        pts.push({ x: parseFloat(nums[i]), y: parseFloat(nums[i + 1]) });
      }
      if (pts.length < 3) continue;

      const leftSide: Point2D[] = [];
      const rightSide: Point2D[] = [];

      const flushRim = () => {
        if (leftSide.length >= 2) {
          const poly = [...leftSide, ...rightSide.reverse()];
          outPaths.push(pointsToPathD(poly, true));
          outVerts += poly.length;
        }
        leftSide.length = 0;
        rightSide.length = 0;
      };

      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        // Organic drying-edge mask: pools darkly on outward dry edges, breaks cleanly to 0 on wet blooms
        const pool = rimNoise.fbm(p.x * 0.014 + ti * 5.7, p.y * 0.014 + pi * 0.31, 3);
        const strength = smoothstep(0.36, 0.78, pool);
        if (strength < 0.06) {
          flushRim();
          continue;
        }

        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(pts.length - 1, i + 1)];
        const tx = next.x - prev.x;
        const ty = next.y - prev.y;
        const tl = Math.hypot(tx, ty) || 1;
        const nx = -ty / tl;
        const ny = tx / tl;

        const hw = (0.35 + strength * 1.45) * (ti === 0 ? 1.05 : 0.75);
        const pL = { x: p.x + nx * hw, y: p.y + ny * hw };
        const pR = { x: p.x - nx * hw * 0.65, y: p.y - ny * hw * 0.65 };
        leftSide.push(transform ? transform(pL) : pL);
        rightSide.push(transform ? transform(pR) : pR);
      }
      flushRim();
    }
  }

  return { paths: outPaths, verts: outVerts };
}

export const brutalistGritGenerator: GeneratorDefinition = {
  id: 'brutalist-grit',
  name: 'GRIT // DUAL-SCALE GRAIN, BRUSH & WASH',
  shortName: 'GRIT',
  code: '02',
  subStyleKey: 'profile',
  description:
    'Dual-scale crumbly analog grain, needle-tapered dry-brush sweeps with paper-tooth chatter, craquelure cracked ink plates, brayer tack, and archival washes.',
  controls: [
    {
      type: 'select',
      key: 'profile',
      label: 'GRIT PROFILE',
      defaultValue: 'heavy-grain',
      options: [
        { value: 'heavy-grain', label: 'HEAVY GRAIN' },
        { value: 'stipple-wash', label: 'STIPPLE WASH' },
        { value: 'dry-brush', label: 'DRY BRUSH' },
        { value: 'archival-wash', label: 'ARCHIVAL WASH' },
        { value: 'dry-roller', label: 'DRY ROLLER' },
        { value: 'cracked-ink', label: 'CRACKED INK' },
      ],
    },
    { type: 'range', key: 'macroScale', label: 'BLOTCH SCALE', min: 1.0, max: 12.0, step: 0.2, defaultValue: 4.2 },
    { type: 'range', key: 'coverage', label: 'INK COVERAGE', min: 10, max: 88, step: 1, defaultValue: 48, unit: '%' },
    { type: 'range', key: 'microGrain', label: 'MICRO GRAIN', min: 0, max: 100, step: 1, defaultValue: 74, unit: '%' },
    { type: 'range', key: 'grainSize', label: 'GRAIN SIZE', min: 0.6, max: 3.2, step: 0.1, defaultValue: 1.4, unit: 'px' },
    { type: 'range', key: 'roughness', label: 'EDGE ROUGHNESS', min: 10, max: 100, step: 1, defaultValue: 76, unit: '%' },
    { type: 'range', key: 'anisotropy', label: 'DIRECTIONAL PULL', min: 1.0, max: 7.0, step: 0.2, defaultValue: 1.8 },
    { type: 'range', key: 'dryBite', label: 'DRY-INK KNOCKOUT', min: 0, max: 100, step: 1, defaultValue: 42, unit: '%' },
    { type: 'range', key: 'tones', label: 'TONAL LEVELS', min: 1, max: 4, step: 1, defaultValue: 2 },
  ],
  generate(ctx: GeneratorContext): GeneratedVectorDoc {
    const t0 = performance.now();
    const { width, height, seed, params, density, customDensityMap, distortion } = ctx;

    const profile = String(params.profile ?? 'heavy-grain');
    const macroScale = Number(params.macroScale ?? 4.2);
    const coverage = Number(params.coverage ?? 48) / 100;
    const microGrain = Number(params.microGrain ?? 74) / 100;
    const grainSize = Number(params.grainSize ?? 1.4);
    const roughness = Number(params.roughness ?? 76) / 100;
    const anisotropy = Number(params.anisotropy ?? 1.8);
    const dryBite = Number(params.dryBite ?? 42) / 100;
    const tones = Math.max(1, Math.min(4, Math.round(Number(params.tones ?? 2))));

    const rng = new PRNG(`${seed}:brutalist-grit`);
    const macroNoise = new Noise2D(`${seed}:bg-macro`);
    const detailNoise = new Noise2D(`${seed}:bg-detail`);
    const roughNoise = new Noise2D(`${seed}:bg-rough`);
    const densitySampler = createDensitySampler(width, height, seed, density, customDensityMap);
    const distCtx = createDistortionContext(width, height, seed, distortion);

    const aspect = width / height;
    const maxDim = profile === 'archival-wash' ? 210 : 252;
    const cols = aspect >= 1 ? maxDim : Math.round(maxDim * aspect);
    const rows = aspect >= 1 ? Math.round(maxDim / aspect) : maxDim;
    const field = new Float32Array(cols * rows);

    const ox = rng.range(-14, 14);
    const oy = rng.range(-14, 14);
    const stretchX = profile === 'dry-roller' ? anisotropy * 2.4 : anisotropy;
    const stretchY = profile === 'dry-roller' ? 0.45 : 1.0;

    for (let r = 0; r < rows; r++) {
      const v = r / (rows - 1);
      for (let c = 0; c < cols; c++) {
        const u = c / (cols - 1);
        const dField = densitySampler.sample(u, v);

        const mx = (u * aspect * macroScale) / stretchX + ox;
        const my = (v * macroScale) / stretchY + oy;
        const fine = detailNoise.fbm(u * 22 * aspect + 3.1, v * 22 + 6.4, 3);
        const crisp = detailNoise.fbm(u * 44 * aspect + 8.3, v * 44 + 2.7, 2);

        let val: number;
        if (profile === 'archival-wash') {
          // Soft organic watercolor / risograph puddle pressure field
          const dw = macroNoise.domainWarp(u * macroScale * 0.55 * aspect + ox, v * macroScale * 0.55 + oy, 1.35, 4).value;
          const bloom = detailNoise.fbm(u * macroScale * 1.45 * aspect + 2.7, v * macroScale * 1.45 + 4.1, 3);
          val = dField * 0.50 + dw * 0.36 + bloom * 0.14;
        } else if (profile === 'cracked-ink') {
          // True angular drying craquelure: solid ink plates shattered by jagged Voronoi drying fissures!
          const jx = (detailNoise.fbm(u * macroScale * 4.2 * aspect + 1.3, v * macroScale * 4.2 + 5.1, 2) - 0.5) * 0.28;
          const jy = (detailNoise.fbm(u * macroScale * 4.2 * aspect + 7.4, v * macroScale * 4.2 + 2.6, 2) - 0.5) * 0.28;
          const cellPrimary = macroNoise.worley(
            u * macroScale * 1.45 * aspect + ox + jx,
            v * macroScale * 1.45 + oy + jy
          );
          const cellMicro = detailNoise.worley(
            u * macroScale * 3.4 * aspect + ox * 0.5 + jx * 1.4,
            v * macroScale * 3.4 + oy * 0.5 + jy * 1.4
          );
          const crackW = 0.055 + roughness * 0.085;
          const platePrimary = smoothstep(crackW * 0.35, crackW * 1.35, cellPrimary.edge);
          const plateMicro = smoothstep(crackW * 0.18, crackW * 0.72, cellMicro.edge);
          const plateMask = platePrimary * (0.35 + 0.65 * plateMicro);
          const baseInk = dField * 0.48 + macroNoise.fbm(mx * 0.7, my * 0.7, 3) * 0.34 + fine * 0.18;
          // Carve crisp fissures right through the dried ink plates
          val = baseInk * (0.12 + 0.96 * plateMask) + (plateMask - 0.5) * 0.22;
        } else if (profile === 'dry-roller') {
          // Printmaking rubber brayer: rhythmic horizontal tack chatter + roller-circumference pressure wave
          const rollerPeriod = 0.5 + 0.5 * Math.sin((v * (2.2 + macroScale * 0.35) + ox * 0.1) * Math.PI * 2);
          const chatter = detailNoise.ridged(u * 2.6 * aspect + ox, v * (16 + macroScale * 3.2) + oy, 3);
          const smear = macroNoise.fbm(u * 1.8 * aspect + ox, v * macroScale * 1.4 + oy, 3);
          const tack = crisp;
          val = dField * 0.42 + smear * 0.20 + chatter * 0.24 + tack * 0.14 + (rollerPeriod - 0.5) * 0.12;
        } else if (profile === 'stipple-wash') {
          const wash = macroNoise.domainWarp(mx * 0.8, my * 0.8, 0.75, 3).value;
          val = dField * 0.58 + wash * 0.32 + fine * 0.10;
        } else {
          // Heavy grain: fractured craggy stone/xerox grit (high-frequency tooth kills cow-print blobs!)
          const dw = macroNoise.domainWarp(mx, my, 1.12, 3).value;
          val = dField * 0.40 + dw * 0.28 + fine * 0.18 + crisp * 0.16;
        }

        const contrastCurve = profile === 'archival-wash' ? 0.85 + roughness * 0.65 : 1.0 + roughness * 1.45;
        const centered = (val - 0.5) * contrastCurve + 0.5;
        field[r * cols + c] = clamp01(centered);
      }
    }

    const layers: VectorLayer[] = [];
    const transform = distCtx.active
      ? (p: Point2D) => distortPoint(p, distCtx)
      : undefined;

    const baseThresh = 1 - coverage;
    const toneMap: number[][] = [[0], [2, 0], [3, 1, 0], [3, 2, 1, 0]];
    const toneOrder = toneMap[tones - 1];

    const simplifyTol = Math.max(0.25, distortion.simplifyTolerance);
    const minArea = Math.max(0, distortion.minSpeckArea);
    const smoothPasses = distortion.curveSmooth >= 1 ? 1 : 0;

    // ===== PROFILE: DRY BRUSH (fibrous bristle tufts, wrist arc, needle-tapered tips, paper-tooth chatter) =====
    if (profile === 'dry-brush') {
      const brushRng = rng.fork('dry-brush');
      const bristleNoise = new Noise2D(`${seed}:bristle`);
      const toothNoise = new Noise2D(`${seed}:brush-tooth`);
      const rad = ((density.angle - 90) * Math.PI) / 180;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      const nx = -sa;
      const ny = ca;
      const diag = Math.hypot(width, height);
      const cx = width * 0.5;
      const cy = height * 0.5;

      // Subtle organic wrist-sweep curvature across the brush pass (breaks rigid CAD speed lines!)
      const wristArcAmp = diag * brushRng.range(0.028, 0.058) * (brushRng.next() < 0.5 ? 1 : -1);
      const bristleCount = Math.round(96 + macroScale * 15);
      const pitch = diag / bristleCount;
      const samples = 112;

      const primaryPaths: string[] = [];
      let primaryVerts = 0;
      const midPaths: string[] = [];
      let midVerts = 0;

      for (let b = -Math.ceil(bristleCount * 0.62); b <= Math.ceil(bristleCount * 0.62); b++) {
        // Group bristles into natural irregular tufts (clumped loaded tufts + split dry hairs!)
        const tuftCluster = (bristleNoise.fbm(b * 0.14 + 2.3, 1.1, 2) - 0.5) * pitch * 1.4;
        const offset = b * pitch + tuftCluster + brushRng.range(-pitch * 0.18, pitch * 0.18);
        const tuftLoad = 0.42 + bristleNoise.fbm(b * 0.22 + 7.1, 4.3, 2) * 0.85;
        const bristleLoad = tuftLoad * brushRng.range(0.68, 1.24);
        const bristleWobblePhase = brushRng.range(0, 24);

        const spinePts: { x: number; y: number; hw: number; p: number }[] = [];
        let runMaxP = 0;

        const flushBristle = () => {
          if (spinePts.length >= 2) {
            const topPts: Point2D[] = [];
            const botPts: Point2D[] = [];
            const n = spinePts.length;
            const tipExtend = Math.min(pitch * 2.2, (diag / samples) * 0.95);

            // Razor-sharp splintered needle start apex (zero blunt rectangular stubs!)
            const first = spinePts[0];
            const startApex = { x: first.x - ca * tipExtend, y: first.y - sa * tipExtend };
            topPts.push(transform ? transform(startApex) : startApex);

            for (let i = 0; i < n; i++) {
              const sp = spinePts[i];
              // Smoothly taper width to 0 at both endpoints of every bristle segment
              const endTaper =
                n <= 3
                  ? Math.sin(((i + 0.5) / n) * Math.PI)
                  : Math.min(1, (i + 0.6) / 2.2) * Math.min(1, (n - 0.4 - i) / 2.2);
              const hw = sp.hw * endTaper;
              const pT = { x: sp.x + nx * hw, y: sp.y + ny * hw };
              const pB = { x: sp.x - nx * hw, y: sp.y - ny * hw };
              topPts.push(transform ? transform(pT) : pT);
              botPts.push(transform ? transform(pB) : pB);
            }

            // Razor-sharp splintered needle end apex
            const last = spinePts[n - 1];
            const endApex = { x: last.x + ca * tipExtend, y: last.y + sa * tipExtend };
            topPts.push(transform ? transform(endApex) : endApex);

            const poly = [...topPts, ...botPts.reverse()];
            const d = pointsToPathD(poly, true);
            if (tones > 1 && runMaxP < 0.56) {
              midPaths.push(d);
              midVerts += poly.length;
            } else {
              primaryPaths.push(d);
              primaryVerts += poly.length;
            }
          }
          spinePts.length = 0;
          runMaxP = 0;
        };

        for (let s = 0; s <= samples; s++) {
          const alongFrac = s / samples - 0.5;
          const along = alongFrac * diag * 1.18;
          // Subtle wrist sweep arc + organic bristle-tuft splay
          const wristCurve = Math.cos(alongFrac * Math.PI) * wristArcAmp;
          const swerve =
            (bristleNoise.fbm(alongFrac * (2.2 / Math.max(0.7, anisotropy * 0.42)) + bristleWobblePhase, b * 0.06, 2) - 0.5) *
            pitch *
            3.8;

          const bx = cx + along * ca + (offset + wristCurve + swerve) * nx;
          const by = cy + along * sa + (offset + wristCurve + swerve) * ny;

          if (bx < -pitch * 2 || bx > width + pitch * 2 || by < -pitch * 2 || by > height + pitch * 2) {
            flushBristle();
            continue;
          }

          const u = clamp01(bx / width);
          const v = clamp01(by / height);
          const col = Math.min(cols - 1, Math.floor(u * cols));
          const row = Math.min(rows - 1, Math.floor(v * rows));
          const fieldVal = field[row * cols + col];

          // Starvation along the brush stroke + oblique paper-tooth cross-chatter inside dense passes!
          const starve = bristleNoise.fbm(
            alongFrac * (11.5 / Math.max(0.8, anisotropy * 0.38)) + bristleWobblePhase * 0.4,
            b * 0.38,
            3
          );
          const paperTooth = toothNoise.fbm(u * 36 * aspect + 4.1, v * 36 + 7.9, 2);
          const toothSkip = smoothstep(0.18, 0.72, paperTooth);

          // Brush heel-to-toe ink depletion gives a natural organic stroke fade
          const pressure =
            fieldVal * 0.64 +
            starve * 0.48 * bristleLoad +
            (toothSkip - 0.45) * (0.24 + roughness * 0.28) -
            (1 - coverage) * 0.72;

          if (pressure < 0.09) {
            flushBristle();
            continue;
          }

          const halfW = Math.min(
            pitch * 0.82,
            Math.max(0.32, pitch * 0.64 * Math.pow(clamp01(pressure * 1.48), 0.95) * (0.58 + roughness * 0.55))
          );
          spinePts.push({ x: bx, y: by, hw: halfW, p: pressure });
          if (pressure > runMaxP) runMaxP = pressure;
        }
        flushBristle();
      }

      if (midPaths.length > 0) {
        layers.push({
          id: 'grit-dry-brush-2',
          toneIndex: toneOrder[0],
          opacity: 0.78,
          fill: true,
          fillRule: 'nonzero',
          paths: [midPaths.join(' ')],
          vertexCount: midVerts,
        });
      }
      if (primaryPaths.length > 0) {
        layers.push({
          id: 'grit-dry-brush-1',
          toneIndex: 0,
          fill: true,
          fillRule: 'nonzero',
          paths: [primaryPaths.join(' ')],
          vertexCount: primaryVerts,
        });
      }
    }

    // ===== PROFILE: ARCHIVAL WASH (stepped Bezier washes + broken organic pigment-pooling rims) =====
    else if (profile === 'archival-wash') {
      const washSteps = Math.max(4, Math.min(6, tones + 3));
      const washTol = Math.max(1.15, simplifyTol * 1.35);

      for (let i = 0; i < washSteps; i++) {
        const frac = i / (washSteps - 1);
        const threshold = clamp01(baseThresh - 0.18 + frac * 0.44);
        const res = extractFilledContours(field, cols, rows, width, height, threshold, {
          simplifyTolerance: washTol,
          smoothPasses: 1, // Silky C1 quadratic Bezier wash puddles!
          minArea: Math.max(16, minArea * 2),
          transform,
          edgeRoughness: 0.95 + roughness * 1.45,
          roughnessNoise: roughNoise,
          roughnessFreq: 0.068,
          bounds: { width, height },
        });

        if (res.paths.length > 0) {
          const stepOpacity = 0.13 + frac * 0.14;
          const toneIdx = frac < 0.35 ? 2 : frac < 0.7 ? 1 : 0;
          layers.push({
            id: `grit-macro-${i + 1}`,
            toneIndex: toneIdx,
            opacity: stepOpacity,
            fill: true,
            fillRule: 'evenodd',
            paths: res.paths,
            vertexCount: res.vertexCount,
          });
        }
      }

      // Broken, variable-width organic pigment-pooling drying rims (no uniform topographic lines!)
      const rimThresholds = [clamp01(baseThresh - 0.12), clamp01(baseThresh + 0.08)];
      const rimRes = buildBrokenWashRims(
        field,
        cols,
        rows,
        width,
        height,
        rimThresholds,
        washTol,
        roughNoise,
        transform
      );
      if (rimRes.paths.length > 0) {
        layers.push({
          id: 'grit-wash-rim',
          toneIndex: 0,
          opacity: 0.22,
          fill: true,
          fillRule: 'nonzero',
          paths: [rimRes.paths.join(' ')],
          vertexCount: rimRes.verts,
        });
      }
    }

    // ===== STANDARD MACRO PROFILES (heavy-grain, dry-roller, cracked-ink) =====
    else if (profile !== 'stipple-wash') {
      const spread = tones === 1 ? 0 : Math.min(0.22, 0.072 * tones);
      for (let i = 0; i < tones; i++) {
        const frac = tones === 1 ? 0.5 : i / (tones - 1);
        const macroOffset = profile === 'heavy-grain' ? microGrain * 0.05 : 0;
        const threshold = clamp01(baseThresh + macroOffset - spread * 0.5 + frac * spread);

        // Break up secondary tone with independent high-frequency noise (eliminates Offset-Path camo halo!)
        let traceField = field;
        if (tones > 1 && i < tones - 1) {
          traceField = new Float32Array(cols * rows);
          for (let r = 0; r < rows; r++) {
            const v = r / (rows - 1);
            for (let c = 0; c < cols; c++) {
              const u = c / (cols - 1);
              const breakN = (detailNoise.fbm(u * 28 * aspect + i * 6.7, v * 28 + i * 3.9, 3) - 0.5) * 0.24;
              traceField[r * cols + c] = clamp01(field[r * cols + c] + breakN);
            }
          }
        }

        const res = extractFilledContours(traceField, cols, rows, width, height, threshold, {
          simplifyTolerance: simplifyTol,
          smoothPasses,
          minArea,
          transform,
          edgeRoughness: profile === 'cracked-ink' ? 0.8 + roughness * 1.4 : 1.35 + roughness * 2.15,
          roughnessNoise: roughNoise,
          roughnessFreq: profile === 'cracked-ink' ? 0.11 : 0.135,
          bounds: { width, height },
        });

        if (res.paths.length > 0) {
          layers.push({
            id: `grit-macro-${i + 1}`,
            toneIndex: toneOrder[i],
            fill: true,
            fillRule: 'evenodd',
            paths: res.paths,
            vertexCount: res.vertexCount,
          });
        }
      }

      // Mid-scale crumbly grain aggregate (3–11px broken ink crumbs bridging macro edges into micro dust!)
      if (profile === 'heavy-grain' || profile === 'dry-roller') {
        const crumbRng = rng.fork('bg-mid-crumbs');
        const crumbTarget = Math.round(900 + (coverage * 0.6 + roughness * 0.7) * 1400);
        const crumbPts = generateStratifiedPoints(
          width,
          height,
          crumbTarget,
          `${seed}:bg-crumb-pts`,
          (u, v, prng) => {
            const col = Math.min(cols - 1, Math.floor(u * cols));
            const row = Math.min(rows - 1, Math.floor(v * rows));
            const val = field[row * cols + col];
            const halo = 1 - Math.abs(val - baseThresh) / 0.22;
            if (halo <= 0) return false;
            return prng.next() < Math.pow(halo, 1.35) * 0.72;
          }
        );

        if (crumbPts.length > 0) {
          const crumbPaths: string[] = [];
          let crumbVerts = 0;
          for (let i = 0; i < crumbPts.length; i++) {
            const pt = transform ? transform(crumbPts[i]) : crumbPts[i];
            const elong =
              profile === 'dry-roller'
                ? crumbRng.range(1.6, 3.8)
                : crumbRng.range(1.05, 1.65 + (anisotropy - 1) * 0.25);
            const ang =
              profile === 'dry-roller'
                ? crumbRng.range(-0.1, 0.1)
                : crumbRng.range(0, Math.PI * 2);
            const res = buildOrganicDustCluster(
              pt,
              Math.max(0.8, grainSize * 0.75),
              grainSize * (2.6 + roughness * 2.2),
              elong,
              ang,
              crumbRng,
              0.38
            );
            crumbPaths.push(...res.paths);
            crumbVerts += res.verts;
          }
          layers.push({
            id: 'grit-mid-crumbs',
            toneIndex: 0,
            fill: true,
            fillRule: 'nonzero',
            paths: [crumbPaths.join(' ')],
            vertexCount: crumbVerts,
          });
        }
      }
    }

    // 2. High-density stratified power-law organic micro-grain & granulation
    const effectiveMicro =
      profile === 'stipple-wash'
        ? Math.max(0.68, microGrain)
        : profile === 'archival-wash'
        ? microGrain * 0.62
        : microGrain;
    if (effectiveMicro > 0.02) {
      const maxParticles =
        profile === 'stipple-wash'
          ? 5200
          : profile === 'archival-wash'
          ? 2600
          : profile === 'heavy-grain'
          ? 2400
          : 2800;
      const targetCells = Math.round(effectiveMicro * maxParticles);
      const shapeRng = rng.fork('bg-micro-shape');

      const buckets: { paths: string[]; verts: number }[] = Array.from(
        { length: tones },
        () => ({ paths: [], verts: 0 })
      );

      const grainPts = generateStratifiedPoints(
        width,
        height,
        targetCells,
        `${seed}:bg-micro-pts`,
        (u, v, prng) => {
          const col = Math.min(cols - 1, Math.floor(u * cols));
          const row = Math.min(rows - 1, Math.floor(v * rows));
          const val = field[row * cols + col];
          if (profile === 'stipple-wash') {
            const prob = Math.pow(clamp01(val * (0.72 + coverage * 1.15)), 1.25);
            return prng.next() < prob;
          }
          if (profile === 'archival-wash') {
            // Pigment granulation settles inside wash valleys & porous paper grain
            const prob = Math.pow(clamp01(val * 1.15), 1.55) * 0.68;
            return prng.next() < prob;
          }
          const edgeHalo = Math.max(0, 1 - Math.abs(val - baseThresh) * 2.5);
          const prob = Math.max(0.05 * coverage, edgeHalo * 0.82 + val * coverage * 0.52);
          return prng.next() < prob;
        }
      );

      for (let i = 0; i < grainPts.length; i++) {
        const gp = grainPts[i];
        const col = Math.min(cols - 1, Math.floor(gp.u * cols));
        const row = Math.min(rows - 1, Math.floor(gp.v * rows));
        const val = field[row * cols + col];
        const pt = transform ? transform(gp) : gp;

        const minR = Math.max(0.34, grainSize * (profile === 'archival-wash' ? 0.26 : 0.34));
        const maxR = grainSize * (profile === 'archival-wash' ? 0.85 + val * 0.45 : 1.15 + val * 0.95);
        const elong =
          profile === 'dry-roller' || profile === 'dry-brush'
            ? shapeRng.range(1.3, 2.9)
            : shapeRng.range(1.0, 1.25 + (anisotropy - 1) * 0.25);
        const ang =
          profile === 'dry-roller'
            ? shapeRng.range(-0.12, 0.12)
            : profile === 'dry-brush'
            ? ((density.angle - 90) * Math.PI) / 180 + shapeRng.range(-0.1, 0.1)
            : shapeRng.range(0, Math.PI * 2);

        const res = buildOrganicDustCluster(
          pt,
          minR,
          maxR,
          elong,
          ang,
          shapeRng,
          profile === 'stipple-wash' ? 0.28 : profile === 'archival-wash' ? 0.16 : 0.24
        );
        const bIdx = tones === 1 ? 0 : Math.min(tones - 1, Math.floor(val * tones));
        buckets[bIdx].paths.push(...res.paths);
        buckets[bIdx].verts += res.verts;
      }

      for (let i = 0; i < tones; i++) {
        if (buckets[i].paths.length > 0) {
          layers.push({
            id: `grit-micro-${i + 1}`,
            toneIndex: toneOrder[i],
            opacity: profile === 'archival-wash' ? 0.38 : profile === 'stipple-wash' && i === 0 && tones > 1 ? 0.55 : undefined,
            fill: true,
            fillRule: 'nonzero',
            paths: [buckets[i].paths.join(' ')],
            vertexCount: buckets[i].verts,
          });
        }
      }
    }

    // 3. Dry-ink knockout bite
    if (dryBite > 0.02 && !ctx.skipPostOverlays && profile !== 'stipple-wash' && profile !== 'archival-wash') {
      const pitTarget = Math.round(dryBite * 1900);
      const pitRng = rng.fork('bg-dry-bite');
      const pitPts = generateStratifiedPoints(
        width,
        height,
        pitTarget,
        `${seed}:bg-bite-pts`,
        (u, v, prng) => {
          const col = Math.min(cols - 1, Math.floor(u * cols));
          const row = Math.min(rows - 1, Math.floor(v * rows));
          const val = field[row * cols + col];
          if (val < baseThresh - 0.06) return false;
          return prng.next() < 0.52 + dryBite * 0.35;
        }
      );

      const pitPaths: string[] = [];
      let pitVerts = 0;
      for (let i = 0; i < pitPts.length; i++) {
        const pt = transform ? transform(pitPts[i]) : pitPts[i];
        const elong = profile === 'dry-roller' || profile === 'dry-brush' ? pitRng.range(1.4, 3.0) : pitRng.range(1.0, 1.65);
        const ang =
          profile === 'dry-roller'
            ? pitRng.range(-0.12, 0.12)
            : profile === 'dry-brush'
            ? ((density.angle - 90) * Math.PI) / 180 + pitRng.range(-0.1, 0.1)
            : pitRng.range(0, Math.PI * 2);
        const res = buildOrganicDustCluster(
          pt,
          Math.max(0.38, grainSize * 0.35),
          grainSize * (1.25 + dryBite * 0.85),
          elong,
          ang,
          pitRng,
          0.24
        );
        pitPaths.push(...res.paths);
        pitVerts += res.verts;
      }

      if (pitPaths.length > 0) {
        layers.push({
          id: 'grit-dry-knockout',
          toneIndex: -1,
          fill: true,
          fillRule: 'nonzero',
          isKnockout: true,
          paths: [pitPaths.join(' ')],
          vertexCount: pitVerts,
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
