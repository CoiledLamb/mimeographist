# AGENTS.md — MIMEOGRAPHIST

MIMEOGRAPHIST is a zero-dependency procedural **analog print & reprographic SVG texture generator** (MIT-licensed source code, **CC0 / Public Domain** generated outputs).

- **Live studio**: https://coiledlamb.github.io/mimeographist/
- **Repository**: https://github.com/CoiledLamb/mimeographist
- **Author**: [CoiledLamb](https://github.com/CoiledLamb)

---

## Using MIMEOGRAPHIST to Generate Textures (Headless Core)

`src/core.ts` has **zero DOM, Canvas, or browser dependencies**. Its only dependency is the suite's shared [brutalbench](https://github.com/CoiledLamb/brutalbench) (formats, palettes, seeded PRNG/noise), which is also zero-DOM; keep it checked out beside this repo (`../brutalbench`). You can import it directly in TypeScript/Vite projects, Bun, Deno, Web Workers, or Node via `tsx` (`npx tsx script.ts`) to generate deterministic, editable `<path>` SVGs with no raster embeds.

### Quick Example

```ts
import { writeFileSync } from 'node:fs';
import {
  ASPECT_RATIOS,
  DEFAULT_COMPOSITOR,
  DEFAULT_DISTORTION,
  GENERATOR_MAP,
  PALETTES,
  PRESETS,
  buildSvgString,
  generateCompositeDoc,
} from './src/core';

const preset = PRESETS.find((p) => p.id === 'white-dust-screen')!;
const ratio = ASPECT_RATIOS.find((a) => a.id === '1:1')!;
const palette = PALETTES.find((p) => p.id === preset.palette)!;
const distortion = { ...DEFAULT_DISTORTION, ...preset.distortion };
const compositor = { ...DEFAULT_COMPOSITOR, ...preset.compositor };

const doc = generateCompositeDoc(
  preset.generator,
  ratio.width,
  ratio.height,
  preset.seed, // any string seed; generation is 100% deterministic
  preset.params,
  preset.density,
  null,
  distortion,
  compositor
);

const svg = buildSvgString(doc, {
  palette,
  invert: false,
  distortion,
  seed: preset.seed,
  generatorName: GENERATOR_MAP[preset.generator].name,
  pretty: false,
});

writeFileSync('texture.svg', svg, 'utf8');
```

### Generators & Built-In Presets

| Generator ID | Sub-styles | Preset IDs |
| --- | --- | --- |
| `photocopy` | `toner-decay`, `printer-mist`, `scanner-glass` | `copier-margin-82`, `printer-mist`, `white-dust-screen` |
| `brutalist-grit` | `heavy-grain`, `dry-brush`, `archival-wash`, `cracked-ink`, `dry-roller` | `brutalist-heavy`, `dry-brush-sweep`, `ocean-archival-wash` |
| `halftone-transfer` | `dry-dots`, `newsprint`, `stochastic`, `mod-lines`, `crosshatch` | `dry-transfer-45`, `riso-duotone` |
| `folded-paper` | `four-panel`, `six-panel`, `tri-fold`, `cross-fold`, `crumpled` | `poster-fold-4`, `crumpled-sheet` |
| `bitmap-dither` | `atkinson`, `floyd-steinberg`, `stucki`, `bayer-4`, `bayer-8` | `acid-silk`, `cyano-wave` |

- **Aspect Ratios (`ASPECT_RATIOS`)**: `1:1` (`1000×1000`), `4:5` (`880×1100`), `A4` (`840×1188` / `210×297mm`), `LETTER` (`850×1100` / `8.5×11in`), `16:9` (`1280×720`), or any custom `320..2400` dimensions.
- **Palettes (`PALETTES`)**: `paper-ink`, `noir-chalk`, `stark-bw`, `concrete`, `newsprint`, `transparent` (black ink on alpha), `alpha-white` (white dust/ink on alpha for `screen` overlays), `muted-ocean`, `riso-vermilion`, `federal-blue`, `acid-lime`, `phosphor-cyan`.
- **Illustrator / Plotter compatibility**: Set `distortion.exportCompat = 'flat-compat'` to avoid SVG `<mask>` elements; set `distortion.svgPrecision = 0` for smaller integer coordinates.
- **Deep-linking the live studio**: `encodeStateToHash(payload)` builds a `#s=...` URL fragment that opens the exact state in the hosted web app.

---

## Working on This Codebase

### Architecture Guardrails
- **Keep `src/core.ts`, `src/types.ts`, `src/engine/*`, and `src/generators/*` 100% zero-DOM, with no runtime dependencies other than zero-DOM `brutalbench` modules.** Seeded randomness and noise come from `brutalbench/prng`; never change those algorithms, saved seeds depend on them. Browser-only code belongs strictly in `src/ui/` and `src/browser/`.
- **Physical substrate layers**: Layers representing paper folds, scanner glass lids, or optical bend gradients set `skipSliceGlitch: true` on `VectorLayer` so post-process `sliceGlitch` never tears physical substrates.
- **License boundary**: Source code is MIT and generated textures are CC0, **except** `src/ui/wordmark.ts` (the static brand wordmark SVG), which is explicitly excluded from the MIT grant. Do not commit proprietary font files (`.otf`/`.ttf`).
- **Preview assets**: `src/assets/preview-cover-plate.jpg` and `src/assets/preview-monoliths.jpg` are public-domain plates used only for the in-app `TYPE` / `PHOTO` preview overlays and are never exported into generated SVGs.

### Commands
- `npm install` — install dev dependencies (`typescript`, `vite`)
- `npm run dev` — local Vite dev server
- `npm run build` — `tsc --noEmit && vite build` (always run before finishing changes)
