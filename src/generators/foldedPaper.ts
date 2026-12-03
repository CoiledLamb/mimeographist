import {
  GeneratedVectorDoc,
  GeneratorContext,
  GeneratorDefinition,
  Point2D,
  SvgGradientDef,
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
import { clamp01, Noise2D, smoothstep } from '../engine/noise';
import { hashString, PRNG } from '../engine/prng';
import { fmt, pointsToPathD, polygonSignedArea } from '../engine/vectorizer';

interface PaperFacet {
  pts: Point2D[];
  tiltX: number;
  tiltY: number;
}

/**
 * 2D half-plane polygon splitter (Sutherland-Hodgman) for physically accurate origami/crumple folding.
 * Slices a convex polygon cleanly along a line (px, py, nx, ny) and returns both halves plus the exact shared cut segment.
 */
function splitConvexPolygon(
  pts: Point2D[],
  px: number,
  py: number,
  nx: number,
  ny: number,
  minArea: number
): { pos: Point2D[]; neg: Point2D[]; cut: [Point2D, Point2D] } | null {
  const n = pts.length;
  if (n < 3) return null;

  const dists = new Float64Array(n);
  let hasPos = false;
  let hasNeg = false;
  for (let i = 0; i < n; i++) {
    const d = (pts[i].x - px) * nx + (pts[i].y - py) * ny;
    dists[i] = d;
    if (d > 1.5) hasPos = true;
    else if (d < -1.5) hasNeg = true;
  }
  if (!hasPos || !hasNeg) return null;

  const pos: Point2D[] = [];
  const neg: Point2D[] = [];
  const cuts: Point2D[] = [];

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const a = pts[i];
    const b = pts[j];
    const da = dists[i];
    const db = dists[j];

    if (da >= 0) pos.push(a);
    if (da <= 0) neg.push(a);

    if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
      const t = da / (da - db);
      const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      pos.push(q);
      neg.push(q);
      cuts.push(q);
    }
  }

  if (pos.length < 3 || neg.length < 3 || cuts.length < 2) return null;
  if (Math.abs(polygonSignedArea(pos)) < minArea || Math.abs(polygonSignedArea(neg)) < minArea) {
    return null;
  }

  return { pos, neg, cut: [cuts[0], cuts[1]] };
}

interface FoldVertex {
  x: number;
  y: number;
  z: number;
  isJunction: boolean;
}

interface CreasePath {
  pts: Point2D[];
  weight: number; // 0.3..1.0 prominence of this crease
  isMountain: boolean;
  startJunction: boolean;
  endJunction: boolean;
}

/**
 * Samples a subtly hand-bowed crease polyline between two endpoints so adjacent panels
 * share identical curved borders (zero hairline seams, zero rigid CAD straight lines).
 */
function sampleBowedCrease(
  a: Point2D,
  b: Point2D,
  segments: number,
  bowAmp: number,
  noise: Noise2D,
  seedIdx: number
): Point2D[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const pts: Point2D[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    // Pin endpoints exactly so fold junctions meet seamlessly
    const env = Math.sin(t * Math.PI);
    const micro = (noise.fbm(t * 5.2 + seedIdx * 3.1, seedIdx * 1.9, 2) - 0.5) * 2;
    const offset = env * (bowAmp + micro * Math.abs(bowAmp) * 0.45);
    pts.push({
      x: a.x + dx * t + nx * offset,
      y: a.y + dy * t + ny * offset,
    });
  }
  return pts;
}

function expandPolygon(pts: Point2D[], px: number): Point2D[] {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= pts.length;
  cy /= pts.length;
  return pts.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return { x: p.x + (dx / len) * px, y: p.y + (dy / len) * px };
  });
}

function subdividePolygonEdges(pts: Point2D[], maxStepPx: number): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(len / maxStepPx));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/**
 * Adaptively splits a curved crease polyline into index ranges [start, end] at points
 * of maximum perpendicular deviation from the chord so each sub-arc tracks its local linearGradient.
 */
function splitPolylineIndexRanges(
  pts: Point2D[],
  start: number,
  end: number,
  maxDev: number,
  maxDepth: number,
  depth = 0
): [number, number][] {
  if (end - start <= 1 || depth >= maxDepth) return [[start, end]];
  const a = pts[start];
  const b = pts[end];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 16) return [[start, end]];

  const nx = -dy / len;
  const ny = dx / len;
  let worstIdx = -1;
  let worstDist = 0;

  for (let i = start + 1; i < end; i++) {
    const dist = Math.abs((pts[i].x - a.x) * nx + (pts[i].y - a.y) * ny);
    if (dist > worstDist) {
      worstDist = dist;
      worstIdx = i;
    }
  }

  if (worstIdx <= start || worstDist <= maxDev) {
    return [[start, end]];
  }

  return [
    ...splitPolylineIndexRanges(pts, start, worstIdx, maxDev, maxDepth, depth + 1),
    ...splitPolylineIndexRanges(pts, worstIdx, end, maxDev, maxDepth, depth + 1),
  ];
}

/**
 * Builds one or more soft perpendicular feathered bend bands along one side of a crease path,
 * adaptively splitting strongly curved creases with shared miter normals and identical endpoints
 * so each `<linearGradient>` tracks the local curve seamlessly and hits 0% opacity before the outer edge.
 */
function buildFeatheredBendBands(
  pts: Point2D[],
  bandWidth: number,
  normalSign: number, // +1 or -1 perpendicular side
  color: 'dark' | 'light',
  peakOpacity: number,
  nextId: () => string,
  taperStart: boolean,
  taperEnd: boolean,
  wavyNoise?: Noise2D,
  wavySeed?: number,
  transform?: (p: Point2D) => Point2D
): { layer: VectorLayer; gradient: SvgGradientDef }[] {
  if (pts.length < 2 || bandWidth < 1 || peakOpacity < 0.01) return [];

  // Constant organic width multiplier per crease so split sub-arcs share identical gradient falloff
  let creaseScale = 1;
  if (wavyNoise !== undefined && wavySeed !== undefined) {
    const midPt = pts[Math.floor(pts.length / 2)];
    const wave = wavyNoise.fbm(midPt.x * 0.008 + wavySeed * 2.1, midPt.y * 0.008 + wavySeed * 1.3, 2);
    creaseScale = 0.82 + wave * 0.38;
  }
  const gradSpan = bandWidth * creaseScale;

  // Precompute continuous miter normals & outer ribbon points on the FULL polyline
  // so adjacent split chunks share bit-for-bit identical seam vertices (zero V-gaps or overlaps!)
  const maxDev = Math.max(3.2, gradSpan * 0.2);
  const ranges = splitPolylineIndexRanges(pts, 0, pts.length - 1, maxDev, 2);
  const fullInner: Point2D[] = [];
  const fullOuter: Point2D[] = [];
  const outerReach = gradSpan * 1.32 + 2;

  for (let i = 0; i < pts.length; i++) {
    const t = i / (pts.length - 1);
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tl = Math.hypot(tx, ty) || 1;
    const nx = (-ty / tl) * normalSign;
    const ny = (tx / tl) * normalSign;
    const curr = pts[i];

    let env = 1;
    if (taperStart && t < 0.26) {
      env *= smoothstep(0, 0.26, t);
    }
    if (taperEnd && t > 0.74) {
      env *= smoothstep(0, 0.26, 1 - t);
    }

    const localW = outerReach * env;
    const spineOverlap = 0.45 * Math.max(0.15, env);

    const pIn = { x: curr.x - nx * spineOverlap, y: curr.y - ny * spineOverlap };
    const pOut = { x: curr.x + nx * localW, y: curr.y + ny * localW };
    fullInner.push(transform ? transform(pIn) : pIn);
    fullOuter.push(transform ? transform(pOut) : pOut);
  }

  const stops =
    color === 'dark'
      ? [
          { offset: '0%', color: 'dark' as const, opacity: peakOpacity },
          { offset: '20%', color: 'dark' as const, opacity: peakOpacity * 0.52 },
          { offset: '52%', color: 'dark' as const, opacity: peakOpacity * 0.14 },
          { offset: '82%', color: 'dark' as const, opacity: peakOpacity * 0.025 },
          { offset: '100%', color: 'dark' as const, opacity: 0 },
        ]
      : [
          { offset: '0%', color: 'light' as const, opacity: peakOpacity },
          { offset: '28%', color: 'light' as const, opacity: peakOpacity * 0.36 },
          { offset: '68%', color: 'light' as const, opacity: peakOpacity * 0.05 },
          { offset: '100%', color: 'light' as const, opacity: 0 },
        ];

  const results: { layer: VectorLayer; gradient: SvgGradientDef }[] = [];

  for (let c = 0; c < ranges.length; c++) {
    const [sIdx, eIdx] = ranges[c];
    const first = pts[sIdx];
    const last = pts[eIdx];
    const cdx = last.x - first.x;
    const cdy = last.y - first.y;
    const clen = Math.hypot(cdx, cdy);
    if (clen < 4) continue;

    const gnx = (-cdy / clen) * normalSign;
    const gny = (cdx / clen) * normalSign;

    const rawG1 = { x: first.x, y: first.y };
    const rawG2 = { x: first.x + gnx * gradSpan, y: first.y + gny * gradSpan };
    const g1 = transform ? transform(rawG1) : rawG1;
    const g2 = transform ? transform(rawG2) : rawG2;

    const innerSide = fullInner.slice(sIdx, eIdx + 1);
    const outerSide = fullOuter.slice(sIdx, eIdx + 1).reverse();
    const poly = [...innerSide, ...outerSide];

    const gradId = nextId();
    results.push({
      gradient: { id: gradId, x1: g1.x, y1: g1.y, x2: g2.x, y2: g2.y, stops },
      layer: {
        id: gradId,
        toneIndex: color === 'dark' ? 0 : 3,
        gradientId: gradId,
        fill: true,
        fillRule: 'nonzero',
        paths: [pointsToPathD(poly, true)],
        vertexCount: poly.length,
      },
    });
  }

  return results;
}

/**
 * Builds an ultra-fine, tapered hairline crack + feathered chalky fiber scuffs along a crease
 * (replaces boxy dashed highlight strips with real worn poster paper texture!).
 */
function buildChalkyCreaseWear(
  crease: CreasePath,
  creaseWear: number,
  lightSide: number,
  noise: Noise2D,
  seedIdx: number,
  rng: PRNG,
  transform?: (p: Point2D) => Point2D
): {
  hairlinePaths: string[];
  hairlineVerts: number;
  scuffPaths: string[];
  scuffVerts: number;
} {
  const pts = crease.pts;
  const hairlinePaths: string[] = [];
  let hairlineVerts = 0;
  const scuffPaths: string[] = [];
  let scuffVerts = 0;

  if (pts.length < 2 || creaseWear <= 0.02) {
    return { hairlinePaths, hairlineVerts, scuffPaths, scuffVerts };
  }

  // Compute cumulative arc length
  const cumLen: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cumLen.push(cumLen[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  const totalLen = cumLen[cumLen.length - 1];
  if (totalLen < 6) return { hairlinePaths, hairlineVerts, scuffPaths, scuffVerts };

  const sampleAt = (dist: number): { pt: Point2D; tx: number; ty: number; t: number } => {
    const d = Math.max(0, Math.min(totalLen, dist));
    let seg = 0;
    while (seg < cumLen.length - 2 && cumLen[seg + 1] < d) seg++;
    const segLen = Math.max(1e-4, cumLen[seg + 1] - cumLen[seg]);
    const localT = (d - cumLen[seg]) / segLen;
    const a = pts[seg];
    const b = pts[seg + 1];
    return {
      pt: { x: a.x + (b.x - a.x) * localT, y: a.y + (b.y - a.y) * localT },
      tx: (b.x - a.x) / segLen,
      ty: (b.y - a.y) / segLen,
      t: d / totalLen,
    };
  };

  // 1. Razor-thin tapered hairline ridge (never boxy — smoothly pinches to 0 at every break!)
  const hairSteps = Math.max(12, Math.min(72, Math.round(totalLen / 9)));
  const maxHairHalfW = (0.35 + creaseWear * 0.72) * crease.weight;
  const hLeft: Point2D[] = [];
  const hRight: Point2D[] = [];

  const flushHair = () => {
    if (hLeft.length >= 3) {
      // Taper first and last point to exact center ridge point for needle-sharp organic ends
      const poly = [...hLeft, ...hRight.reverse()];
      hairlinePaths.push(pointsToPathD(poly, true));
      hairlineVerts += poly.length;
    }
    hLeft.length = 0;
    hRight.length = 0;
  };

  for (let s = 0; s <= hairSteps; s++) {
    const f = s / hairSteps;
    const { pt, tx, ty } = sampleAt(f * totalLen);
    const nx = -ty;
    const ny = tx;
    const nVal = noise.fbm(f * 11 + seedIdx * 4.7, seedIdx * 2.1, 3);
    const thresh = 0.42 - creaseWear * 0.22;
    const strength = smoothstep(thresh, thresh + 0.24, nVal);
    if (strength < 0.04) {
      flushHair();
      continue;
    }
    const hw = maxHairHalfW * strength;
    const jag = (noise.fbm(f * 36 + seedIdx * 8.3, 1.4, 2) - 0.5) * 0.9;
    const cx = pt.x + nx * (lightSide * 0.35 + jag);
    const cy = pt.y + ny * (lightSide * 0.35 + jag);
    const pL = { x: cx + nx * hw, y: cy + ny * hw };
    const pR = { x: cx - nx * hw, y: cy - ny * hw };
    hLeft.push(transform ? transform(pL) : pL);
    hRight.push(transform ? transform(pR) : pR);
  }
  flushHair();

  // 2. Feathered elongated chalky paper-fiber scuffs hugging the crease (heavier near + junctions!)
  const scuffAttempts = Math.round((totalLen / 5.5) * creaseWear * crease.weight);
  const spreadPx = 1.6 + creaseWear * 4.6;

  for (let i = 0; i < scuffAttempts; i++) {
    const f = rng.next();
    // Boost scuff wear strongly near fold intersections (start/end junctions)
    const nearStart = crease.startJunction ? Math.max(0, 1 - f * 5.2) : 0;
    const nearEnd = crease.endJunction ? Math.max(0, 1 - (1 - f) * 5.2) : 0;
    const junctionBoost = Math.max(nearStart, nearEnd);

    const nCluster = noise.fbm(f * 14 + seedIdx * 6.1, 7.3, 2);
    if (rng.next() > clamp01(nCluster * 0.9 + junctionBoost * 0.65)) continue;

    const { pt, tx, ty } = sampleAt(f * totalLen);
    const nx = -ty;
    const ny = tx;
    // Gaussian-like lateral scatter concentrated right on the fold spine
    const lateral = (rng.next() - rng.next()) * spreadPx * (1 + junctionBoost * 1.15);
    const rawPt = { x: pt.x + nx * lateral, y: pt.y + ny * lateral };
    const finalPt = transform ? transform(rawPt) : rawPt;

    const r = rng.range(0.38, 1.05 + creaseWear * 0.8 + junctionBoost * 0.6);
    const elong = rng.range(1.6, 4.2);
    const ang = Math.atan2(ty, tx) + rng.range(-0.22, 0.22);
    const speck = buildOrganicSpeckD(finalPt, r, elong, ang, rng);
    scuffPaths.push(speck.d);
    scuffVerts += speck.verts;
  }

  return { hairlinePaths, hairlineVerts, scuffPaths, scuffVerts };
}

export const foldedPaperGenerator: GeneratorDefinition = {
  id: 'folded-paper',
  name: 'PAPER // FOLDED SHEET & SUBSTRATE',
  shortName: 'PAPER',
  code: '04',
  subStyleKey: 'layout',
  description:
    'Photographic folded poster grids and organic crumpled sheets with soft perpendicular bend gradients, junction star-crinkles, chalky crease wear, and cotton fibers.',
  controls: [
    {
      type: 'select',
      key: 'layout',
      label: 'FOLD LAYOUT',
      defaultValue: 'four-panel',
      options: [
        { value: 'four-panel', label: '4-PANEL POSTER' },
        { value: 'six-panel', label: '6-PANEL FLYER' },
        { value: 'eight-panel', label: '8-PANEL ZINE' },
        { value: 'half-fold', label: 'HALF / TRI-FOLD' },
        { value: 'crumpled', label: 'CRUMPLED SHEET' },
      ],
    },
    { type: 'range', key: 'lightAngle', label: 'LIGHT ANGLE', min: 0, max: 360, step: 5, defaultValue: 135, unit: '°' },
    { type: 'range', key: 'foldDepth', label: 'FOLD SHADING', min: 10, max: 100, step: 1, defaultValue: 68, unit: '%' },
    { type: 'range', key: 'creaseWear', label: 'CREASE WEAR', min: 0, max: 100, step: 1, defaultValue: 62, unit: '%' },
    { type: 'range', key: 'imperfection', label: 'FOLD SKEW', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
    { type: 'range', key: 'edgeWear', label: 'CORNER / EDGE WEAR', min: 0, max: 100, step: 1, defaultValue: 38, unit: '%' },
    { type: 'range', key: 'fibers', label: 'PAPER FIBERS', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
  ],
  generate(ctx: GeneratorContext): GeneratedVectorDoc {
    const t0 = performance.now();
    const { width, height, seed, params, density, customDensityMap, distortion } = ctx;

    const layout = String(params.layout ?? 'four-panel');
    const lightAngleDeg = Number(params.lightAngle ?? 135);
    const foldDepth = Number(params.foldDepth ?? 68) / 100;
    const creaseWear = Number(params.creaseWear ?? 62) / 100;
    const imperfection = Number(params.imperfection ?? 30) / 100;
    const edgeWear = Number(params.edgeWear ?? 38) / 100;
    const fibers = Number(params.fibers ?? 40) / 100;

    const rng = new PRNG(`${seed}:folded-paper`);
    const noise = new Noise2D(`${seed}:fp-noise`);
    const densitySampler = createDensitySampler(width, height, seed, density, customDensityMap);
    const distCtx = createDistortionContext(width, height, seed, distortion);
    const transform = distCtx.active ? (p: Point2D) => distortPoint(p, distCtx) : undefined;

    const lightRad = (lightAngleDeg * Math.PI) / 180;
    const lx = Math.cos(lightRad);
    const ly = Math.sin(lightRad);
    const minDim = Math.min(width, height);

    // Unique gradient namespace per seed + layer prevents duplicate SVG IDs when composited
    const gradTag = hashString(`${seed}:${ctx.skipPostOverlays ? 'l2' : 'l1'}:${layout}`).toString(36);
    let gradSeq = 1;
    const nextGradId = (prefix: string) => `mg-${prefix}-${gradTag}-${gradSeq++}`;

    const gradients: SvgGradientDef[] = [];
    const layers: VectorLayer[] = [];
    const creases: CreasePath[] = [];
    const junctions: Point2D[] = [];

    if (layout === 'crumpled') {
      // ===== PHYSICALLY ACCURATE RECURSIVE HALF-PLANE PAPER FOLDING (ORIGAMI / CRUMPLE BSP) =====
      // Every fold slices existing convex paper facets and tilts both halves in opposite 3D hinge directions.
      // Primary folds cross the entire sheet; secondary folds terminate cleanly at T-junctions on earlier creases!
      let facets: PaperFacet[] = [
        {
          pts: [
            { x: 0, y: 0 },
            { x: width, y: 0 },
            { x: width, y: height },
            { x: 0, y: height },
          ],
          tiltX: rng.range(-0.08, 0.08),
          tiltY: rng.range(-0.08, 0.08),
        },
      ];

      const minFacetArea = Math.max(900, width * height * 0.0038);
      const primaryFolds = 4 + Math.round(imperfection * 2); // 4..6 full-sheet primary creases
      const secondaryFolds = 6 + Math.round(imperfection * 10); // 6..16 localized T-junction crinkles
      const totalFolds = primaryFolds + secondaryFolds;

      for (let f = 0; f < totalFolds; f++) {
        const isPrimary = f < primaryFolds;
        let px: number;
        let py: number;
        let ang: number;

        if (isPrimary) {
          px = rng.range(width * 0.16, width * 0.84);
          py = rng.range(height * 0.16, height * 0.84);
          ang = rng.range(0, Math.PI);
        } else {
          // Pick a larger existing facet so secondary crinkles break up big flat areas into organic pockets
          let bestIdx = 0;
          let bestScore = -1;
          for (let i = 0; i < facets.length; i++) {
            const area = Math.abs(polygonSignedArea(facets[i].pts));
            const score = area * rng.range(0.4, 1.35);
            if (score > bestScore) {
              bestScore = score;
              bestIdx = i;
            }
          }
          const target = facets[bestIdx];
          let cx = 0;
          let cy = 0;
          for (const p of target.pts) {
            cx += p.x;
            cy += p.y;
          }
          px = cx / target.pts.length + rng.range(-36, 36);
          py = cy / target.pts.length + rng.range(-36, 36);
          ang = rng.range(0, Math.PI);
        }

        const nx = -Math.sin(ang);
        const ny = Math.cos(ang);
        const hingeDir = rng.next() < 0.5 ? 1 : -1;
        const bendMag = isPrimary ? rng.range(0.32, 0.54) : rng.range(0.16, 0.34);
        const maxSplits = isPrimary ? 999 : rng.int(1, 3); // T-junction localization for secondary creases

        const nextFacets: PaperFacet[] = [];
        let splitsDone = 0;

        for (let i = 0; i < facets.length; i++) {
          const fc = facets[i];
          if (splitsDone >= maxSplits) {
            nextFacets.push(fc);
            continue;
          }

          // For localized secondary folds, only split facets close to the fold origin (px, py)
          if (!isPrimary) {
            let fcx = 0;
            let fcy = 0;
            for (const p of fc.pts) {
              fcx += p.x;
              fcy += p.y;
            }
            fcx /= fc.pts.length;
            fcy /= fc.pts.length;
            if (Math.hypot(fcx - px, fcy - py) > minDim * 0.42) {
              nextFacets.push(fc);
              continue;
            }
          }

          const split = splitConvexPolygon(fc.pts, px, py, nx, ny, minFacetArea);
          if (!split) {
            nextFacets.push(fc);
            continue;
          }

          splitsDone++;
          // Opposite 3D hinge tilt on the two halves creates true physical lighting discontinuity across the crease
          nextFacets.push({
            pts: split.pos,
            tiltX: fc.tiltX + nx * bendMag * hingeDir,
            tiltY: fc.tiltY + ny * bendMag * hingeDir,
          });
          nextFacets.push({
            pts: split.neg,
            tiltX: fc.tiltX - nx * bendMag * hingeDir,
            tiltY: fc.tiltY - ny * bendMag * hingeDir,
          });

          const cutLen = Math.hypot(split.cut[1].x - split.cut[0].x, split.cut[1].y - split.cut[0].y);
          if (cutLen > 14) {
            // Subdivide cut segment at ~28px to match facet edge subdivision so crumpleWarp keeps creases 100% locked to facets!
            const cutSegs = Math.max(4, Math.ceil(cutLen / 28));
            const pts: Point2D[] = [];
            for (let s = 0; s <= cutSegs; s++) {
              const t = s / cutSegs;
              pts.push({
                x: split.cut[0].x + (split.cut[1].x - split.cut[0].x) * t,
                y: split.cut[0].y + (split.cut[1].y - split.cut[0].y) * t,
              });
            }
            creases.push({
              pts,
              weight: clamp01(isPrimary ? 0.56 + bendMag * 0.68 : 0.24 + bendMag * 0.84),
              isMountain: hingeDir > 0,
              startJunction: true,
              endJunction: true,
            });
            if (isPrimary && splitsDone <= 3) {
              junctions.push(split.cut[0]);
            }
          }
        }

        facets = nextFacets;
      }

      // Shared continuous 2D organic crumple displacement field:
      // Curves & subtly kinks every straight BSP crease identically across adjacent facets (ZERO seams, ZERO laser-straight glass cuts!)
      const warpNoise = new Noise2D(`${seed}:fp-crumple-warp`);
      const warpAmp = minDim * (0.022 + imperfection * 0.032);
      const aspect = width / height;
      const crumpleWarp = (p: Point2D): Point2D => {
        const u = p.x / width;
        const v = p.y / height;
        // Pin outer border smoothly so the sheet stays edge-to-edge airtight
        const pinX = smoothstep(0, 0.06, u) * smoothstep(0, 0.06, 1 - u);
        const pinY = smoothstep(0, 0.06, v) * smoothstep(0, 0.06, 1 - v);
        const macroDx = (warpNoise.fbm(u * 2.4 * aspect + 1.3, v * 2.4 + 4.7, 3) - 0.5) * 2;
        const macroDy = (warpNoise.fbm(u * 2.4 * aspect + 8.1, v * 2.4 + 2.2, 3) - 0.5) * 2;
        const kinkDx = (warpNoise.fbm(u * 7.2 * aspect + 3.9, v * 7.2 + 9.4, 2) - 0.5) * 0.55;
        const kinkDy = (warpNoise.fbm(u * 7.2 * aspect + 6.4, v * 7.2 + 1.8, 2) - 0.5) * 0.55;
        return {
          x: p.x + (macroDx + kinkDx) * warpAmp * pinX,
          y: p.y + (macroDy + kinkDy) * warpAmp * pinY,
        };
      };

      // Warp every recorded crease polyline & junction through the shared crumple field
      for (let i = 0; i < creases.length; i++) {
        creases[i].pts = creases[i].pts.map(crumpleWarp);
      }
      for (let i = 0; i < junctions.length; i++) {
        junctions[i] = crumpleWarp(junctions[i]);
      }

      // Shade every resulting irregular convex paper facet using its true accumulated 3D tilt!
      facets.forEach((fc, idx) => {
        // Subdivide edges at ~28px and apply the exact same continuous crumpleWarp -> organic curved paper facets with zero seams
        const curvedPts = subdividePolygonEdges(fc.pts, 28).map(crumpleWarp);

        let cx = 0;
        let cy = 0;
        let minX = 1e9;
        let minY = 1e9;
        let maxX = -1e9;
        let maxY = -1e9;
        for (const p of curvedPts) {
          cx += p.x;
          cy += p.y;
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
        cx /= curvedPts.length;
        cy /= curvedPts.length;

        const rawDot = fc.tiltX * lx + fc.tiltY * ly;
        const litVal = 0.5 + 0.5 * Math.tanh(rawDot * 1.35);
        const dMod = 0.65 + densitySampler.sample(cx / width, cy / height) * 0.6;
        // Slightly softer matte paper facet contrast so it feels fibrous rather than glossy glass
        const shadeStrength = Math.min(0.32, (0.04 + foldDepth * 0.22) * dMod);
        const isLit = litVal >= 0.5;
        const intensity = Math.abs(litVal - 0.5) * 2;

        const span = Math.max(24, Math.hypot(maxX - minX, maxY - minY) * 0.55);
        const gradId = nextGradId('facet');

        gradients.push({
          id: gradId,
          x1: cx - lx * span,
          y1: cy - ly * span,
          x2: cx + lx * span,
          y2: cy + ly * span,
          stops: isLit
            ? [
                { offset: '0%', color: 'light', opacity: clamp01(shadeStrength * (0.28 + intensity * 0.72)) },
                { offset: '65%', color: 'light', opacity: clamp01(shadeStrength * intensity * 0.24) },
                { offset: '100%', color: 'dark', opacity: clamp01(shadeStrength * 0.12) },
              ]
            : [
                { offset: '0%', color: 'dark', opacity: clamp01(shadeStrength * (0.26 + intensity * 0.88)) },
                { offset: '60%', color: 'dark', opacity: clamp01(shadeStrength * (0.12 + intensity * 0.36)) },
                { offset: '100%', color: 'dark', opacity: clamp01(shadeStrength * 0.04) },
              ],
        });

        const expanded = expandPolygon(curvedPts, 0.7);
        const pts = transform ? expanded.map(transform) : expanded;

        layers.push({
          id: `paper-facet-${String(idx + 1).padStart(2, '0')}`,
          toneIndex: 0,
          gradientId: gradId,
          fill: true,
          fillRule: 'nonzero',
          paths: [pointsToPathD(pts, true)],
          vertexCount: pts.length,
        });
      });
    } else {
      // ===== STRUCTURED POSTER / ZINE FOLD GRIDS WITH SHARED BOWED EDGES =====
      let cols = 2;
      let rows = 2;
      if (layout === 'six-panel') {
        cols = width >= height ? 3 : 2;
        rows = width >= height ? 2 : 3;
      } else if (layout === 'eight-panel') {
        cols = width >= height ? 4 : 2;
        rows = width >= height ? 2 : 4;
      } else if (layout === 'half-fold') {
        cols = width >= height ? 3 : 1;
        rows = width >= height ? 1 : 2;
      }

      const grid: FoldVertex[][] = [];
      const cellW = width / cols;
      const cellH = height / rows;
      const skew = 0.075 * imperfection;

      for (let r = 0; r <= rows; r++) {
        const rowVerts: FoldVertex[] = [];
        for (let c = 0; c <= cols; c++) {
          let x = c * cellW;
          let y = r * cellH;
          const onEdgeX = c === 0 || c === cols;
          const onEdgeY = r === 0 || r === rows;
          if (!onEdgeX) x += rng.range(-1, 1) * cellW * skew;
          if (!onEdgeY) y += rng.range(-1, 1) * cellH * skew;
          if (onEdgeX && !onEdgeY) y += rng.range(-1, 1) * cellH * 0.028 * imperfection;
          if (onEdgeY && !onEdgeX) x += rng.range(-1, 1) * cellW * 0.028 * imperfection;

          const sign = (r + c) % 2 === 0 ? 1 : -1;
          const z = sign * rng.range(0.58, 1.0);
          const isJunction = !onEdgeX && !onEdgeY;
          if (isJunction) junctions.push({ x, y });
          rowVerts.push({ x, y, z, isJunction });
        }
        grid.push(rowVerts);
      }

      // Precompute shared bowed curves for every horizontal and vertical edge
      const hEdges: Point2D[][][] = [];
      for (let r = 0; r <= rows; r++) {
        const rowList: Point2D[][] = [];
        for (let c = 0; c < cols; c++) {
          const a = grid[r][c];
          const b = grid[r][c + 1];
          const isBorder = r === 0 || r === rows;
          if (isBorder) {
            rowList.push([a, b]);
          } else {
            const bow = rng.range(-1, 1) * cellW * 0.015 * (0.35 + imperfection);
            const pts = sampleBowedCrease(a, b, 8, bow, noise, r * 31 + c);
            rowList.push(pts);
            creases.push({
              pts,
              weight: rng.range(0.78, 1.0),
              isMountain: a.z + b.z >= 0,
              startJunction: a.isJunction,
              endJunction: b.isJunction,
            });
          }
        }
        hEdges.push(rowList);
      }

      const vEdges: Point2D[][][] = [];
      for (let r = 0; r < rows; r++) {
        const rowList: Point2D[][] = [];
        for (let c = 0; c <= cols; c++) {
          const a = grid[r][c];
          const b = grid[r + 1][c];
          const isBorder = c === 0 || c === cols;
          if (isBorder) {
            rowList.push([a, b]);
          } else {
            const bow = rng.range(-1, 1) * cellH * 0.015 * (0.35 + imperfection);
            const pts = sampleBowedCrease(a, b, 8, bow, noise, 200 + r * 31 + c);
            rowList.push(pts);
            creases.push({
              pts,
              weight: rng.range(0.78, 1.0),
              isMountain: a.z + b.z >= 0,
              startJunction: a.isJunction,
              endJunction: b.isJunction,
            });
          }
        }
        vEdges.push(rowList);
      }

      // 1. Directional subtle panel lighting gradients using the shared bowed boundaries
      let panelIdx = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          panelIdx++;
          const topPts = hEdges[r][c];
          const rightPts = vEdges[r][c + 1];
          const botPts = [...hEdges[r + 1][c]].reverse();
          const leftPts = [...vEdges[r][c]].reverse();

          const polyRaw: Point2D[] = [
            ...topPts.slice(0, -1),
            ...rightPts.slice(0, -1),
            ...botPts.slice(0, -1),
            ...leftPts.slice(0, -1),
          ];

          const tl = grid[r][c];
          const tr = grid[r][c + 1];
          const bl = grid[r + 1][c];
          const cx = (tl.x + tr.x + grid[r + 1][c + 1].x + bl.x) * 0.25;
          const cy = (tl.y + tr.y + grid[r + 1][c + 1].y + bl.y) * 0.25;

          const slopeX = (tr.z - tl.z) / Math.max(1, tr.x - tl.x);
          const slopeY = (bl.z - tl.z) / Math.max(1, bl.y - tl.y);
          const dot = clamp01(0.5 + (slopeX * lx + slopeY * ly) * minDim * 0.16 + rng.range(-0.12, 0.12));
          const dMod = 0.6 + densitySampler.sample(cx / width, cy / height) * 0.7;
          const shadeStrength = Math.min(0.32, (0.04 + foldDepth * 0.22) * dMod);

          const isLit = dot > 0.5;
          const span = Math.max(cellW, cellH) * 0.55;
          const gradId = nextGradId('panel');

          gradients.push({
            id: gradId,
            x1: cx - lx * span,
            y1: cy - ly * span,
            x2: cx + lx * span,
            y2: cy + ly * span,
            stops: isLit
              ? [
                  { offset: '0%', color: 'light', opacity: clamp01(shadeStrength * 0.9 * (dot - 0.25)) },
                  { offset: '65%', color: 'light', opacity: clamp01(shadeStrength * 0.18) },
                  { offset: '100%', color: 'dark', opacity: clamp01(shadeStrength * 0.18) },
                ]
              : [
                  { offset: '0%', color: 'dark', opacity: clamp01(shadeStrength * (1.1 - dot)) },
                  { offset: '60%', color: 'dark', opacity: clamp01(shadeStrength * 0.32) },
                  { offset: '100%', color: 'dark', opacity: 0.01 },
                ],
          });

          const expanded = expandPolygon(polyRaw, 0.55);
          const pts = transform ? expanded.map(transform) : expanded;

          layers.push({
            id: `paper-panel-${String(panelIdx).padStart(2, '0')}`,
            toneIndex: 0,
            gradientId: gradId,
            fill: true,
            fillRule: 'nonzero',
            paths: [pointsToPathD(pts, true)],
            vertexCount: pts.length,
          });
        }
      }
    }

    // ===== CORNER DOG-EAR CREASES & SUBTLE EDGE-HANDLING WEAR =====
    if (edgeWear > 0.04) {
      const dogEarCount = edgeWear > 0.55 ? 2 : 1;
      const cornerOrder = [0, 1, 2, 3];
      for (let i = cornerOrder.length - 1; i > 0; i--) {
        const j = Math.floor(rng.next() * (i + 1));
        const tmp = cornerOrder[i];
        cornerOrder[i] = cornerOrder[j];
        cornerOrder[j] = tmp;
      }

      for (let d = 0; d < dogEarCount; d++) {
        const cId = cornerOrder[d];
        const sz = minDim * rng.range(0.08, 0.14 + edgeWear * 0.1);
        const sx = sz * rng.range(0.82, 1.18);
        const sy = sz * rng.range(0.82, 1.18);
        let a: Point2D;
        let b: Point2D;
        if (cId === 0) {
          a = { x: 0, y: sy };
          b = { x: sx, y: 0 };
        } else if (cId === 1) {
          a = { x: width - sx, y: 0 };
          b = { x: width, y: sy };
        } else if (cId === 2) {
          a = { x: width, y: height - sy };
          b = { x: width - sx, y: height };
        } else {
          a = { x: sx, y: height };
          b = { x: 0, y: height - sy };
        }
        const bow = rng.range(-1, 1) * sz * 0.05;
        creases.push({
          pts: sampleBowedCrease(a, b, 6, bow, noise, 400 + d),
          weight: 0.52 + edgeWear * 0.35,
          isMountain: true,
          startJunction: false,
          endJunction: false,
        });
      }

      // Subtle paper-edge darkening vignette (4 thin soft inward gradients along sheet edges)
      const edgeBand = minDim * (0.03 + edgeWear * 0.05);
      const edgeOp = 0.06 + edgeWear * 0.13;
      const edgesSpec: { id: string; x1: number; y1: number; x2: number; y2: number; poly: Point2D[] }[] = [
        {
          id: 'edge-top',
          x1: 0,
          y1: 0,
          x2: 0,
          y2: edgeBand,
          poly: [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: edgeBand }, { x: 0, y: edgeBand }],
        },
        {
          id: 'edge-bot',
          x1: 0,
          y1: height,
          x2: 0,
          y2: height - edgeBand,
          poly: [{ x: 0, y: height - edgeBand }, { x: width, y: height - edgeBand }, { x: width, y: height }, { x: 0, y: height }],
        },
        {
          id: 'edge-left',
          x1: 0,
          y1: 0,
          x2: edgeBand,
          y2: 0,
          poly: [{ x: 0, y: 0 }, { x: edgeBand, y: 0 }, { x: edgeBand, y: height }, { x: 0, y: height }],
        },
        {
          id: 'edge-right',
          x1: width,
          y1: 0,
          x2: width - edgeBand,
          y2: 0,
          poly: [{ x: width - edgeBand, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: width - edgeBand, y: height }],
        },
      ];
      for (const es of edgesSpec) {
        const gId = nextGradId(es.id);
        gradients.push({
          id: gId,
          x1: es.x1,
          y1: es.y1,
          x2: es.x2,
          y2: es.y2,
          stops: [
            { offset: '0%', color: 'dark', opacity: edgeOp },
            { offset: '45%', color: 'dark', opacity: edgeOp * 0.28 },
            { offset: '100%', color: 'dark', opacity: 0 },
          ],
        });
        layers.push({
          id: `paper-${es.id}`,
          toneIndex: 0,
          gradientId: gId,
          fill: true,
          fillRule: 'nonzero',
          paths: [pointsToPathD(es.poly, true)],
          vertexCount: 4,
        });
      }
    }

    // ===== SOFT PERPENDICULAR CREASE-BEND GRADIENTS + CHALKY CREASE WEAR =====
    const allHairlines: string[] = [];
    let allHairlineVerts = 0;
    const allScuffs: string[] = [];
    let allScuffVerts = 0;

    creases.forEach((cr, idx) => {
      const first = cr.pts[0];
      const last = cr.pts[cr.pts.length - 1];
      const dx = last.x - first.x;
      const dy = last.y - first.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const lightDot = nx * lx + ny * ly;
      const lightSide = lightDot >= 0 ? 1 : -1;
      // Stronger shading when light rakes perpendicularly across the fold!
      const rakeFactor = 0.55 + Math.abs(lightDot) * 0.65;

      const shadowBandW = (14 + foldDepth * 34) * cr.weight * (layout === 'crumpled' ? 0.85 : 1.0);
      const hiBandW = (4.5 + foldDepth * 12) * cr.weight * (layout === 'crumpled' ? 0.78 : 1.0);
      // Matte-calibrated crease highlights in crumpled mode (soft crushed paper, not neon/glass gleam)
      const shadowOp = clamp01((0.11 + foldDepth * 0.26) * cr.weight * rakeFactor);
      const hiOp = clamp01(
        (0.14 + foldDepth * 0.30) * cr.weight * rakeFactor * (layout === 'crumpled' ? 0.66 : 1.0)
      );

      const isOnSheetBorder = (p: Point2D): boolean =>
        p.x <= 2 || p.x >= width - 2 || p.y <= 2 || p.y >= height - 2;
      const taperStart = layout === 'crumpled' && !isOnSheetBorder(first);
      const taperEnd = layout === 'crumpled' && !isOnSheetBorder(last);
      const wavy = layout === 'crumpled' ? noise : undefined;

      const shBands = buildFeatheredBendBands(
        cr.pts,
        shadowBandW,
        -lightSide,
        'dark',
        shadowOp,
        () => nextGradId('bend-sh'),
        taperStart,
        taperEnd,
        wavy,
        idx + 1,
        transform
      );
      for (const b of shBands) {
        gradients.push(b.gradient);
        layers.push(b.layer);
      }

      const hiBands = buildFeatheredBendBands(
        cr.pts,
        hiBandW,
        lightSide,
        'light',
        hiOp,
        () => nextGradId('bend-hi'),
        taperStart,
        taperEnd,
        wavy,
        idx + 201,
        transform
      );
      for (const b of hiBands) {
        gradients.push(b.gradient);
        layers.push(b.layer);
      }

      const wear = buildChalkyCreaseWear(
        cr,
        creaseWear,
        lightSide,
        noise,
        idx + 1,
        rng.fork(`wear-${idx}`),
        transform
      );
      allHairlines.push(...wear.hairlinePaths);
      allHairlineVerts += wear.hairlineVerts;
      allScuffs.push(...wear.scuffPaths);
      allScuffVerts += wear.scuffVerts;
    });

    // ===== FOLD-INTERSECTION PINCH WEAR (subtle asymmetric corner tucks + soft chalky fiber rub) =====
    if (junctions.length > 0 && (foldDepth > 0.15 || creaseWear > 0.15)) {
      const pinchRng = rng.fork('junction-pinch');
      const pinchShadows: string[] = [];
      let pinchVerts = 0;

      for (const junc of junctions) {
        // On structured poster/zine folds, add 1–2 subtle off-axis curved pinch-tucks near the + corner
        // (zero radiating 360° star spikes on either folded or crumpled sheets!)
        if (layout !== 'crumpled' && foldDepth > 0.2) {
          const tuckCount = pinchRng.int(1, 2);
          for (let t = 0; t < tuckCount; t++) {
            const quadAng = (pinchRng.int(0, 3) * 0.5 + 0.25) * Math.PI + pinchRng.range(-0.22, 0.22);
            const startOff = pinchRng.range(4, 11);
            const len = minDim * pinchRng.range(0.022, 0.045) * (0.55 + foldDepth * 0.55);
            const bend = pinchRng.range(-0.22, 0.22) * len;
            const ca = Math.cos(quadAng);
            const sa = Math.sin(quadAng);
            const nx = -sa;
            const ny = ca;
            const maxW = pinchRng.range(0.65, 1.45) * (0.5 + foldDepth * 0.55);
            const segs = 6;
            const sx = junc.x + ca * startOff;
            const sy = junc.y + sa * startOff;

            const lPts: Point2D[] = [];
            const rPts: Point2D[] = [];
            for (let s = 0; s <= segs; s++) {
              const f = s / segs;
              const arc = Math.sin(f * Math.PI);
              const px = sx + ca * (f * len) + nx * bend * arc;
              const py = sy + sa * (f * len) + ny * bend * arc;
              const hw = maxW * arc;
              const pL = { x: px + nx * hw, y: py + ny * hw };
              const pR = { x: px - nx * hw, y: py - ny * hw };
              lPts.push(transform ? transform(pL) : pL);
              rPts.push(transform ? transform(pR) : pR);
            }
            const poly = [...lPts, ...rPts.reverse()];
            pinchShadows.push(pointsToPathD(poly, true));
            pinchVerts += poly.length;
          }
        }

        // Gentle, diffused chalky fiber rub where folded stock layers meet (no tight white sparkle dot!)
        if (creaseWear > 0.1) {
          const rubCount = Math.round(5 + creaseWear * 10);
          for (let b = 0; b < rubCount; b++) {
            const ang = pinchRng.range(0, Math.PI * 2);
            const dist = Math.pow(pinchRng.next(), 1.15) * (5 + creaseWear * 13);
            const rawPt = { x: junc.x + Math.cos(ang) * dist, y: junc.y + Math.sin(ang) * dist };
            const pt = transform ? transform(rawPt) : rawPt;
            const speck = buildOrganicSpeckD(
              pt,
              pinchRng.range(0.32, 0.85 + creaseWear * 0.45),
              pinchRng.range(1.1, 2.2),
              pinchRng.range(0, Math.PI * 2),
              pinchRng
            );
            allScuffs.push(speck.d);
            allScuffVerts += speck.verts;
          }
        }
      }

      if (pinchShadows.length > 0) {
        layers.push({
          id: 'paper-junction-pinch',
          toneIndex: 0,
          opacity: clamp01(0.045 + foldDepth * 0.085),
          fill: true,
          fillRule: 'nonzero',
          paths: [pinchShadows.join(' ')],
          vertexCount: pinchVerts,
        });
      }

      // Secondary curved "knuckle crinkles" clustered near valleys & crumpled junctions
      if (layout === 'crumpled' && foldDepth > 0.18) {
        const knRng = rng.fork('knuckle-crinkles');
        const knShadowPaths: string[] = [];
        let knShadowVerts = 0;
        const knHiPaths: string[] = [];
        let knHiVerts = 0;

        const anchors: Point2D[] = [...junctions];
        for (let i = 0; i < Math.min(18, creases.length); i++) {
          const pts = creases[i].pts;
          if (pts.length >= 2) anchors.push(pts[Math.floor(pts.length * 0.5)]);
        }

        for (const anc of anchors) {
          const count = knRng.int(2, 4);
          for (let k = 0; k < count; k++) {
            const offA = knRng.range(0, Math.PI * 2);
            const offD = knRng.range(8, 56);
            const cx = anc.x + Math.cos(offA) * offD;
            const cy = anc.y + Math.sin(offA) * offD;
            const ang = knRng.range(0, Math.PI);
            const len = knRng.range(16, 46);
            const bend = knRng.range(-0.28, 0.28) * len;
            const ca = Math.cos(ang);
            const sa = Math.sin(ang);
            const nx = -sa;
            const ny = ca;
            const segs = 6;
            const maxW = knRng.range(0.75, 1.85) * (0.45 + foldDepth * 0.6);

            const lPts: Point2D[] = [];
            const rPts: Point2D[] = [];
            for (let s = 0; s <= segs; s++) {
              const f = s / segs;
              const u = (f - 0.5) * len;
              const arc = Math.sin(f * Math.PI);
              const px = cx + u * ca + nx * bend * arc;
              const py = cy + u * sa + ny * bend * arc;
              const hw = maxW * arc;
              const pL = { x: px + nx * hw, y: py + ny * hw };
              const pR = { x: px - nx * hw, y: py - ny * hw };
              lPts.push(transform ? transform(pL) : pL);
              rPts.push(transform ? transform(pR) : pR);
            }
            const poly = [...lPts, ...rPts.reverse()];
            if (knRng.next() < 0.66) {
              knShadowPaths.push(pointsToPathD(poly, true));
              knShadowVerts += poly.length;
            } else {
              knHiPaths.push(pointsToPathD(poly, true));
              knHiVerts += poly.length;
            }
          }
        }

        if (knShadowPaths.length > 0) {
          layers.push({
            id: 'paper-knuckle-shadows',
            toneIndex: 0,
            opacity: clamp01(0.05 + foldDepth * 0.085),
            fill: true,
            fillRule: 'nonzero',
            paths: [knShadowPaths.join(' ')],
            vertexCount: knShadowVerts,
          });
        }
        if (knHiPaths.length > 0 && creaseWear > 0.1) {
          layers.push({
            id: 'paper-knuckle-highlights',
            toneIndex: 3,
            usePaperHighlight: true,
            opacity: clamp01(0.08 + creaseWear * 0.13),
            fill: true,
            fillRule: 'nonzero',
            paths: [knHiPaths.join(' ')],
            vertexCount: knHiVerts,
          });
        }
      }
    }

    if (allHairlines.length > 0) {
      layers.push({
        id: 'paper-crease-highlight',
        toneIndex: 3,
        usePaperHighlight: true,
        opacity: clamp01(0.32 + creaseWear * 0.5),
        fill: true,
        fillRule: 'nonzero',
        paths: [allHairlines.join(' ')],
        vertexCount: allHairlineVerts,
      });
    }

    if (allScuffs.length > 0) {
      layers.push({
        id: 'paper-crease-scuffs',
        toneIndex: 3,
        usePaperHighlight: true,
        opacity: clamp01(0.34 + creaseWear * 0.48),
        fill: true,
        fillRule: 'nonzero',
        paths: [allScuffs.join(' ')],
        vertexCount: allScuffVerts,
      });
    }

    // ===== COTTON / RECYCLED PAPER FIBERS & MINERAL SPECKS =====
    if (fibers > 0.02) {
      const fibRng = rng.fork('paper-fibers');
      const fiberCount = Math.round(fibers * 280);
      const fiberPaths: string[] = [];
      let fiberVerts = 0;

      for (let i = 0; i < fiberCount; i++) {
        const x0 = fibRng.range(0, width);
        const y0 = fibRng.range(0, height);
        const dMod = densitySampler.sample(x0 / width, y0 / height);
        if (fibRng.next() > 0.32 + dMod * 0.75) continue;

        const len1 = fibRng.range(1.8, 4.8);
        const len2 = fibRng.range(1.6, 4.4);
        const a1 = fibRng.range(0, Math.PI * 2);
        const a2 = a1 + fibRng.range(-0.65, 0.65);

        const p0 = { x: x0, y: y0 };
        const p1 = { x: x0 + Math.cos(a1) * len1, y: y0 + Math.sin(a1) * len1 };
        const p2 = { x: p1.x + Math.cos(a2) * len2, y: p1.y + Math.sin(a2) * len2 };
        const tp0 = transform ? transform(p0) : p0;
        const tp1 = transform ? transform(p1) : p1;
        const tp2 = transform ? transform(p2) : p2;

        fiberPaths.push(`M${fmt(tp0.x)} ${fmt(tp0.y)}L${fmt(tp1.x)} ${fmt(tp1.y)}L${fmt(tp2.x)} ${fmt(tp2.y)}`);
        fiberVerts += 3;
      }

      if (fiberPaths.length > 0) {
        layers.push({
          id: 'paper-fibers',
          toneIndex: 1,
          opacity: 0.24 + fibers * 0.24,
          fill: false,
          stroke: true,
          strokeWidth: 0.65,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          paths: [fiberPaths.join(' ')],
          vertexCount: fiberVerts,
        });
      }

      const speckPts = generateStratifiedPoints(
        width,
        height,
        Math.round(fibers * 1100),
        `${seed}:paper-specks`,
        (u, v, prng) => prng.next() < 0.22 + densitySampler.sample(u, v) * 0.38
      );
      const speckPaths: string[] = [];
      let speckVerts = 0;
      for (const sp of speckPts) {
        const pt = transform ? transform(sp) : sp;
        const res = buildOrganicSpeckD(
          pt,
          fibRng.range(0.35, 0.82),
          fibRng.range(1.0, 1.35),
          fibRng.range(0, Math.PI * 2),
          fibRng
        );
        speckPaths.push(res.d);
        speckVerts += res.verts;
      }
      if (speckPaths.length > 0) {
        layers.push({
          id: 'paper-mineral-specks',
          toneIndex: 1,
          opacity: 0.32,
          fill: true,
          fillRule: 'nonzero',
          paths: [speckPaths.join(' ')],
          vertexCount: speckVerts,
        });
      }
    }

    if (!ctx.skipPostOverlays) {
      const gritLayer = buildVectorGritOverlay(width, height, seed, distortion.grainOverlay);
      if (gritLayer) layers.push(gritLayer);
      const koLayer = buildKnockoutDistressLayer(width, height, seed, distortion.knockoutDistress);
      if (koLayer) layers.push(koLayer);
    }

    // Physical paper substrate & fold creases should never be broken by horizontal copier scan-slice tears
    for (const l of layers) {
      if (!l.isKnockout) l.skipSliceGlitch = true;
    }

    const pathCount = layers.reduce((acc, l) => acc + l.paths.length, 0);
    const vertexCount = layers.reduce((acc, l) => acc + l.vertexCount, 0);

    return {
      width,
      height,
      layers,
      gradients,
      stats: {
        pathCount,
        vertexCount,
        computeMs: Math.round(performance.now() - t0),
      },
    };
  },
};
