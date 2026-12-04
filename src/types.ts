import {
  BENCH_FORMATS,
  type BenchFormatId,
  type BenchFormatSpec,
} from 'brutalbench/formats';
import {
  BENCH_PALETTES,
  type BenchPaletteId,
  type BenchPaletteSpec,
} from 'brutalbench/palettes';

export type GeneratorId =
  | 'photocopy'
  | 'brutalist-grit'
  | 'halftone-transfer'
  | 'folded-paper'
  | 'bitmap-dither';

export type AspectRatioId = BenchFormatId;
export type AspectRatioSpec = BenchFormatSpec;
export const ASPECT_RATIOS: AspectRatioSpec[] = BENCH_FORMATS;

export type PaletteId = BenchPaletteId;
export type PaletteSpec = BenchPaletteSpec;
export const PALETTES: PaletteSpec[] = BENCH_PALETTES;

export type PreviewContextId = 'solo' | 'over-type' | 'over-photo';

export type DensityFieldId =
  | 'cloudy-wash'
  | 'copier-border'
  | 'linear-fade'
  | 'diagonal-sweep'
  | 'radial-burn'
  | 'uniform'
  | 'custom-image';

export interface CustomDensityMap {
  width: number;
  height: number;
  data: Float32Array; // 0..1 ink density (darker image pixel -> higher density)
  name: string;
}

export interface DensityFieldParams {
  mode: DensityFieldId;
  angle: number; // 0..360 deg (for linear-fade & diagonal-sweep)
  strength: number; // 0..100 how strongly the field modulates the engine
  scale: number; // 0.6..6.0 (for cloudy-wash & border irregularity)
  invertField: boolean;
}

export type ParamControlDef =
  | {
      type: 'range';
      key: string;
      label: string;
      min: number;
      max: number;
      step: number;
      defaultValue: number;
      unit?: string;
    }
  | {
      type: 'select';
      key: string;
      label: string;
      options: { value: string; label: string }[];
      defaultValue: string;
    }
  | {
      type: 'toggle';
      key: string;
      label: string;
      defaultValue: boolean;
    };

export type ParamValues = Record<string, number | string | boolean>;

export type BlendModeId = 'overprint' | 'knockout' | 'underprint';

export interface CompositorParams {
  enabled: boolean;
  generatorId: GeneratorId;
  subStyle: string; // 'auto' or specific profile/pattern of secondary engine
  blendMode: BlendModeId;
  opacity: number; // 10..100
  scaleMult: number; // 0.5..2.0
  intensity: number; // 15..90
  seedOffset: number; // 1..99
  toneShift: boolean; // shift secondary layer into mid-grey for overprint/underprint
  useSpotInk: boolean; // print Layer 02 with palette's 2nd-drum Risograph spot ink + multiply trap
  offsetX: number; // -16..16 px physical press misregistration X
  offsetY: number; // -16..16 px physical press misregistration Y
}

export type SvgExportCompatId = 'standard' | 'flat-compat';

export interface GlobalDistortionParams {
  warpAmount: number; // 0..100
  warpScale: number; // 0.5..6
  sliceGlitch: number; // 0..100 wrapped horizontal photocopy tear
  sliceBands: number; // 3..28
  pinch: number; // -100..100
  grainOverlay: number; // 0..100 positive vector toner dust
  knockoutDistress: number; // 0..100 negative alpha knockout pits & scratches
  simplifyTolerance: number; // 0.3..3.5 RDP path simplification tolerance in px
  minSpeckArea: number; // 0..32 drop contour specks below this area in px^2
  curveSmooth: number; // 0 (raw jagged) | 1 (C1 quadratic Bezier)
  svgPrecision: 0 | 1; // 0 = integer compact coords (~20-30% smaller), 1 = 0.1px precision
  exportCompat: SvgExportCompatId; // 'standard' (<mask> + <use>) | 'flat-compat' (no <mask>/<use> for plotters & Illustrator)
  cropMarks: boolean;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface SvgGradientStop {
  offset: string;
  color: 'dark' | 'light' | 'mid';
  opacity: number;
}

export interface SvgGradientDef {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stops: SvgGradientStop[];
}

export interface VectorLayer {
  id: string;
  toneIndex: number; // 0..3 index into active palette tones, or -1 for knockout mask layer
  /** Optional continuous monochrome blend [0 = primary ink, 1 = palest wash near paper] */
  toneMix?: number;
  /** Optional SVG linearGradient fill ID defined in doc.gradients */
  gradientId?: string;
  /** Render using palette's 2nd-drum Risograph spot ink */
  useSpotInk?: boolean;
  /** Optional explicit light highlight color (e.g. paper fold highlight ridges) */
  usePaperHighlight?: boolean;
  /** Optional CSS mix-blend-mode on the SVG group (e.g. multiply for Riso overprint trapping) */
  mixBlendMode?: 'multiply' | 'screen' | 'overlay';
  /** Optional physical press misregistration transform offset in px */
  offsetX?: number;
  offsetY?: number;
  fill?: boolean;
  stroke?: boolean;
  strokeWidth?: number;
  strokeLinecap?: 'butt' | 'round' | 'square';
  strokeLinejoin?: 'miter' | 'round' | 'bevel';
  fillRule?: 'evenodd' | 'nonzero';
  opacity?: number;
  paths: string[]; // SVG path 'd' strings
  vertexCount: number;
  isKnockout?: boolean; // when true, rendered into SVG <mask> as true alpha cutouts
  /** Physical substrate layers (paper folds, crumples, scanner lid) that stay intact across copier slice tears */
  skipSliceGlitch?: boolean;
}

export interface GeneratedVectorDoc {
  width: number;
  height: number;
  layers: VectorLayer[];
  gradients?: SvgGradientDef[];
  stats: {
    pathCount: number;
    vertexCount: number;
    computeMs: number;
  };
}

export interface GeneratorContext {
  width: number;
  height: number;
  seed: string;
  params: ParamValues;
  density: DensityFieldParams;
  customDensityMap: CustomDensityMap | null;
  distortion: GlobalDistortionParams;
  /** Suppresses adding global dust/knockout passes (used when called as a sub-layer in compositor) */
  skipPostOverlays?: boolean;
}

export interface GeneratorDefinition {
  id: GeneratorId;
  name: string;
  shortName: string;
  code: string;
  description: string;
  /** Key of the primary style/pattern select control, used by Layer 02 compositor */
  subStyleKey: string;
  controls: ParamControlDef[];
  generate: (ctx: GeneratorContext) => GeneratedVectorDoc;
}

export interface PresetDefinition {
  id: string;
  name: string;
  generator: GeneratorId;
  seed: string;
  palette: PaletteId;
  invert?: boolean;
  density?: Partial<DensityFieldParams>;
  params: ParamValues;
  distortion: Partial<GlobalDistortionParams>;
  compositor?: Partial<CompositorParams>;
}
