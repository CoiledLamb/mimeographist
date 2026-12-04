/**
 * 2D simplex noise (fbm, ridged, worley, curl, domain warp) + easing helpers.
 * Lives in brutalbench/prng so every studio shares one implementation; re-exported here.
 */
export { Noise2D, clamp01, smoothstep } from 'brutalbench/prng';
