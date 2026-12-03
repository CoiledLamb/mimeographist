import {
  GeneratedVectorDoc,
  GeneratorContext,
  GeneratorDefinition,
  Point2D,
  SvgGradientDef,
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
import { hashString, PRNG } from '../engine/prng';
import { extractFilledContours, pointsToPathD } from '../engine/vectorizer';

interface FoldLine {
  x0: number;
  y0: number;
  nx: number; // unit normal
  ny: number;
  tx: number; // unit tangent
  ty: number;
  width: number; // normalized crease half-width
  strength: number;
  shadowSide: number; // +1 or -1: which side lifts off the copier glass casting shadow
}

function fmt(n: number): string {
  return n.toFixed(1);
}

function buildFoldLines(count: number, rng: PRNG): FoldLine[] {
  const folds: FoldLine[] = [];
  for (let i = 0; i < count; i++) {
    const kind = rng.next();
    let angle: number;
    let x0: number;
    let y0: number;

    if (kind < 0.48) {
      // Near-horizontal zine/flyer fold
      angle = rng.range(-0.045, 0.045);
      x0 = 0.5;
      y0 = i === 0 ? rng.range(0.45, 0.55) : rng.range(0.22, 0.78);
    } else if (kind < 0.82) {
      // Near-vertical spine fold
      angle = Math.PI * 0.5 + rng.range(-0.045, 0.045);
      x0 = i === 0 ? rng.range(0.45, 0.55) : rng.range(0.22, 0.78);
      y0 = 0.5;
    } else {
      // Diagonal sheet crease
      angle = rng.range(0.35, 1.15) * (rng.next() < 0.5 ? 1 : -1);
      x0 = rng.range(0.26, 0.74);
      y0 = rng.range(0.26, 0.74);
    }

    const tx = Math.cos(angle);
    const ty = Math.sin(angle);
    folds.push({
      x0,
      y0,
      tx,
      ty,
      nx: -ty,
      ny: tx,
      width: rng.range(0.0022, 0.0046),
      strength: rng.range(0.62, 0.92),
      shadowSide: rng.next() < 0.5 ? 1 : -1,
    });
  }
  return folds;
}

/**
 * Computes clipped endpoints of a normalized fold line across the sheet interior
 * (trimmed inside any active copier margin so creases never punch unnatural side horns).
 */
function sampleFoldSpine(
  fl: FoldLine,
  foldIdx: number,
  width: number,
  height: number,
  marginInsetNorm: number,
  creaseNoise: Noise2D
): Point2D[] {
  const pts: Point2D[] = [];
  const steps = 42;
  const lo = Math.max(0.0, marginInsetNorm);
  const hi = Math.min(1.0, 1.0 - marginInsetNorm);
  const minDim = Math.min(width, height);
  const bowAmp = minDim * 0.008;

  for (let s = 0; s <= steps; s++) {
    const t = (s / steps - 0.5) * 1.5;
    const u = fl.x0 + fl.tx * t;
    const v = fl.y0 + fl.ty * t;
    if (u < lo || u > hi || v < lo || v > hi) continue;

    const wobble = (creaseNoise.fbm(t * 9 + foldIdx * 3.7, 2.4 + foldIdx, 2) - 0.5) * 2 * bowAmp;
    pts.push({
      x: u * width + fl.nx * wobble,
      y: v * height + fl.ny * wobble,
    });
  }
  return pts;
}

/**
 * Builds a subtle feathered copier-lid shadow gradient band on the lifted side of a paper crease
 * (replaces the old blobby marching-squares black caterpillar with real physical glass-lift shading).
 */
function buildCreaseShadowBand(
  spine: Point2D[],
  fl: FoldLine,
  bandWidth: number,
  peakOpacity: number,
  gradId: string,
  transform?: (p: Point2D) => Point2D
): { layer: VectorLayer; gradient: SvgGradientDef } | null {
  if (spine.length < 3 || peakOpacity < 0.02) return null;

  const first = spine[0];
  const last = spine[spine.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const len = Math.hypot(dx, dy);
  if (len < 16) return null;

  const gnx = fl.nx * fl.shadowSide;
  const gny = fl.ny * fl.shadowSide;
  const outerReach = bandWidth * 1.25 + 2;

  const inner: Point2D[] = [];
  const outer: Point2D[] = [];

  for (let i = 0; i < spine.length; i++) {
    const t = i / (spine.length - 1);
    const endFade = smoothstep(0, 0.08, t) * smoothstep(0, 0.08, 1 - t);
    const p = spine[i];
    const pIn = { x: p.x - gnx * 0.5, y: p.y - gny * 0.5 };
    const pOut = { x: p.x + gnx * outerReach * (0.25 + 0.75 * endFade), y: p.y + gny * outerReach * (0.25 + 0.75 * endFade) };
    inner.push(transform ? transform(pIn) : pIn);
    outer.push(transform ? transform(pOut) : pOut);
  }

  const g1 = transform ? transform(first) : first;
  const rawG2 = { x: first.x + gnx * bandWidth, y: first.y + gny * bandWidth };
  const g2 = transform ? transform(rawG2) : rawG2;

  const poly = [...inner, ...outer.reverse()];
  return {
    gradient: {
      id: gradId,
      x1: g1.x,
      y1: g1.y,
      x2: g2.x,
      y2: g2.y,
      stops: [
        { offset: '0%', color: 'dark', opacity: peakOpacity },
        { offset: '22%', color: 'dark', opacity: peakOpacity * 0.48 },
        { offset: '58%', color: 'dark', opacity: peakOpacity * 0.12 },
        { offset: '100%', color: 'dark', opacity: 0 },
      ],
    },
    layer: {
      id: gradId,
      toneIndex: 0,
      gradientId: gradId,
      fill: true,
      fillRule: 'nonzero',
      skipSliceGlitch: true,
      paths: [pointsToPathD(poly, true)],
      vertexCount: poly.length,
    },
  };
}

/**
 * Builds a fine ragged white paper-fiber fissure along a photocopied fold,
 * plus crisp micro-scuff toner breaks along the ridge (contained strictly inside sheet margins).
 */
function buildFoldFissurePaths(
  fl: FoldLine,
  foldIdx: number,
  width: number,
  height: number,
  marginInsetNorm: number,
  creaseNoise: Noise2D,
  transform?: (p: Point2D) => Point2D
): { paths: string[]; verts: number } {
  const paths: string[] = [];
  let verts = 0;
  const steps = 150;
  const minDim = Math.min(width, height);
  const maxHalfPx = Math.max(0.65, fl.width * minDim * 0.52);
  const lo = Math.max(0.0, marginInsetNorm);
  const hi = Math.min(1.0, 1.0 - marginInsetNorm);

  const leftPts: Point2D[] = [];
  const rightPts: Point2D[] = [];

  const flushSegment = () => {
    if (leftPts.length >= 2) {
      const poly = [...leftPts, ...rightPts.reverse()];
      paths.push(pointsToPathD(poly, true));
      verts += poly.length;
    }
    leftPts.length = 0;
    rightPts.length = 0;
  };

  for (let s = 0; s <= steps; s++) {
    const t = (s / steps - 0.5) * 1.5;
    const u = fl.x0 + fl.tx * t;
    const v = fl.y0 + fl.ty * t;
    if (u < lo || u > hi || v < lo || v > hi) {
      flushSegment();
      continue;
    }

    const continuity = creaseNoise.fbm(t * 18 + foldIdx * 5.3, 1.7 + foldIdx, 3);
    const microJag = (creaseNoise.fbm(t * 72 + foldIdx * 9.1, 4.2, 2) - 0.5) * 2;
    const centerWobble = (creaseNoise.fbm(t * 9 + foldIdx * 3.7, 2.4 + foldIdx, 2) - 0.5) * 2 * (minDim * 0.008);

    const openAmount = smoothstep(0.32, 0.76, continuity);
    if (openAmount < 0.08) {
      flushSegment();
      continue;
    }

    const halfW = Math.max(0.3, maxHalfPx * openAmount * (0.55 + Math.abs(microJag) * 0.7));
    const cx = u * width + fl.nx * centerWobble;
    const cy = v * height + fl.ny * centerWobble;

    const asymL = 0.72 + creaseNoise.fbm(t * 48 + foldIdx, 12.1, 2) * 0.55;
    const asymR = 0.72 + creaseNoise.fbm(t * 48 + foldIdx, 19.7, 2) * 0.55;

    const pL = { x: cx + fl.nx * halfW * asymL, y: cy + fl.ny * halfW * asymL };
    const pR = { x: cx - fl.nx * halfW * asymR, y: cy - fl.ny * halfW * asymR };

    leftPts.push(transform ? transform(pL) : pL);
    rightPts.push(transform ? transform(pR) : pR);
  }
  flushSegment();

  return { paths, verts };
}

/**
 * Builds authentic broken, staccato copier drum scuffs aligned strictly to the feed axis
 * (short intermittent micro-skips & dust drag marks instead of long continuous CAD needles).
 */
function buildDrumScratchesLayer(
  width: number,
  height: number,
  amount: number,
  verticalFeed: boolean,
  rng: PRNG,
  noise: Noise2D,
  transform?: (p: Point2D) => Point2D
): VectorLayer | null {
  if (amount <= 0.02) return null;

  const trackCount = Math.max(2, Math.round(amount * 22));
  const paths: string[] = [];
  let verts = 0;

  for (let i = 0; i < trackCount; i++) {
    const trackCoord = rng.range(0.04, 0.96);
    const maxThick = rng.range(0.32, 0.78 + amount * 0.36);
    // Cluster 3–8 short broken ticks along the same roller lane (skips like a real worn drum!)
    const clusterCenter = rng.range(0.12, 0.88);
    const clusterSpan = rng.range(0.14, 0.38);
    const ticks = rng.int(3, 8);

    for (let s = 0; s < ticks; s++) {
      const startFrac = clamp01(clusterCenter + rng.range(-clusterSpan * 0.5, clusterSpan * 0.5));
      const lenFrac = rng.range(0.008, 0.042 + amount * 0.032);
      const endFrac = Math.min(0.985, startFrac + lenFrac);
      if (endFrac - startFrac < 0.005) continue;

      const samples = Math.max(4, Math.round((endFrac - startFrac) * 90));
      const leftPts: Point2D[] = [];
      const rightPts: Point2D[] = [];

      for (let k = 0; k <= samples; k++) {
        const f = k / samples;
        const along = startFrac + (endFrac - startFrac) * f;
        const taper = Math.sin(f * Math.PI);
        const microBreak = noise.fbm(along * 48 + i * 3.1, s * 5.7, 2);
        const halfW = maxThick * 0.5 * taper * (0.4 + microBreak * 0.9);
        const wobble = noise.simplex(along * 26 + i * 7.3, s * 2.1) * 0.38;

        const cx = verticalFeed ? trackCoord * width + wobble : along * width;
        const cy = verticalFeed ? along * height : trackCoord * height + wobble;
        const nx = verticalFeed ? 1 : 0;
        const ny = verticalFeed ? 0 : 1;

        const pL = { x: cx + nx * halfW, y: cy + ny * halfW };
        const pR = { x: cx - nx * halfW, y: cy - ny * halfW };
        leftPts.push(transform ? transform(pL) : pL);
        rightPts.push(transform ? transform(pR) : pR);
      }

      if (leftPts.length >= 3) {
        const poly = [...leftPts, ...rightPts.reverse()];
        paths.push(pointsToPathD(poly, true));
        verts += poly.length;
      }
    }
  }

  if (paths.length === 0) return null;

  return {
    id: 'photocopy-drum-scratches',
    toneIndex: 0,
    fill: true,
    fillRule: 'nonzero',
    opacity: 0.62,
    paths: [paths.join(' ')],
    vertexCount: verts,
  };
}

/**
 * Builds crisp, feed-aligned dusty mechanical roller streak tracks so `ROLLER STREAKS`
 * reads unmistakably as analog xerox drum banding rather than soft vertical blur.
 */
function buildMechanicalRollerLayer(
  width: number,
  height: number,
  strength: number,
  verticalFeed: boolean,
  rollerProfile1D: Float32Array,
  rng: PRNG,
  noise: Noise2D,
  densitySampler: { sample: (u: number, v: number) => number },
  transform?: (p: Point2D) => Point2D
): VectorLayer | null {
  if (strength <= 0.05) return null;

  const laneCount = Math.max(4, Math.round(strength * 28));
  const paths: string[] = [];
  let verts = 0;

  // Pick strongest dirty-roller lanes biased by the 1D roller profile
  for (let i = 0; i < laneCount; i++) {
    let bestU = rng.range(0.05, 0.95);
    let bestScore = -1;
    for (let k = 0; k < 5; k++) {
      const cand = rng.range(0.04, 0.96);
      const idx = Math.min(rollerProfile1D.length - 1, Math.floor(cand * rollerProfile1D.length));
      if (rollerProfile1D[idx] > bestScore) {
        bestScore = rollerProfile1D[idx];
        bestU = cand;
      }
    }

    const dashCount = rng.int(5, 16);
    const laneJitter = rng.range(1.2, 4.2);

    for (let d = 0; d < dashCount; d++) {
      const along = rng.range(0.03, 0.95);
      const u = verticalFeed ? bestU : along;
      const v = verticalFeed ? along : bestU;
      const dm = densitySampler.sample(u, v);
      if (rng.next() > 0.25 + dm * 0.65 + strength * 0.28) continue;

      const segLen = rng.range(0.012, 0.065 + strength * 0.06);
      const endAlong = Math.min(0.98, along + segLen);
      const laneOff = rng.range(-laneJitter, laneJitter);
      const thick = rng.range(0.35, 0.95 + strength * 0.65);

      const samples = 5;
      const lPts: Point2D[] = [];
      const rPts: Point2D[] = [];
      for (let s = 0; s <= samples; s++) {
        const f = s / samples;
        const a = along + (endAlong - along) * f;
        const taper = Math.sin(f * Math.PI);
        const mod = 0.45 + noise.fbm(a * 32 + i * 2.1, d * 4.3, 2) * 0.75;
        const hw = thick * 0.5 * taper * mod;
        const cx = verticalFeed ? bestU * width + laneOff : a * width;
        const cy = verticalFeed ? a * height : bestU * height + laneOff;
        const nx = verticalFeed ? 1 : 0;
        const ny = verticalFeed ? 0 : 1;
        const pL = { x: cx + nx * hw, y: cy + ny * hw };
        const pR = { x: cx - nx * hw, y: cy - ny * hw };
        lPts.push(transform ? transform(pL) : pL);
        rPts.push(transform ? transform(pR) : pR);
      }
      const poly = [...lPts, ...rPts.reverse()];
      paths.push(pointsToPathD(poly, true));
      verts += poly.length;
    }
  }

  if (paths.length === 0) return null;

  return {
    id: 'photocopy-roller-streaks',
    toneIndex: 1,
    opacity: clamp01(0.28 + strength * 0.42),
    fill: true,
    fillRule: 'nonzero',
    paths: [paths.join(' ')],
    vertexCount: verts,
  };
}

/**
 * Builds delicate, curved cotton/paper micro-lint fibers (gives PRINTER MIST, WHITE DUST,
 * and SCANNER GLASS organic physical debris variety beyond uniform dots).
 */
function buildMicroLintLayer(
  width: number,
  height: number,
  count: number,
  rng: PRNG,
  densitySampler: { sample: (u: number, v: number) => number },
  transform?: (p: Point2D) => Point2D
): VectorLayer | null {
  if (count <= 0) return null;

  const paths: string[] = [];
  let verts = 0;

  for (let i = 0; i < count; i++) {
    const x0 = rng.range(0.02, 0.98) * width;
    const y0 = rng.range(0.02, 0.98) * height;
    const d = densitySampler.sample(x0 / width, y0 / height);
    if (rng.next() > 0.24 + d * 0.76) continue;

    const len = rng.range(4.5, 16.5);
    const ang = rng.range(0, Math.PI * 2);
    const curl = rng.range(-0.95, 0.95);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const nx = -sa;
    const ny = ca;

    const p0: Point2D = { x: x0, y: y0 };
    const p1: Point2D = {
      x: x0 + ca * len * 0.5 + nx * len * curl * 0.28,
      y: y0 + sa * len * 0.5 + ny * len * curl * 0.28,
    };
    const p2: Point2D = {
      x: x0 + ca * len + nx * len * curl * 0.12,
      y: y0 + sa * len + ny * len * curl * 0.12,
    };

    const t0 = transform ? transform(p0) : p0;
    const t1 = transform ? transform(p1) : p1;
    const t2 = transform ? transform(p2) : p2;

    paths.push(`M${fmt(t0.x)} ${fmt(t0.y)}Q${fmt(t1.x)} ${fmt(t1.y)} ${fmt(t2.x)} ${fmt(t2.y)}`);
    verts += 3;
  }

  if (paths.length === 0) return null;

  return {
    id: 'photocopy-micro-lint',
    toneIndex: 0,
    opacity: 0.68,
    fill: false,
    stroke: true,
    strokeWidth: 0.62,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    paths: [paths.join(' ')],
    vertexCount: verts,
  };
}

/**
 * Builds a crisp, slightly skewed flatbed scanner-lid dark void frame around a physical paper sheet,
 * replacing the blobby melted border when in `SCANNER GLASS` profile.
 */
function buildScannerLidFrame(
  width: number,
  height: number,
  borderBurn: number,
  lidSkewX: number,
  lidSkewY: number,
  noise: Noise2D,
  nextGradId: (p: string) => string,
  transform?: (p: Point2D) => Point2D
): { layers: VectorLayer[]; gradients: SvgGradientDef[]; insetNorm: number } {
  const insetNorm = 0.022 + borderBurn * 0.048;
  const mx = width * insetNorm;
  const my = height * insetNorm;
  const skewPxX = lidSkewX * width * 0.65;
  const skewPxY = lidSkewY * height * 0.65;

  // Slightly skewed physical paper corners inside the dark scanner bed
  const corners: Point2D[] = [
    { x: mx + skewPxX, y: my - skewPxY },
    { x: width - mx + skewPxX * 0.6, y: my + skewPxY },
    { x: width - mx - skewPxX, y: height - my + skewPxY * 0.6 },
    { x: mx - skewPxX * 0.6, y: height - my - skewPxY },
  ];

  // Subdivide paper edge with crisp micro paper-cut deckle (~0.8–1.8px)
  const innerEdge: Point2D[] = [];
  for (let e = 0; e < 4; e++) {
    const a = corners[e];
    const b = corners[(e + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const steps = 18;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const tooth = (noise.fbm(t * 14 + e * 5.1, e * 2.3, 2) - 0.5) * 2.4;
      const p = { x: a.x + dx * t + nx * tooth, y: a.y + dy * t + ny * tooth };
      innerEdge.push(transform ? transform(p) : p);
    }
  }

  const outerRect: Point2D[] = [
    { x: -2, y: -2 },
    { x: width + 2, y: -2 },
    { x: width + 2, y: height + 2 },
    { x: -2, y: height + 2 },
  ].map((p) => (transform ? transform(p) : p));

  const frameD = `${pointsToPathD(outerRect, true)} ${pointsToPathD([...innerEdge].reverse(), true)}`;

  const layers: VectorLayer[] = [
    {
      id: 'scanner-lid-void',
      toneIndex: 0,
      fill: true,
      fillRule: 'evenodd',
      opacity: 0.94,
      skipSliceGlitch: true,
      paths: [frameD],
      vertexCount: outerRect.length + innerEdge.length,
    },
  ];

  // Subtle inward glass-edge shadow along top & left of the scanned sheet
  const gradients: SvgGradientDef[] = [];
  const castBand = Math.min(width, height) * (0.018 + borderBurn * 0.025);
  const gTopId = nextGradId('scan-sh-t');
  const gTop1 = transform ? transform(corners[0]) : corners[0];
  const gTop2 = transform ? transform({ x: corners[0].x, y: corners[0].y + castBand }) : { x: corners[0].x, y: corners[0].y + castBand };
  gradients.push({
    id: gTopId,
    x1: gTop1.x,
    y1: gTop1.y,
    x2: gTop2.x,
    y2: gTop2.y,
    stops: [
      { offset: '0%', color: 'dark', opacity: 0.24 },
      { offset: '45%', color: 'dark', opacity: 0.07 },
      { offset: '100%', color: 'dark', opacity: 0 },
    ],
  });
  const topPoly = [
    corners[0],
    corners[1],
    { x: corners[1].x, y: corners[1].y + castBand },
    { x: corners[0].x, y: corners[0].y + castBand },
  ].map((p) => (transform ? transform(p) : p));
  layers.push({
    id: gTopId,
    toneIndex: 0,
    gradientId: gTopId,
    fill: true,
    fillRule: 'nonzero',
    skipSliceGlitch: true,
    paths: [pointsToPathD(topPoly, true)],
    vertexCount: 4,
  });

  const gLeftId = nextGradId('scan-sh-l');
  const gL1 = transform ? transform(corners[0]) : corners[0];
  const gL2 = transform ? transform({ x: corners[0].x + castBand, y: corners[0].y }) : { x: corners[0].x + castBand, y: corners[0].y };
  gradients.push({
    id: gLeftId,
    x1: gL1.x,
    y1: gL1.y,
    x2: gL2.x,
    y2: gL2.y,
    stops: [
      { offset: '0%', color: 'dark', opacity: 0.20 },
      { offset: '45%', color: 'dark', opacity: 0.06 },
      { offset: '100%', color: 'dark', opacity: 0 },
    ],
  });
  const leftPoly = [
    corners[0],
    { x: corners[0].x + castBand, y: corners[0].y },
    { x: corners[3].x + castBand, y: corners[3].y },
    corners[3],
  ].map((p) => (transform ? transform(p) : p));
  layers.push({
    id: gLeftId,
    toneIndex: 0,
    gradientId: gLeftId,
    fill: true,
    fillRule: 'nonzero',
    skipSliceGlitch: true,
    paths: [pointsToPathD(leftPoly, true)],
    vertexCount: 4,
  });

  return { layers, gradients, insetNorm };
}

export const photocopyGenerator: GeneratorDefinition = {
  id: 'photocopy',
  name: 'PHOTOCOPY // REPROGRAPHIC DECAY',
  shortName: 'PHOTOCOPY',
  code: '01',
  subStyleKey: 'profile',
  description:
    'Multi-generation copier toner burnout, powdery margin spray, 1D mechanical roller tracks, glass-lift fold shadows, and curved micro-lint & drum scuffs.',
  controls: [
    {
      type: 'select',
      key: 'profile',
      label: 'COPIER PROFILE',
      defaultValue: 'toner-decay',
      options: [
        { value: 'toner-decay', label: 'TONER DECAY' },
        { value: 'roller-streaks', label: 'ROLLER STREAKS' },
        { value: 'folded-sheet', label: 'FOLDED SHEET' },
        { value: 'scanner-glass', label: 'SCANNER GLASS' },
        { value: 'printer-mist', label: 'PRINTER MIST' },
      ],
    },
    { type: 'range', key: 'coverage', label: 'TONER COVERAGE', min: 2, max: 88, step: 1, defaultValue: 44, unit: '%' },
    { type: 'range', key: 'contrast', label: 'COPY GENERATION', min: 15, max: 100, step: 1, defaultValue: 78, unit: '%' },
    { type: 'range', key: 'borderBurn', label: 'COPIER MARGIN', min: 0, max: 100, step: 1, defaultValue: 48, unit: '%' },
    { type: 'range', key: 'streakStrength', label: 'ROLLER STREAKS', min: 0, max: 100, step: 1, defaultValue: 38, unit: '%' },
    { type: 'range', key: 'foldCount', label: 'PAPER CREASES', min: 0, max: 5, step: 1, defaultValue: 1 },
    { type: 'range', key: 'glassDust', label: 'TONER DUST', min: 0, max: 100, step: 1, defaultValue: 58, unit: '%' },
    { type: 'range', key: 'drumScratches', label: 'DRUM SCRATCHES', min: 0, max: 100, step: 1, defaultValue: 14, unit: '%' },
    { type: 'range', key: 'tones', label: 'TONAL LEVELS', min: 1, max: 4, step: 1, defaultValue: 2 },
  ],
  generate(ctx: GeneratorContext): GeneratedVectorDoc {
    const t0 = performance.now();
    const { width, height, seed, params, density, customDensityMap, distortion } = ctx;

    const profile = String(params.profile ?? 'toner-decay');
    const coverage = Number(params.coverage ?? 44) / 100;
    const contrast = Number(params.contrast ?? 78) / 100;
    const borderBurn = Number(params.borderBurn ?? 48) / 100;
    const streakStrength = Number(params.streakStrength ?? 38) / 100;
    const foldCount = Math.max(0, Math.min(5, Math.round(Number(params.foldCount ?? 1))));
    const glassDust = Number(params.glassDust ?? 58) / 100;
    const drumScratches = Number(params.drumScratches ?? 14) / 100;
    const tones = Math.max(1, Math.min(4, Math.round(Number(params.tones ?? 2))));

    const rng = new PRNG(`${seed}:photocopy`);
    const macroNoise = new Noise2D(`${seed}:pc-macro`);
    const microNoise = new Noise2D(`${seed}:pc-micro`);
    const streakNoise = new Noise2D(`${seed}:pc-streak`);
    const roughNoise = new Noise2D(`${seed}:pc-rough`);
    const densitySampler = createDensitySampler(width, height, seed, density, customDensityMap);
    const distCtx = createDistortionContext(width, height, seed, distortion);

    const gradTag = hashString(`${seed}:${ctx.skipPostOverlays ? 'l2' : 'l1'}:${profile}`).toString(36);
    let gradSeq = 1;
    const nextGradId = (prefix: string) => `mg-${prefix}-${gradTag}-${gradSeq++}`;

    const aspect = width / height;
    const maxDim = 252;
    const cols = aspect >= 1 ? maxDim : Math.round(maxDim * aspect);
    const rows = aspect >= 1 ? Math.round(maxDim / aspect) : maxDim;
    const field = new Float32Array(cols * rows);

    const ox = rng.range(-10, 10);
    const oy = rng.range(-10, 10);
    const effectiveFolds = profile === 'folded-sheet' ? Math.max(2, foldCount) : foldCount;
    const folds = buildFoldLines(effectiveFolds, rng.fork('folds'));

    const lidSkewX = rng.range(-0.018, 0.018);
    const lidSkewY = rng.range(-0.018, 0.018);
    const verticalFeed = profile === 'roller-streaks' ? rng.next() < 0.8 : true;

    // Precompute true 1D mechanical roller profile perpendicular to paper feed
    const perpCount = verticalFeed ? cols : rows;
    const rollerProfile1D = new Float32Array(perpCount);
    for (let i = 0; i < perpCount; i++) {
      const p = i / (perpCount - 1);
      const fineTrack = streakNoise.ridged(p * 48 + ox * 0.7, 0.37, 3);
      const broadTrack = streakNoise.fbm(p * 12 + ox * 0.4, 3.19, 2);
      const sharpLine = Math.pow(fineTrack, 1.9);
      rollerProfile1D[i] = clamp01(sharpLine * 0.7 + broadTrack * 0.3);
    }

    // Margin inset used to keep paper creases strictly inside the physical sheet (no side horns!)
    const marginDepthNorm =
      profile === 'scanner-glass'
        ? 0.022 + borderBurn * 0.048
        : borderBurn > 0.02
          ? 0.028 + borderBurn * 0.088
          : 0;

    for (let r = 0; r < rows; r++) {
      const v = r / (rows - 1);
      for (let c = 0; c < cols; c++) {
        const u = c / (cols - 1);
        const dField = densitySampler.sample(u, v);

        const macro = macroNoise.domainWarp(u * 4.2 * aspect + ox, v * 4.2 + oy, 0.85, 3).value;
        const fine = microNoise.fbm(u * 22 * aspect + 4.2, v * 22 + 1.9, 3);
        const microBreak = microNoise.fbm(u * 46 * aspect + 9.7, v * 46 + 6.3, 2);

        const perpIdx = verticalFeed ? c : r;
        const feedFade = streakNoise.fbm(
          (verticalFeed ? u * 6.5 : u * 1.35) * aspect + 1.4,
          verticalFeed ? v * 1.35 : v * 6.5,
          2
        );
        const rollerVal = rollerProfile1D[perpIdx] * (0.42 + feedFade * 0.78);
        const rollerMul =
          profile === 'roller-streaks'
            ? Math.max(0.72, streakStrength * 1.35)
            : streakStrength * 0.62;

        let val: number;
        if (profile === 'scanner-glass') {
          // Clean flatbed interior with only faint glass smudge clouds (crisp lid frame added separately)
          val = dField * 0.34 + macro * 0.24 + fine * 0.20 + microBreak * 0.14 + rollerVal * rollerMul * 0.22 - 0.32;
        } else if (profile === 'roller-streaks') {
          val = dField * 0.34 + rollerVal * 0.52 + macro * 0.18 + fine * 0.14 + microBreak * 0.08;
        } else {
          val = dField * 0.42 + macro * 0.28 + fine * 0.20 + microBreak * 0.12 + rollerVal * rollerMul * 0.36;
        }

        // Crisp-skewed copier margin burnout (tight ragged paper edge instead of melted 75px amoeba blobs!)
        if (borderBurn > 0.02 && profile !== 'scanner-glass') {
          const edgeDist = Math.min(
            u + lidSkewX * (v - 0.5),
            1 - u - lidSkewX * (v - 0.5),
            v + lidSkewY * (u - 0.5),
            1 - v - lidSkewY * (u - 0.5)
          );
          // High-frequency dry paper edge tooth (small amplitude -> crisp sheet rectangle, not lava lamp)
          const macroDrift = (macroNoise.fbm(u * 6 * aspect + 2.1, v * 6 + 5.4, 2) - 0.5) * 0.022;
          const fineTooth = (microNoise.fbm(u * 28 * aspect + 7.1, v * 28 + 3.4, 3) - 0.5) * 0.036;
          const burn = 1 - smoothstep(marginDepthNorm * 0.48, marginDepthNorm * 1.08, edgeDist + macroDrift + fineTooth);
          val += burn * (0.58 + borderBurn * 0.44);
        }

        const centered = (val - 0.5) * (1.0 + contrast * 1.55) + 0.5;
        field[r * cols + c] = clamp01(centered);
      }
    }

    const layers: VectorLayer[] = [];
    const gradients: SvgGradientDef[] = [];
    const transform = distCtx.active
      ? (p: Point2D) => distortPoint(p, distCtx)
      : undefined;

    const baseThresh = 1 - coverage;
    // Tighter tonal spread + independent noise jitter on secondary tone eliminates uniform "Offset Path" grey rim
    const spread = tones === 1 ? 0 : Math.min(0.2, 0.068 * tones);
    const toneMap: number[][] = [[0], [2, 0], [3, 1, 0], [3, 2, 1, 0]];
    const toneOrder = toneMap[tones - 1];

    const simplifyTol = Math.max(0.25, distortion.simplifyTolerance);
    const minArea = Math.max(0, distortion.minSpeckArea);
    const smoothPasses = distortion.curveSmooth >= 1 ? 1 : 0;

    if (profile === 'printer-mist') {
      // ===== ATMOSPHERIC PRINTER MIST & WHITE DUST OVERLAY =====
      // Combines sculpted micro-toner mist clouds (respecting Exposure Field), soft haze blooms,
      // varied dust clusters, and delicate curved micro-lint fibers.
      const mistRng = rng.fork('pc-mist');
      const fineTarget = Math.round(2200 + (coverage * 0.85 + glassDust) * 4400);
      const mistPts = generateStratifiedPoints(
        width,
        height,
        fineTarget,
        `${seed}:pc-mist-pts`,
        (u, v, prng) => {
          const d = densitySampler.sample(u, v);
          const cloud = macroNoise.domainWarp(u * 3.8 * aspect + ox, v * 3.8 + oy, 0.65, 2).value;
          const micro = microNoise.fbm(u * 18 * aspect + 2.3, v * 18 + 5.1, 2);
          // Strong exposure + cloud modulation gives unmistakable atmospheric mist drifts
          const prob = clamp01(
            (0.03 + coverage * 0.58) * Math.pow(0.18 + d * 0.92, 1.35) * (0.25 + cloud * 1.15) * (0.55 + micro * 0.75)
          );
          return prng.next() < prob;
        }
      );

      // Pure micro-toner mist drifts: dense ultra-fine powdery micro-specks concentrated inside
      // soft warped cloud pockets (100% authentic laser/copier toner mist with zero polygon edges!)
      if (tones > 1 && coverage > 0.06) {
        const hazeRng = rng.fork('pc-haze-clouds');
        const cloudTarget = Math.round(1800 + coverage * 4800);
        const cloudPts = generateStratifiedPoints(
          width,
          height,
          cloudTarget,
          `${seed}:pc-mist-clouds`,
          (u, v, prng) => {
            const d = densitySampler.sample(u, v);
            const cloud = macroNoise.domainWarp(u * 3.1 * aspect + ox + 4.1, v * 3.1 + oy + 2.7, 0.85, 3).value;
            const bank = smoothstep(0.46, 0.84, cloud);
            if (bank <= 0.02) return false;
            const prob = clamp01(bank * (0.28 + d * 0.78) * (0.38 + coverage * 0.72));
            return prng.next() < prob;
          }
        );

        if (cloudPts.length > 0) {
          const cloudPaths: string[] = [];
          let cloudVerts = 0;
          for (let i = 0; i < cloudPts.length; i++) {
            const pt = transform ? transform(cloudPts[i]) : cloudPts[i];
            const res = buildOrganicDustCluster(
              pt,
              0.26,
              0.58 + coverage * 0.35,
              hazeRng.range(1.0, 1.38),
              hazeRng.range(0, Math.PI * 2),
              hazeRng,
              0.32
            );
            cloudPaths.push(...res.paths);
            cloudVerts += res.verts;
          }
          layers.push({
            id: 'photocopy-mist-clouds',
            toneIndex: 2,
            opacity: 0.34,
            fill: true,
            fillRule: 'nonzero',
            paths: [cloudPaths.join(' ')],
            vertexCount: cloudVerts,
          });
        }
      }

      const primaryMist: string[] = [];
      let primaryVerts = 0;
      const faintMist: string[] = [];
      let faintVerts = 0;

      for (let i = 0; i < mistPts.length; i++) {
        const pt = transform ? transform(mistPts[i]) : mistPts[i];
        const isFineFog = mistRng.next() < 0.62;
        const res = buildOrganicDustCluster(
          pt,
          isFineFog ? 0.28 : 0.42,
          isFineFog ? 0.72 + coverage * 0.48 : 1.15 + coverage * 0.95,
          mistRng.range(1.0, 1.55),
          mistRng.range(0, Math.PI * 2),
          mistRng,
          isFineFog ? 0.24 : 0.18
        );
        if (!isFineFog) {
          primaryMist.push(...res.paths);
          primaryVerts += res.verts;
        } else {
          faintMist.push(...res.paths);
          faintVerts += res.verts;
        }
      }

      if (faintMist.length > 0) {
        layers.push({
          id: 'photocopy-toner-2',
          toneIndex: tones > 1 ? 2 : 0,
          opacity: 0.42,
          fill: true,
          fillRule: 'nonzero',
          paths: [faintMist.join(' ')],
          vertexCount: faintVerts,
        });
      }
      if (primaryMist.length > 0) {
        layers.push({
          id: 'photocopy-toner-dust',
          toneIndex: 0,
          opacity: 0.84,
          fill: true,
          fillRule: 'nonzero',
          paths: [primaryMist.join(' ')],
          vertexCount: primaryVerts,
        });
      }

      // Delicate curved cotton/paper micro-lint hairs mixed into dust/mist
      const lintCount = Math.round(18 + glassDust * 52);
      const lintLayer = buildMicroLintLayer(
        width,
        height,
        lintCount,
        rng.fork('pc-mist-lint'),
        densitySampler,
        transform
      );
      if (lintLayer) layers.push(lintLayer);
    } else {
      // ===== TONER DECAY / ROLLER STREAKS / FOLDED SHEET / SCANNER GLASS =====
      if (profile === 'scanner-glass' && borderBurn > 0.04) {
        const frame = buildScannerLidFrame(
          width,
          height,
          borderBurn,
          lidSkewX,
          lidSkewY,
          microNoise,
          nextGradId,
          transform
        );
        gradients.push(...frame.gradients);
        layers.push(...frame.layers);
      }

      for (let i = 0; i < tones; i++) {
        const frac = tones === 1 ? 0.5 : i / (tones - 1);
        const threshold = clamp01(baseThresh - spread * 0.5 + frac * spread);

        // Break up secondary grey tone with independent high-freq noise field so it never looks like a uniform Offset Path rim!
        let traceField = field;
        if (tones > 1 && i < tones - 1) {
          traceField = new Float32Array(cols * rows);
          for (let r = 0; r < rows; r++) {
            const v = r / (rows - 1);
            for (let c = 0; c < cols; c++) {
              const u = c / (cols - 1);
              const breakN = (microNoise.fbm(u * 26 * aspect + i * 7.3, v * 26 + i * 4.1, 3) - 0.5) * 0.24;
              traceField[r * cols + c] = clamp01(field[r * cols + c] + breakN);
            }
          }
        }

        const res = extractFilledContours(traceField, cols, rows, width, height, threshold, {
          simplifyTolerance: simplifyTol,
          smoothPasses,
          minArea,
          transform,
          edgeRoughness: 1.55 + contrast * 1.65,
          roughnessNoise: roughNoise,
          roughnessFreq: 0.135,
          bounds: { width, height },
        });

        if (res.paths.length > 0) {
          layers.push({
            id: `photocopy-toner-${i + 1}`,
            toneIndex: toneOrder[i],
            fill: true,
            fillRule: 'evenodd',
            paths: res.paths,
            vertexCount: res.vertexCount,
          });
        }
      }

      // Dedicated powdery dry-toner transition spray along burnout edges (replaces smooth plastic rim with crisp xerox powder!)
      const sprayRng = rng.fork('pc-edge-spray');
      const sprayTarget = Math.round(1400 + (coverage * 0.6 + borderBurn * 0.8 + glassDust * 0.5) * 2600);
      const sprayPts = generateStratifiedPoints(
        width,
        height,
        sprayTarget,
        `${seed}:pc-spray-pts`,
        (u, v, prng) => {
          const col = Math.min(cols - 1, Math.floor(u * cols));
          const row = Math.min(rows - 1, Math.floor(v * rows));
          const d = field[row * cols + col];
          // Cluster tightly around the toner threshold transition band!
          const bandDist = Math.abs(d - baseThresh);
          if (bandDist > 0.24) return false;
          const bandProb = Math.pow(1 - bandDist / 0.24, 1.45) * 0.82;
          return prng.next() < bandProb;
        }
      );

      if (sprayPts.length > 0) {
        const sprayPaths: string[] = [];
        let sprayVerts = 0;
        for (let i = 0; i < sprayPts.length; i++) {
          const pt = transform ? transform(sprayPts[i]) : sprayPts[i];
          const res = buildOrganicDustCluster(
            pt,
            0.38,
            1.45 + contrast * 0.85,
            sprayRng.range(1.0, 1.75),
            sprayRng.range(0, Math.PI * 2),
            sprayRng,
            0.28
          );
          sprayPaths.push(...res.paths);
          sprayVerts += res.verts;
        }
        layers.push({
          id: 'photocopy-toner-spray',
          toneIndex: 0,
          opacity: 0.88,
          fill: true,
          fillRule: 'nonzero',
          paths: [sprayPaths.join(' ')],
          vertexCount: sprayVerts,
        });
      }
    }

    // Crisp mechanical roller streak tracks (visible even at moderate 30% Roller Streaks!)
    if (profile !== 'printer-mist' && streakStrength > 0.05) {
      const effectiveRoller = profile === 'roller-streaks' ? Math.max(0.68, streakStrength) : streakStrength;
      const rollerLayer = buildMechanicalRollerLayer(
        width,
        height,
        effectiveRoller,
        verticalFeed,
        rollerProfile1D,
        rng.fork('pc-mech-roller'),
        streakNoise,
        densitySampler,
        transform
      );
      if (rollerLayer) layers.push(rollerLayer);
    }

    // Power-law organic toner dust & micro-clusters (skipped in printer-mist which builds its own layered mist)
    if (glassDust > 0.02 && profile !== 'printer-mist') {
      const targetDust = Math.round(glassDust * (profile === 'scanner-glass' ? 3000 : 2200));
      const dustRng = rng.fork('pc-dust-shape');
      const dustPts = generateStratifiedPoints(
        width,
        height,
        targetDust,
        `${seed}:pc-dust-pts`,
        (u, v, prng) => {
          const col = Math.min(cols - 1, Math.floor(u * cols));
          const row = Math.min(rows - 1, Math.floor(v * rows));
          const d = field[row * cols + col];
          const edgeBand = 1 - Math.abs(d - baseThresh) * 2.4;
          const baseProb = profile === 'scanner-glass' ? 0.28 : 0.11;
          return prng.next() < Math.max(baseProb, edgeBand * 0.72 + d * 0.30);
        }
      );

      const dustPaths: string[] = [];
      let dustVerts = 0;
      for (let i = 0; i < dustPts.length; i++) {
        const pt = transform ? transform(dustPts[i]) : dustPts[i];
        const elong =
          profile === 'roller-streaks' ? dustRng.range(1.2, 2.8) : dustRng.range(1.0, 1.55);
        const ang =
          profile === 'roller-streaks'
            ? (verticalFeed ? Math.PI * 0.5 : 0) + dustRng.range(-0.08, 0.08)
            : dustRng.range(0, Math.PI * 2);
        const res = buildOrganicDustCluster(
          pt,
          0.38,
          1.55 + glassDust * 1.25,
          elong,
          ang,
          dustRng,
          profile === 'scanner-glass' ? 0.28 : 0.20
        );
        dustPaths.push(...res.paths);
        dustVerts += res.verts;
      }

      if (dustPaths.length > 0) {
        layers.push({
          id: 'photocopy-toner-dust',
          toneIndex: 0,
          fill: true,
          fillRule: 'nonzero',
          paths: [dustPaths.join(' ')],
          vertexCount: dustVerts,
        });
      }

      if (profile === 'scanner-glass') {
        const scanLint = buildMicroLintLayer(
          width,
          height,
          Math.round(16 + glassDust * 42),
          rng.fork('pc-scan-lint'),
          densitySampler,
          transform
        );
        if (scanLint) layers.push(scanLint);
      }
    }

    // Broken, staccato feed-parallel drum scuffs
    const scratchLayer = buildDrumScratchesLayer(
      width,
      height,
      drumScratches,
      verticalFeed,
      rng.fork('pc-drum-scratches'),
      streakNoise,
      transform
    );
    if (scratchLayer) layers.push(scratchLayer);

    // Physical paper fold shadow gradients + fine ragged white fissure (strictly inside sheet margins!)
    if (folds.length > 0) {
      const creasePaths: string[] = [];
      let creaseVerts = 0;
      const minDim = Math.min(width, height);
      const isFoldedProfile = profile === 'folded-sheet';

      for (let f = 0; f < folds.length; f++) {
        const fl = folds[f];
        const spine = sampleFoldSpine(fl, f, width, height, marginDepthNorm, microNoise);
        const shBandW = minDim * (isFoldedProfile ? 0.045 : 0.032) * fl.strength;
        const shPeakOp = clamp01((isFoldedProfile ? 0.24 : 0.16) * fl.strength * (0.65 + contrast * 0.45));
        const shBand = buildCreaseShadowBand(
          spine,
          fl,
          shBandW,
          shPeakOp,
          nextGradId('pc-fold-sh'),
          transform
        );
        if (shBand) {
          gradients.push(shBand.gradient);
          layers.push(shBand.layer);
        }

        if (!ctx.skipPostOverlays) {
          const res = buildFoldFissurePaths(fl, f, width, height, marginDepthNorm, microNoise, transform);
          creasePaths.push(...res.paths);
          creaseVerts += res.verts;
        }
      }

      if (creasePaths.length > 0) {
        layers.push({
          id: 'photocopy-crease-knockout',
          toneIndex: -1,
          fill: true,
          fillRule: 'nonzero',
          isKnockout: true,
          paths: [creasePaths.join(' ')],
          vertexCount: creaseVerts,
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
      gradients: gradients.length > 0 ? gradients : undefined,
      stats: {
        pathCount,
        vertexCount,
        computeMs: Math.round(performance.now() - t0),
      },
    };
  },
};
