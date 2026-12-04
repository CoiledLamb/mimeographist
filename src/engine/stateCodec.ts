import {
  ASPECT_RATIOS,
  AspectRatioId,
  CompositorParams,
  DensityFieldParams,
  GeneratorId,
  GlobalDistortionParams,
  PaletteId,
  ParamValues,
} from '../types';
import { type BenchPalette, getBenchPalette, paletteFromJson } from 'brutalbench/palettes';
import { DEFAULT_COMPOSITOR } from './compositor';
import { DEFAULT_DENSITY_FIELD } from './densityField';
import { DEFAULT_DISTORTION, GENERATOR_MAP } from '../generators';

export interface ShareableStatePayload {
  v: 3;
  g: GeneratorId;
  s: string;
  a: AspectRatioId;
  cw?: number;
  ch?: number;
  p: PaletteId;
  /** Inline copy of a custom palette, so links and recipes carry it to other browsers. */
  pl?: Omit<BenchPalette, 'id'>;
  i: boolean;
  density: DensityFieldParams;
  params: ParamValues;
  dist: GlobalDistortionParams;
  comp: CompositorParams;
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64: string): string {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function encodeStateToHash(payload: ShareableStatePayload): string {
  return `#s=${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeStateFromHash(hash: string): ShareableStatePayload | null {
  if (!hash || !hash.startsWith('#s=')) return null;
  try {
    const raw = fromBase64Url(hash.slice(3));
    return validatePayload(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Validates and normalizes an untrusted JSON/URL payload into a complete ShareableStatePayload
 * with guaranteed defaults for density, distortion, and compositor (safe for headless core callers).
 */
export function validatePayload(obj: unknown): ShareableStatePayload | null {
  if (!obj || typeof obj !== 'object') return null;
  const data = obj as Partial<ShareableStatePayload>;
  if (!data.g || !(data.g in GENERATOR_MAP)) return null;
  if (typeof data.s !== 'string' || !data.s.trim()) return null;
  if (!data.params || typeof data.params !== 'object') return null;

  const cleanSeed = data.s.trim().toUpperCase().slice(0, 48);
  const validAspect: AspectRatioId =
    data.a === 'custom' || ASPECT_RATIOS.some((a) => a.id === data.a) ? (data.a as AspectRatioId) : '4:5';
  const inlinePalette =
    data.pl && typeof data.pl === 'object' ? paletteFromJson(JSON.stringify(data.pl)) : null;
  const validPalette: PaletteId =
    typeof data.p === 'string' &&
    (inlinePalette || data.p.startsWith('pal-') || getBenchPalette(data.p).id === data.p)
      ? (data.p as PaletteId)
      : 'paper-ink';

  const density: DensityFieldParams = {
    ...DEFAULT_DENSITY_FIELD,
    ...(data.density && typeof data.density === 'object' ? data.density : {}),
  };
  if (density.mode === 'custom-image') {
    density.mode = 'cloudy-wash';
  }

  const dist: GlobalDistortionParams = {
    ...DEFAULT_DISTORTION,
    ...(data.dist && typeof data.dist === 'object' ? data.dist : {}),
  };

  const comp: CompositorParams = {
    ...DEFAULT_COMPOSITOR,
    ...(data.comp && typeof data.comp === 'object' ? data.comp : {}),
  };
  if (!(comp.generatorId in GENERATOR_MAP)) {
    comp.generatorId = DEFAULT_COMPOSITOR.generatorId;
    comp.subStyle = 'auto';
  }

  return {
    v: 3,
    g: data.g,
    s: cleanSeed,
    a: validAspect,
    ...(validAspect === 'custom'
      ? {
          cw:
            typeof data.cw === 'number'
              ? Math.max(320, Math.min(2400, Math.round(data.cw)))
              : 1080,
          ch:
            typeof data.ch === 'number'
              ? Math.max(320, Math.min(2400, Math.round(data.ch)))
              : 1350,
        }
      : {}),
    p: validPalette,
    ...(inlinePalette ? { pl: inlinePalette } : {}),
    i: Boolean(data.i),
    density,
    params: { ...data.params },
    dist,
    comp,
  };
}
