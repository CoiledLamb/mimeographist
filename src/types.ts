export type GeneratorId =
  | 'photocopy'
  | 'brutalist-grit'
  | 'halftone-transfer'
  | 'folded-paper'
  | 'bitmap-dither';

export type AspectRatioId = '1:1' | '4:5' | 'A4' | 'LETTER' | '16:9' | 'custom';

export interface AspectRatioSpec {
  id: Exclude<AspectRatioId, 'custom'>;
  label: string;
  width: number;
  height: number;
  printNote?: string;
  physicalWidth?: string;
  physicalHeight?: string;
}

export const ASPECT_RATIOS: AspectRatioSpec[] = [
  { id: '1:1', label: '1:1 SQ', width: 1000, height: 1000 },
  { id: '4:5', label: '4:5 POSTER', width: 880, height: 1100 },
  { id: 'A4', label: 'A4', width: 840, height: 1188, printNote: '210×297mm', physicalWidth: '210mm', physicalHeight: '297mm' },
  { id: 'LETTER', label: 'US LTR', width: 850, height: 1100, printNote: '8.5×11in', physicalWidth: '8.5in', physicalHeight: '11in' },
  { id: '16:9', label: '16:9', width: 1280, height: 720 },
];

export type PaletteId =
  | 'paper-ink'
  | 'noir-chalk'
  | 'stark-bw'
  | 'concrete'
  | 'newsprint'
  | 'transparent'
  | 'alpha-white'
  | 'muted-ocean'
  | 'riso-vermilion'
  | 'federal-blue'
  | 'acid-lime'
  | 'phosphor-cyan';

export interface PaletteSpec {
  id: PaletteId;
  name: string;
  bg: string | null; // null = transparent
  tones: [string, string, string, string]; // darkest/primary ink -> lightest accent tone
  /** Optional 2nd-drum Risograph spot color for Layer 02 overprint */
  spotInk?: string;
  isLightInk?: boolean;
  previewBg: string;
  previewFg: string;
}

export const PALETTES: PaletteSpec[] = [
  {
    id: 'paper-ink',
    name: 'PAPER / INK',
    bg: '#EBE7DF',
    tones: ['#0D0D0C', '#3A3936', '#76736C', '#B6B1A7'],
    spotInk: '#4A4843',
    previewBg: '#EBE7DF',
    previewFg: '#0D0D0C',
  },
  {
    id: 'noir-chalk',
    name: 'NOIR / CHALK',
    bg: '#0A0A0A',
    tones: ['#ECEAE4', '#B2AFA8', '#6B6964', '#33322F'],
    spotInk: '#C4C1B8',
    isLightInk: true,
    previewBg: '#0A0A0A',
    previewFg: '#ECEAE4',
  },
  {
    id: 'stark-bw',
    name: 'STARK B&W',
    bg: '#FFFFFF',
    tones: ['#000000', '#383838', '#7A7A7A', '#BEBEBE'],
    spotInk: '#444444',
    previewBg: '#FFFFFF',
    previewFg: '#000000',
  },
  {
    id: 'concrete',
    name: 'CONCRETE',
    bg: '#C8C6BF',
    tones: ['#111110', '#3E3D3A', '#6D6B66', '#9B9991'],
    spotInk: '#4E4C47',
    previewBg: '#C8C6BF',
    previewFg: '#111110',
  },
  {
    id: 'newsprint',
    name: 'NEWSPRINT',
    bg: '#DDD7C8',
    tones: ['#181715', '#47443E', '#817C71', '#B5AF9F'],
    spotInk: '#59544B',
    previewBg: '#DDD7C8',
    previewFg: '#181715',
  },
  {
    id: 'transparent',
    name: 'ALPHA BLK / INK',
    bg: null,
    tones: ['#0A0A0A', '#3D3D3D', '#787878', '#B4B4B4'],
    spotInk: '#3D3D3D',
    previewBg: 'transparent',
    previewFg: '#0A0A0A',
  },
  {
    id: 'alpha-white',
    name: 'ALPHA WHT / SCREEN',
    bg: null,
    tones: ['#F4F2EC', '#CFCBC2', '#9A968D', '#66635C'],
    spotInk: '#FFFFFF',
    isLightInk: true,
    previewBg: 'transparent',
    previewFg: '#F4F2EC',
  },
  {
    id: 'muted-ocean',
    name: 'OCEAN / WASH',
    bg: '#E8E6DF',
    tones: ['#22454B', '#4B7479', '#7FA0A2', '#B7C8C6'],
    spotInk: '#8C6A52',
    previewBg: '#E8E6DF',
    previewFg: '#22454B',
  },
  {
    id: 'riso-vermilion',
    name: 'RISO RED / DUO',
    bg: '#EFEBE1',
    tones: ['#141413', '#42403C', '#7C7870', '#B8B3A8'],
    spotInk: '#D93B26',
    previewBg: '#EFEBE1',
    previewFg: '#D93B26',
  },
  {
    id: 'federal-blue',
    name: 'FED BLUE / DUO',
    bg: '#EFEBE1',
    tones: ['#15429A', '#3C64B4', '#7494CC', '#B2C3E0'],
    spotInk: '#E02A3B',
    previewBg: '#EFEBE1',
    previewFg: '#15429A',
  },
  {
    id: 'acid-lime',
    name: 'ACID LIME / INK',
    bg: '#DDF928',
    tones: ['#171E0B', '#3E4D16', '#728A21', '#B2CA25'],
    spotInk: '#0A6E36',
    previewBg: '#DDF928',
    previewFg: '#171E0B',
  },
  {
    id: 'phosphor-cyan',
    name: 'CYANO / INK',
    bg: '#0B1628',
    tones: ['#5BE0FF', '#2BB4D8', '#1576A3', '#103D64'],
    spotInk: '#4AF27D',
    isLightInk: true,
    previewBg: '#0B1628',
    previewFg: '#5BE0FF',
  },
];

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
