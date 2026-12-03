import { GlobalDistortionParams, Point2D, VectorLayer } from '../types';
import { buildOrganicDustCluster, generateStratifiedPoints } from './densityField';
import { Noise2D } from './noise';
import { PRNG } from './prng';

export interface SliceBand {
  y0: number;
  y1: number;
  shiftX: number;
}

export interface DistortionContext {
  width: number;
  height: number;
  params: GlobalDistortionParams;
  noise: Noise2D;
  active: boolean;
}

export function createDistortionContext(
  width: number,
  height: number,
  seed: string,
  params: GlobalDistortionParams
): DistortionContext {
  const noise = new Noise2D(`${seed}:distort`);
  // Continuous geometric warps only; horizontal Xerox slice tears are cleanly clipped at SVG export level!
  const active = params.warpAmount > 0.01 || Math.abs(params.pinch) > 0.01;
  return { width, height, params, noise, active };
}

/**
 * Generates deterministic horizontal Xerox paper-jam slice bands
 * used by the SVG exporter for razor-sharp clipped band shifts (zero diagonal edge stretching).
 */
export function computeSliceBands(
  width: number,
  height: number,
  seed: string,
  params: GlobalDistortionParams
): SliceBand[] {
  if (params.sliceGlitch <= 0.01) return [];

  const rng = new PRNG(`${seed}:slices`);
  const bands = Math.max(3, Math.round(params.sliceBands));
  const maxShift = (params.sliceGlitch / 100) * width * 0.14;
  const slices: SliceBand[] = [];

  let y = 0;
  for (let i = 0; i < bands; i++) {
    const remaining = height - y;
    if (remaining <= 0) break;
    const bandH =
      i === bands - 1
        ? remaining
        : Math.max(12, Math.round((remaining / (bands - i)) * rng.range(0.32, 1.8)));
    const isShifted = rng.next() < 0.6;
    const shiftX = isShifted
      ? Math.round((rng.next() < 0.5 ? -1 : 1) * rng.range(0.22, 1.0) * maxShift)
      : 0;
    const y1 = i === bands - 1 ? height : Math.min(height, y + bandH);
    // Merge adjacent unshifted bands so there is never an unnecessary seam between them
    const prev = slices[slices.length - 1];
    if (prev && prev.shiftX === 0 && shiftX === 0) {
      prev.y1 = y1;
    } else {
      slices.push({ y0: y, y1, shiftX });
    }
    y = y1;
  }
  return slices;
}

/**
 * Continuous 2D coordinate warp:
 * 1. Radial pinch / bulge
 * 2. Simplex domain warp displacement
 */
export function distortPoint(p: Point2D, ctx: DistortionContext): Point2D {
  if (!ctx.active) return p;

  let x = p.x;
  let y = p.y;
  const { width, height, params, noise } = ctx;

  // 1. Radial pinch / bulge
  if (Math.abs(params.pinch) > 0.01) {
    const cx = width * 0.5;
    const cy = height * 0.5;
    const dx = (x - cx) / (width * 0.5);
    const dy = (y - cy) / (height * 0.5);
    const r = Math.hypot(dx, dy);
    if (r > 1e-5 && r < 1.45) {
      const strength = (params.pinch / 100) * 0.62;
      const falloff = Math.max(0, 1 - r / 1.45);
      const factor = 1 + strength * falloff * falloff;
      x = cx + dx * factor * width * 0.5;
      y = cy + dy * factor * height * 0.5;
    }
  }

  // 2. Domain warp displacement
  if (params.warpAmount > 0.01) {
    const s = params.warpScale;
    const nx = (x / Math.max(width, height)) * s;
    const ny = (y / Math.max(width, height)) * s;
    const amp = (params.warpAmount / 100) * Math.min(width, height) * 0.14;
    const dx = (noise.fbm(nx, ny, 3) - 0.5) * 2 * amp;
    const dy = (noise.fbm(nx + 7.4, ny + 3.1, 3) - 0.5) * 2 * amp;
    x += dx;
    y += dy;
  }

  return { x, y };
}

export function subdividePolyline(
  pts: Point2D[],
  closed: boolean,
  maxSegmentLen: number
): Point2D[] {
  if (pts.length < 2) return pts;
  const out: Point2D[] = [];
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / maxSegmentLen));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  if (!closed) {
    out.push(pts[pts.length - 1]);
  }
  return out;
}

export function distortPolyline(
  pts: Point2D[],
  ctx: DistortionContext,
  closed = false,
  subdivide = false
): Point2D[] {
  if (!ctx.active) return pts;
  const src =
    subdivide && ctx.active
      ? subdividePolyline(pts, closed, Math.min(ctx.width, ctx.height) / 48)
      : pts;
  return src.map((p) => distortPoint(p, ctx));
}

/**
 * Positive vector toner dust overlay (power-law organic ink specks & micro-clusters).
 */
export function buildVectorGritOverlay(
  width: number,
  height: number,
  seed: string,
  amount: number
): VectorLayer | null {
  if (amount <= 0.5) return null;
  const rng = new PRNG(`${seed}:grit-overlay`);
  const noise = new Noise2D(`${seed}:grit-mask`);
  const norm = amount / 100;
  const targetCells = Math.round(norm * 1400);

  const pts = generateStratifiedPoints(
    width,
    height,
    targetCells,
    `${seed}:grit-overlay-pts`,
    (u, v, prng) => {
      const cluster = noise.fbm(u * 5, v * 5, 2);
      return prng.next() <= cluster * 1.15;
    }
  );

  const paths: string[] = [];
  let vertexCount = 0;
  for (let i = 0; i < pts.length; i++) {
    const res = buildOrganicDustCluster(
      pts[i],
      0.42,
      1.85 + norm * 1.5,
      rng.range(1.0, 1.75),
      rng.range(0, Math.PI * 2),
      rng,
      0.24
    );
    paths.push(...res.paths);
    vertexCount += res.verts;
  }

  if (paths.length === 0) return null;

  return {
    id: 'vector-grit-overlay',
    toneIndex: 0,
    fill: true,
    fillRule: 'nonzero',
    paths: [paths.join(' ')],
    vertexCount,
  };
}

/**
 * Negative Xerox Knockout Distress Layer:
 * Punches organic power-law toner micro-pits and starved paper-tooth clusters
 * OUT of solid ink regions via the SVG <mask>.
 */
export function buildKnockoutDistressLayer(
  width: number,
  height: number,
  seed: string,
  amount: number
): VectorLayer | null {
  if (amount <= 0.5) return null;
  const rng = new PRNG(`${seed}:knockout-distress`);
  const noise = new Noise2D(`${seed}:knockout-cluster`);
  const norm = amount / 100;
  const targetCells = Math.round(norm * 2000);

  const pts = generateStratifiedPoints(
    width,
    height,
    targetCells,
    `${seed}:ko-distress-pts`,
    (u, v, prng) => {
      const cluster = noise.fbm(u * 6.5, v * 6.5, 3);
      return prng.next() <= cluster * 1.12;
    }
  );

  const paths: string[] = [];
  let vertexCount = 0;
  for (let i = 0; i < pts.length; i++) {
    const res = buildOrganicDustCluster(
      pts[i],
      0.42,
      1.8 + norm * 1.85,
      rng.range(1.0, 1.85),
      rng.range(0, Math.PI * 2),
      rng,
      0.28
    );
    paths.push(...res.paths);
    vertexCount += res.verts;
  }

  if (paths.length === 0) return null;

  return {
    id: 'xerox-knockout-distress',
    toneIndex: -1,
    fill: true,
    fillRule: 'nonzero',
    isKnockout: true,
    paths: [paths.join(' ')],
    vertexCount,
  };
}
