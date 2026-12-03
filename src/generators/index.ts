import {
  GeneratorDefinition,
  GeneratorId,
  GlobalDistortionParams,
  ParamValues,
  PresetDefinition,
} from '../types';
import { brutalistGritGenerator } from './brutalistGrit';
import { foldedPaperGenerator } from './foldedPaper';
import { halftoneTransferGenerator } from './halftoneTransfer';
import { photocopyGenerator } from './photocopy';

export const GENERATORS: GeneratorDefinition[] = [
  photocopyGenerator,
  brutalistGritGenerator,
  halftoneTransferGenerator,
  foldedPaperGenerator,
];

export const GENERATOR_MAP: Record<GeneratorId, GeneratorDefinition> = {
  photocopy: photocopyGenerator,
  'brutalist-grit': brutalistGritGenerator,
  'halftone-transfer': halftoneTransferGenerator,
  'folded-paper': foldedPaperGenerator,
};

export function getDefaultParams(gen: GeneratorDefinition): ParamValues {
  const out: ParamValues = {};
  for (const c of gen.controls) {
    out[c.key] = c.defaultValue;
  }
  return out;
}

export function getSubStyleOptions(genId: GeneratorId): { value: string; label: string }[] {
  const gen = GENERATOR_MAP[genId];
  const ctrl = gen.controls.find((c) => c.key === gen.subStyleKey && c.type === 'select');
  if (!ctrl || ctrl.type !== 'select') return [];
  return ctrl.options;
}

export const DEFAULT_DISTORTION: GlobalDistortionParams = {
  warpAmount: 0,
  warpScale: 2.0,
  sliceGlitch: 0,
  sliceBands: 10,
  pinch: 0,
  grainOverlay: 8,
  knockoutDistress: 14,
  simplifyTolerance: 0.75,
  minSpeckArea: 4,
  curveSmooth: 0,
  svgPrecision: 1,
  exportCompat: 'standard',
  cropMarks: false,
};

export const PRESETS: PresetDefinition[] = [
  {
    id: 'copier-margin-82',
    name: 'COPIER 82',
    generator: 'photocopy',
    seed: 'MG-82C1F0',
    palette: 'newsprint',
    density: { mode: 'copier-border', strength: 88, scale: 2.2, angle: 135, invertField: false },
    params: {
      profile: 'toner-decay',
      coverage: 42,
      contrast: 82,
      borderBurn: 74,
      streakStrength: 34,
      foldCount: 1,
      glassDust: 62,
      drumScratches: 16,
      tones: 2,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 12, knockoutDistress: 22 },
  },
  {
    id: 'printer-mist',
    name: 'PRINTER MIST',
    generator: 'photocopy',
    seed: 'MG-14A9B2',
    palette: 'stark-bw',
    density: { mode: 'cloudy-wash', strength: 52, scale: 2.6, angle: 135, invertField: false },
    params: {
      profile: 'printer-mist',
      coverage: 20,
      contrast: 58,
      borderBurn: 0,
      streakStrength: 0,
      foldCount: 0,
      glassDust: 74,
      drumScratches: 10,
      tones: 2,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 0, knockoutDistress: 0 },
  },
  {
    id: 'white-dust-screen',
    name: 'WHITE DUST',
    generator: 'photocopy',
    seed: 'MG-19A77D',
    palette: 'alpha-white',
    density: { mode: 'radial-burn', strength: 58, scale: 2.2, angle: 135, invertField: false },
    params: {
      profile: 'printer-mist',
      coverage: 16,
      contrast: 64,
      borderBurn: 0,
      streakStrength: 0,
      foldCount: 0,
      glassDust: 74,
      drumScratches: 20,
      tones: 2,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 14, knockoutDistress: 0 },
  },
  {
    id: 'brutalist-heavy',
    name: 'HEAVY GRAIN',
    generator: 'brutalist-grit',
    seed: 'MG-D41E9B',
    palette: 'paper-ink',
    density: { mode: 'cloudy-wash', strength: 78, scale: 2.3, angle: 135, invertField: false },
    params: {
      profile: 'heavy-grain',
      macroScale: 4.4,
      coverage: 48,
      microGrain: 84,
      grainSize: 1.4,
      roughness: 82,
      anisotropy: 1.8,
      dryBite: 52,
      tones: 2,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 16, knockoutDistress: 22 },
  },
  {
    id: 'dry-brush-sweep',
    name: 'DRY BRUSH',
    generator: 'brutalist-grit',
    seed: 'MG-702FA8',
    palette: 'stark-bw',
    density: { mode: 'diagonal-sweep', strength: 88, scale: 1.8, angle: 112, invertField: false },
    params: {
      profile: 'dry-brush',
      macroScale: 4.6,
      coverage: 52,
      microGrain: 42,
      grainSize: 1.3,
      roughness: 78,
      anisotropy: 3.4,
      dryBite: 34,
      tones: 2,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 8, knockoutDistress: 14 },
  },
  {
    id: 'ocean-archival-wash',
    name: 'OCEAN WASH',
    generator: 'brutalist-grit',
    seed: 'MG-4E7B9C',
    palette: 'muted-ocean',
    density: { mode: 'cloudy-wash', strength: 82, scale: 1.7, angle: 135, invertField: false },
    params: {
      profile: 'archival-wash',
      macroScale: 3.2,
      coverage: 58,
      microGrain: 58,
      grainSize: 1.2,
      roughness: 62,
      anisotropy: 1.2,
      dryBite: 0,
      tones: 3,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 0, knockoutDistress: 0 },
  },
  {
    id: 'dry-transfer-45',
    name: 'DRY TRANSFER',
    generator: 'halftone-transfer',
    seed: 'MG-9F22C1',
    palette: 'paper-ink',
    density: { mode: 'linear-fade', strength: 88, scale: 2.0, angle: 130, invertField: false },
    params: {
      pattern: 'dry-dots',
      density: 42,
      angle: 45,
      inkGain: 46,
      dotWear: 60,
      flaking: 40,
      gridWarp: 14,
      contrast: 66,
      tones: 1,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 10, knockoutDistress: 18 },
  },
  {
    id: 'riso-duotone',
    name: 'RISO DUOTONE',
    generator: 'halftone-transfer',
    seed: 'MG-3C88E2',
    palette: 'riso-vermilion',
    density: { mode: 'diagonal-sweep', strength: 84, scale: 2.0, angle: 132, invertField: false },
    params: {
      pattern: 'newsprint',
      density: 42,
      angle: 15,
      inkGain: 44,
      dotWear: 48,
      flaking: 24,
      gridWarp: 12,
      contrast: 66,
      tones: 1,
    },
    compositor: {
      enabled: true,
      generatorId: 'halftone-transfer',
      subStyle: 'dry-dots',
      blendMode: 'overprint',
      opacity: 88,
      scaleMult: 0.96,
      intensity: 62,
      seedOffset: 11,
      toneShift: false,
      useSpotInk: true,
      offsetX: 6,
      offsetY: -5,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 8, knockoutDistress: 12, cropMarks: true },
  },
  {
    id: 'poster-fold-4',
    name: 'POSTER FOLD',
    generator: 'folded-paper',
    seed: 'MG-6F10C8',
    palette: 'newsprint',
    density: { mode: 'uniform', strength: 45, scale: 2.0, angle: 135, invertField: false },
    params: {
      layout: 'four-panel',
      lightAngle: 135,
      foldDepth: 72,
      creaseWear: 66,
      imperfection: 32,
      edgeWear: 42,
      fibers: 44,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 0, knockoutDistress: 0 },
  },
  {
    id: 'crumpled-sheet',
    name: 'CRUMPLED',
    generator: 'folded-paper',
    seed: 'MG-A59D12',
    palette: 'paper-ink',
    density: { mode: 'cloudy-wash', strength: 64, scale: 2.1, angle: 135, invertField: false },
    params: {
      layout: 'crumpled',
      lightAngle: 120,
      foldDepth: 78,
      creaseWear: 58,
      imperfection: 68,
      edgeWear: 48,
      fibers: 46,
    },
    distortion: { sliceGlitch: 0, grainOverlay: 0, knockoutDistress: 0 },
  },
];
