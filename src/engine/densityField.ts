import { CustomDensityMap, DensityFieldParams, Point2D } from '../types';
import { clamp01, Noise2D, smoothstep } from './noise';
import { PRNG } from './prng';
import { fmt, pointsToBezierPathD } from './vectorizer';

export const DEFAULT_DENSITY_FIELD: DensityFieldParams = {
  mode: 'cloudy-wash',
  angle: 135,
  strength: 72,
  scale: 2.2,
  invertField: false,
};

export interface DensitySampler {
  /** Sample normalized density in [0, 1] at normalized coordinates u, v in [0, 1] */
  sample: (u: number, v: number) => number;
}

/**
 * Shared spatial density field evaluator used by all 3 analog print engines.
 * Drives where toner, grit, or halftone dots fall heavily vs. fade out.
 */
export function createDensitySampler(
  width: number,
  height: number,
  seed: string,
  params: DensityFieldParams,
  customMap: CustomDensityMap | null
): DensitySampler {
  const aspect = width / height;
  const noise = new Noise2D(`${seed}:density-field`);
  const rng = new PRNG(`${seed}:density-rng`);
  const ox = rng.range(-12, 12);
  const oy = rng.range(-12, 12);

  const rad = (params.angle * Math.PI) / 180;
  const ca = Math.cos(rad);
  const sa = Math.sin(rad);
  const strength = clamp01(params.strength / 100);
  const scale = Math.max(0.4, params.scale);
  const mode = params.mode === 'custom-image' && !customMap ? 'cloudy-wash' : params.mode;

  const sampleRaw = (u: number, v: number): number => {
    const cu = clamp01(u);
    const cv = clamp01(v);

    if (mode === 'uniform') {
      return 0.56;
    }

    if (mode === 'custom-image' && customMap) {
      const ix = Math.min(customMap.width - 1, Math.floor(cu * customMap.width));
      const iy = Math.min(customMap.height - 1, Math.floor(cv * customMap.height));
      return customMap.data[iy * customMap.width + ix];
    }

    if (mode === 'linear-fade') {
      const dx = cu - 0.5;
      const dy = cv - 0.5;
      const proj = 0.5 + (dx * ca + dy * sa) * 1.15;
      const organicBreak = (noise.fbm(cu * scale * aspect + ox, cv * scale + oy, 3) - 0.5) * 0.24;
      return clamp01(proj + organicBreak);
    }

    if (mode === 'diagonal-sweep') {
      const dx = cu - 0.5;
      const dy = cv - 0.5;
      const perp = dx * ca + dy * sa;
      const along = -dx * sa + dy * ca;
      const wave = (noise.fbm(along * scale * 0.9 + ox, perp * scale * 1.4 + oy, 3) - 0.5) * 0.36;
      const band = 1 - Math.min(1, Math.abs(perp + wave * 0.65) * 2.05);
      return clamp01(smoothstep(0.05, 0.92, band) * 0.88 + 0.08 + wave * 0.2);
    }

    if (mode === 'radial-burn') {
      const dx = (cu - 0.5) * 2;
      const dy = (cv - 0.5) * 2;
      const r = Math.hypot(dx, dy) / 1.25;
      const wobble = (noise.fbm(cu * scale * aspect + ox, cv * scale + oy, 3) - 0.5) * 0.28;
      return clamp01(smoothstep(0.15, 1.05, r + wobble));
    }

    if (mode === 'copier-border') {
      const distEdge = Math.min(cu, 1 - cu, cv, 1 - cv);
      const roughEdge = noise.fbm(cu * scale * 2.1 * aspect + ox, cv * scale * 2.1 + oy, 4);
      const borderWidth = 0.14 + (1 - Math.min(1, scale / 6)) * 0.16;
      const edgeFactor = 1 - smoothstep(0.015, borderWidth, distEdge + (roughEdge - 0.5) * 0.11);
      const centerWash = noise.fbm(cu * scale * 0.85 * aspect + ox + 4.1, cv * scale * 0.85 + oy + 2.3, 3) * 0.34;
      return clamp01(Math.max(edgeFactor * 0.95, centerWash));
    }

    const dw = noise.domainWarp(cu * scale * aspect + ox, cv * scale + oy, 1.15, 3);
    return clamp01(dw.value);
  };

  return {
    sample(u: number, v: number): number {
      let raw = sampleRaw(u, v);
      if (params.invertField) raw = 1 - raw;
      return clamp01(0.55 + (raw - 0.55) * strength);
    },
  };
}

/**
 * Stratified jittered-grid blue-noise-like point generator.
 * Produces crisp, even analog toner & aquatint stipple grain without white-noise clumping.
 */
export function generateStratifiedPoints(
  width: number,
  height: number,
  targetCount: number,
  seed: string,
  acceptFn: (u: number, v: number, rng: PRNG) => boolean
): { x: number; y: number; u: number; v: number }[] {
  if (targetCount <= 0) return [];
  const rng = new PRNG(seed);
  const aspect = width / height;
  const cols = Math.max(4, Math.round(Math.sqrt(targetCount * aspect)));
  const rows = Math.max(4, Math.round(targetCount / cols));
  const cellW = width / cols;
  const cellH = height / rows;

  const pts: { x: number; y: number; u: number; v: number }[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c + 0.08 + rng.next() * 0.84) * cellW;
      const y = (r + 0.08 + rng.next() * 0.84) * cellH;
      const u = x / width;
      const v = y / height;
      if (acceptFn(u, v, rng)) {
        pts.push({ x, y, u, v });
      }
    }
  }
  return pts;
}

/**
 * Power-law size sampler: produces authentic analog dust/toner distribution
 * (abundant pinpoint micro-specks, fewer medium crumbs, rare large flecks).
 */
export function samplePowerLawRadius(
  minR: number,
  maxR: number,
  rng: PRNG,
  exponent = 2.4
): number {
  const t = Math.pow(rng.next(), exponent);
  return minR + (maxR - minR) * t;
}

/**
 * Builds a single organic analog dust/toner pebble (zero sharp geometric Dorito triangles!).
 * - Pinpoint flecks (< 0.95px): compact smooth SVG micro-ellipse/dot (2 arcs)
 * - Medium & large crumbs: 5-7 control point smooth quadratic Bezier pebble with organic pinch/notch
 */
export function buildOrganicSpeckD(
  pt: Point2D,
  radius: number,
  elongX: number,
  angle0: number,
  rng: PRNG
): { d: string; verts: number } {
  const r = Math.max(0.35, radius);

  // Tiny pinpoint toner dust -> ultra-compact 2-arc rounded dot/oval
  if (r < 0.92 && elongX < 1.45) {
    const rx = r * elongX;
    const ry = r;
    const rxS = fmt(rx);
    const ryS = fmt(ry);
    const deg = Math.round((angle0 * 180) / Math.PI);
    const d = `M${fmt(pt.x - rx)} ${fmt(pt.y)}a${rxS} ${ryS} ${deg} 1 0 ${fmt(rx * 2)} 0a${rxS} ${ryS} ${deg} 1 0 ${fmt(-rx * 2)} 0Z`;
    return { d, verts: 4 };
  }

  // Medium/larger toner crumb -> smooth 5-7 control point organic pebble with occasional concave pinch
  const sides = r > 1.8 ? 7 : 5;
  const ca = Math.cos(angle0);
  const sa = Math.sin(angle0);
  const pinchIdx = r > 1.25 && rng.next() < 0.65 ? Math.floor(rng.next() * sides) : -1;
  const pts: Point2D[] = new Array(sides);

  for (let s = 0; s < sides; s++) {
    const a = (s / sides) * Math.PI * 2 + rng.range(-0.26, 0.26);
    let radMod = rng.range(0.66, 1.24);
    if (s === pinchIdx) {
      // Subtle concave indentation makes crumbs look like real fused toner clumps, not polygons
      radMod = rng.range(0.34, 0.56);
    }
    const lx = Math.cos(a) * r * radMod * elongX;
    const ly = Math.sin(a) * r * radMod;
    pts[s] = {
      x: pt.x + lx * ca - ly * sa,
      y: pt.y + lx * sa + ly * ca,
    };
  }

  return { d: pointsToBezierPathD(pts, true), verts: sides };
}

/**
 * Builds an organic speck plus optional tiny satellite micro-dots clustered around larger crumbs
 * (authentic photocopier toner splatter & scanner dust physics).
 */
export function buildOrganicDustCluster(
  pt: Point2D,
  minR: number,
  maxR: number,
  elongX: number,
  angle0: number,
  rng: PRNG,
  clusterChance = 0.22
): { paths: string[]; verts: number } {
  const r = samplePowerLawRadius(minR, maxR, rng, 2.35);
  const main = buildOrganicSpeckD(pt, r, elongX, angle0, rng);
  const paths = [main.d];
  let verts = main.verts;

  // Larger specks occasionally carry 1-3 tiny satellite dust specks nearby
  if (r > minR + (maxR - minR) * 0.32 && rng.next() < clusterChance) {
    const satCount = rng.next() < 0.65 ? 1 : rng.next() < 0.75 ? 2 : 3;
    for (let k = 0; k < satCount; k++) {
      const dist = r * rng.range(1.15, 2.8) + rng.range(0.4, 1.6);
      const ang = rng.range(0, Math.PI * 2);
      const satPt = {
        x: pt.x + Math.cos(ang) * dist * Math.min(1.6, elongX),
        y: pt.y + Math.sin(ang) * dist,
      };
      const satR = Math.max(0.38, r * rng.range(0.26, 0.54));
      const sat = buildOrganicSpeckD(satPt, satR, rng.range(1.0, 1.35), rng.range(0, Math.PI * 2), rng);
      paths.push(sat.d);
      verts += sat.verts;
    }
  }

  return { paths, verts };
}
