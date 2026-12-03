import { PRNG } from './prng';

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

const GRAD2: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.7071, 0.7071],
  [-0.7071, 0.7071],
  [0.7071, -0.7071],
  [-0.7071, -0.7071],
];

/**
 * Fast, dependency-free 2D procedural noise suite:
 * - Simplex 2D
 * - fBm (Fractal Brownian Motion)
 * - Ridged Multifractal
 * - Curl 2D velocity field
 * - Worley / Cellular F1 & F2-F1 crackle
 * - Multi-stage Domain Warping (liquid ink & marble swirls)
 */
export class Noise2D {
  private perm: Uint8Array;
  private permMod12: Uint8Array;

  constructor(seed: string | number) {
    const rng = new PRNG(seed);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    this.perm = new Uint8Array(512);
    this.permMod12 = new Uint8Array(512);
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
      this.permMod12[i] = this.perm[i] % 12;
    }
  }

  /** 2D Simplex noise in [-1, 1] */
  simplex(xin: number, yin: number): number {
    const perm = this.perm;
    const permMod12 = this.permMod12;

    const s = (xin + yin) * F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * G2;
    const X0 = i - t;
    const Y0 = j - t;
    const x0 = xin - X0;
    const y0 = yin - Y0;

    let i1 = 0;
    let j1 = 0;
    if (x0 > y0) {
      i1 = 1;
      j1 = 0;
    } else {
      i1 = 0;
      j1 = 1;
    }

    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1.0 + 2.0 * G2;
    const y2 = y0 - 1.0 + 2.0 * G2;

    const ii = i & 255;
    const jj = j & 255;

    let n0 = 0;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 >= 0) {
      const gi0 = permMod12[ii + perm[jj]];
      t0 *= t0;
      n0 = t0 * t0 * (GRAD2[gi0][0] * x0 + GRAD2[gi0][1] * y0);
    }

    let n1 = 0;
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 >= 0) {
      const gi1 = permMod12[ii + i1 + perm[jj + j1]];
      t1 *= t1;
      n1 = t1 * t1 * (GRAD2[gi1][0] * x1 + GRAD2[gi1][1] * y1);
    }

    let n2 = 0;
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 >= 0) {
      const gi2 = permMod12[ii + 1 + perm[jj + 1]];
      t2 *= t2;
      n2 = t2 * t2 * (GRAD2[gi2][0] * x2 + GRAD2[gi2][1] * y2);
    }

    return 70.0 * (n0 + n1 + n2);
  }

  /** Fractal Brownian Motion normalized roughly to [0, 1] */
  fbm(x: number, y: number, octaves = 4, lacunarity = 2.05, gain = 0.52): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.simplex(x * freq, y * freq);
      norm += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return 0.5 + 0.5 * (sum / norm);
  }

  /** Ridged multifractal noise in [0, 1] — sharp tectonic & folded ink ridges */
  ridged(x: number, y: number, octaves = 4, lacunarity = 2.1, gain = 0.52): number {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    let weight = 1;
    for (let o = 0; o < octaves; o++) {
      let n = 1.0 - Math.abs(this.simplex(x * freq, y * freq));
      n = n * n * weight;
      weight = Math.min(1, Math.max(0.15, n * 1.6));
      sum += n * amp;
      norm += amp;
      freq *= lacunarity;
      amp *= gain;
    }
    return sum / norm;
  }

  /** Worley / cellular noise returning { f1, f2, edge: f2 - f1 } */
  worley(x: number, y: number): { f1: number; f2: number; edge: number } {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let f1 = 999;
    let f2 = 999;

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = xi + dx;
        const cy = yi + dy;
        const h1 = this.perm[(cx & 255) + this.perm[cy & 255]];
        const h2 = this.perm[((cx + 37) & 255) + this.perm[(cy + 91) & 255]];
        const px = cx + h1 / 255;
        const py = cy + h2 / 255;
        const ddx = px - x;
        const ddy = py - y;
        const dist = Math.sqrt(ddx * ddx + ddy * ddy);
        if (dist < f1) {
          f2 = f1;
          f1 = dist;
        } else if (dist < f2) {
          f2 = dist;
        }
      }
    }
    return {
      f1: Math.min(1, f1),
      f2: Math.min(1, f2),
      edge: Math.min(1, f2 - f1),
    };
  }

  /** Divergence-free 2D Curl velocity vector (great for fluid ink flow fields) */
  curl(x: number, y: number, octaves = 3, eps = 0.002): { vx: number; vy: number } {
    const n1 = this.fbm(x, y + eps, octaves);
    const n2 = this.fbm(x, y - eps, octaves);
    const a = (n1 - n2) / (2 * eps);

    const n3 = this.fbm(x + eps, y, octaves);
    const n4 = this.fbm(x - eps, y, octaves);
    const b = (n3 - n4) / (2 * eps);

    return { vx: a, vy: -b };
  }

  /**
   * Two-stage Inigo Quilez domain warp for liquid ink swirls and marbling.
   * Returns both the warped scalar value in [0, 1] and the secondary warp magnitude.
   */
  domainWarp(
    x: number,
    y: number,
    warpStrength: number,
    octaves = 4
  ): { value: number; qMag: number; rMag: number } {
    const qx = this.fbm(x, y, octaves) - 0.5;
    const qy = this.fbm(x + 5.2, y + 1.3, octaves) - 0.5;

    const rx = this.fbm(x + warpStrength * qx + 1.7, y + warpStrength * qy + 9.2, octaves) - 0.5;
    const ry = this.fbm(x + warpStrength * qx + 8.3, y + warpStrength * qy + 2.8, octaves) - 0.5;

    const value = this.fbm(x + warpStrength * rx, y + warpStrength * ry, octaves);
    return {
      value,
      qMag: Math.hypot(qx, qy),
      rMag: Math.hypot(rx, ry),
    };
  }
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
