/**
 * MIMEOGRAPHIST — Zero-DOM Headless Core Entrypoint (MIT Licensed)
 *
 * Safe to import in Node.js, Deno, Bun, Web Workers, Figma plugins, or browsers
 * with zero DOM, canvas, or window dependencies.
 */
export * from './types';
export { PRNG, hashString, randomSeedString } from './engine/prng';
export { Noise2D, clamp01, smoothstep } from './engine/noise';
export {
  DEFAULT_DENSITY_FIELD,
  createDensitySampler,
  generateStratifiedPoints,
  samplePowerLawRadius,
  buildOrganicSpeckD,
  buildOrganicDustCluster,
} from './engine/densityField';
export {
  extractFilledContours,
  extractIsolines,
  rdpSimplify,
  pointsToBezierPathD,
  pointsToPathD,
  polygonSignedArea,
  polylineLength,
  fmt,
} from './engine/vectorizer';
export {
  createDistortionContext,
  computeSliceBands,
  distortPoint,
  distortPolyline,
  subdividePolyline,
  buildVectorGritOverlay,
  buildKnockoutDistressLayer,
} from './engine/distort';
export { DEFAULT_COMPOSITOR, generateCompositeDoc } from './engine/compositor';
export {
  buildSvgString,
  resolvePaletteColors,
  cleanSvgPathD,
  formatLayerLabel,
} from './engine/exporter';
export type { SvgBuildOptions } from './engine/exporter';
export { buildZipBytes } from './engine/zip';
export type { ZipEntry } from './engine/zip';
export {
  encodeStateToHash,
  decodeStateFromHash,
  validatePayload,
} from './engine/stateCodec';
export type { ShareableStatePayload } from './engine/stateCodec';
export {
  GENERATORS,
  GENERATOR_MAP,
  PRESETS,
  DEFAULT_DISTORTION,
  getDefaultParams,
  getSubStyleOptions,
} from './generators';
