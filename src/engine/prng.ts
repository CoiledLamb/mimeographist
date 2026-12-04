/**
 * Deterministic PRNG (Mulberry32) + FNV-1a string hashing.
 * Lives in brutalbench/prng so every studio shares one implementation; re-exported
 * here so mimeographist's imports and seeds are unchanged.
 */
import { randomSeedString as benchRandomSeedString } from 'brutalbench/prng';

export { PRNG, hashString } from 'brutalbench/prng';

/** A fresh MIMEOGRAPHIST seed like `MG-1A2B3C`. */
export function randomSeedString(): string {
  return benchRandomSeedString('MG-', 6);
}
