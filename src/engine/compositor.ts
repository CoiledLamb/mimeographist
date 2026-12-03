import {
  CompositorParams,
  CustomDensityMap,
  DensityFieldParams,
  GeneratedVectorDoc,
  GeneratorId,
  GlobalDistortionParams,
  ParamValues,
  SvgGradientDef,
  VectorLayer,
} from '../types';
import { GENERATOR_MAP, getDefaultParams } from '../generators';

export const DEFAULT_COMPOSITOR: CompositorParams = {
  enabled: false,
  generatorId: 'photocopy',
  subStyle: 'auto',
  blendMode: 'knockout',
  opacity: 90,
  scaleMult: 1.0,
  intensity: 44,
  seedOffset: 7,
  toneShift: true,
  useSpotInk: false,
  offsetX: 0,
  offsetY: 0,
};

/**
 * Generates tailored parameters for the secondary compositor engine so any
 * analog print engine pairs cleanly as an Overprint, Knockout mask, or Underprint.
 */
function buildSecondaryParams(
  genId: GeneratorId,
  comp: CompositorParams,
  primaryId: GeneratorId,
  primaryParams: ParamValues
): ParamValues {
  const base = getDefaultParams(GENERATOR_MAP[genId]);
  const s = comp.scaleMult;
  const k = comp.intensity; // 15..90
  const chosenSub = comp.subStyle && comp.subStyle !== 'auto' ? comp.subStyle : null;

  if (genId === 'photocopy') {
    return {
      ...base,
      profile: chosenSub ?? (comp.blendMode === 'knockout' ? 'roller-streaks' : 'toner-decay'),
      coverage: Math.round(k * 0.85),
      contrast: 84,
      borderBurn: comp.blendMode === 'knockout' ? 18 : 42,
      streakStrength: Math.round(Math.min(95, 45 * s)),
      foldCount: chosenSub === 'folded-sheet' ? 2 : 0,
      glassDust: Math.round(k * 0.85),
      drumScratches: comp.blendMode === 'knockout' ? 0 : 12,
      tones: comp.blendMode === 'knockout' ? 1 : 2,
    };
  }
  if (genId === 'brutalist-grit') {
    return {
      ...base,
      profile: chosenSub ?? (comp.blendMode === 'knockout' ? 'heavy-grain' : 'stipple-wash'),
      macroScale: Math.max(1.2, 4.0 * s),
      coverage: Math.round(k * 0.85),
      microGrain: Math.round(Math.min(100, k * 1.1)),
      grainSize: Math.max(0.8, Math.min(2.8, 1.4 / Math.sqrt(s))),
      roughness: 82,
      anisotropy: chosenSub === 'dry-brush' ? 3.2 : 2.0,
      dryBite: 0,
      tones: comp.blendMode === 'knockout' ? 1 : 2,
    };
  }
  if (genId === 'folded-paper') {
    return {
      ...base,
      layout: chosenSub ?? 'four-panel',
      foldDepth: Math.round(Math.min(100, 35 + k * 0.72)),
      creaseWear: Math.round(Math.min(100, 28 + k * 0.65)),
      imperfection: 26,
      fibers: comp.blendMode === 'knockout' ? 0 : Math.round(k * 0.55),
    };
  }
  if (genId === 'bitmap-dither') {
    return {
      ...base,
      ditherMode: chosenSub ?? (comp.blendMode === 'knockout' ? 'bayer-4' : 'atkinson'),
      surface: 'silk-folds',
      pixelSize: Math.max(3.5, Math.min(10, Number((5.0 / Math.sqrt(s)).toFixed(1)))),
      flowScale: Math.max(0.8, Math.min(4.2, Number((1.8 * s).toFixed(1)))),
      warpDepth: 64,
      inkWeight: Math.round(Math.min(72, Math.max(20, k * 0.78))),
      contrast: 62,
      ditherNoise: 8,
      tones: 1,
    };
  }
  // halftone-transfer: classic +30° moire-free rosette separation when layering two screen drums!
  const primaryAngle = primaryId === 'halftone-transfer' ? Number(primaryParams.angle ?? 45) : 15;
  const rosetteAngle = (primaryAngle + 30) % 90;
  return {
    ...base,
    pattern: chosenSub ?? (comp.blendMode === 'knockout' ? 'scanlines' : 'dry-dots'),
    density: Math.round(Math.min(84, Math.max(16, 42 * s))),
    angle: comp.blendMode === 'knockout' ? 0 : rosetteAngle,
    inkGain: Math.round(Math.min(90, k * 0.85)),
    dotWear: 42,
    flaking: 20,
    gridWarp: 14,
    contrast: Math.round(Math.min(96, 38 + k * 0.65)),
    tones: 1,
  };
}

/**
 * Generates Layer 01 (primary engine) and optionally composites Layer 02
 * using Overprint (with optional 2-drum Riso Spot Ink + X/Y misregistration),
 * True Alpha Knockout Mask, or Underprint blending.
 */
export function generateCompositeDoc(
  primaryId: GeneratorId,
  width: number,
  height: number,
  seed: string,
  primaryParams: ParamValues,
  density: DensityFieldParams,
  customDensityMap: CustomDensityMap | null,
  distortion: GlobalDistortionParams,
  compositor: CompositorParams
): GeneratedVectorDoc {
  const t0 = performance.now();
  const primaryGen = GENERATOR_MAP[primaryId];

  const doc1 = primaryGen.generate({
    width,
    height,
    seed,
    params: primaryParams,
    density,
    customDensityMap,
    distortion,
    skipPostOverlays: false,
  });

  if (!compositor.enabled) {
    return doc1;
  }

  const secGen = GENERATOR_MAP[compositor.generatorId];
  const secSeed = `${seed}-L2-${compositor.seedOffset}`;
  const secParams = buildSecondaryParams(compositor.generatorId, compositor, primaryId, primaryParams);

  const isSpotActive = Boolean(compositor.useSpotInk) && compositor.blendMode !== 'knockout';
  const secDensity: DensityFieldParams =
    density.mode === 'custom-image'
      ? density
      : {
          ...density,
          mode: compositor.blendMode === 'knockout' ? 'cloudy-wash' : density.mode,
          // Rotate directional sweep on a 2nd Riso spot drum so both inks breathe independently & overprint cleanly
          angle:
            isSpotActive && (density.mode === 'diagonal-sweep' || density.mode === 'linear-fade')
              ? (density.angle + 58) % 360
              : density.angle,
          scale: Math.max(0.6, Math.min(6, density.scale * compositor.scaleMult)),
        };

  const doc2 = secGen.generate({
    width,
    height,
    seed: secSeed,
    params: secParams,
    density: secDensity,
    customDensityMap,
    distortion,
    skipPostOverlays: true,
  });

  const opacity = Math.max(0.1, Math.min(1, compositor.opacity / 100));
  const ox = Math.round(compositor.offsetX ?? 0);
  const oy = Math.round(compositor.offsetY ?? 0);
  const isSpot = Boolean(compositor.useSpotInk) && compositor.blendMode !== 'knockout';
  const secLayers: VectorLayer[] = [];

  for (const layer of doc2.layers) {
    if (layer.isKnockout) continue;
    if (compositor.blendMode === 'knockout') {
      secLayers.push({
        ...layer,
        id: `comp-ko-${layer.id}`,
        toneIndex: -1,
        gradientId: undefined,
        isKnockout: true,
        opacity,
        offsetX: ox,
        offsetY: oy,
      });
    } else if (compositor.blendMode === 'underprint') {
      secLayers.push({
        ...layer,
        id: `comp-under-${layer.id}`,
        toneIndex:
          !isSpot && compositor.toneShift ? Math.min(3, layer.toneIndex + 2) : layer.toneIndex,
        useSpotInk: isSpot && !layer.gradientId && !layer.usePaperHighlight,
        mixBlendMode: isSpot ? 'multiply' : layer.mixBlendMode,
        opacity: opacity * (layer.opacity ?? 1) * (isSpot ? 0.86 : 1),
        offsetX: ox,
        offsetY: oy,
      });
    } else {
      secLayers.push({
        ...layer,
        id: `comp-over-${layer.id}`,
        toneIndex:
          !isSpot && compositor.toneShift ? Math.min(3, layer.toneIndex + 1) : layer.toneIndex,
        useSpotInk: isSpot && !layer.gradientId && !layer.usePaperHighlight,
        mixBlendMode: isSpot ? 'multiply' : layer.mixBlendMode,
        opacity: opacity * (layer.opacity ?? 1) * (isSpot ? 0.86 : 1),
        offsetX: ox,
        offsetY: oy,
      });
    }
  }

  const mergedLayers =
    compositor.blendMode === 'underprint'
      ? [...secLayers, ...doc1.layers]
      : [...doc1.layers, ...secLayers];

  const gradients: SvgGradientDef[] = [
    ...(doc1.gradients ?? []),
    ...(compositor.blendMode !== 'knockout' ? doc2.gradients ?? [] : []),
  ];

  const pathCount = mergedLayers.reduce((acc, l) => acc + l.paths.length, 0);
  const vertexCount = mergedLayers.reduce((acc, l) => acc + l.vertexCount, 0);

  return {
    width,
    height,
    layers: mergedLayers,
    ...(gradients.length > 0 ? { gradients } : {}),
    stats: {
      pathCount,
      vertexCount,
      computeMs: Math.round(performance.now() - t0),
    },
  };
}
