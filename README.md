# MIMEOGRAPHIST

A small browser tool for generating analog print textures as real SVG paths. Made by [CoiledLamb](https://github.com/CoiledLamb).

I kept seeing these brutalist texture packs online that could be done with generative math and SVG effects, so I made MIMEOGRAPHIST. It's a tool for creating editable vector grit that you can paste right into Figma or Illustrator. It runs locally in your browser without dependencies, and anything you generate with it is CC0.

![MIMEOGRAPHIST](./docs/preview.png)

## What's in it

- **Photocopy:** toner burnout, dirty margins, roller streaks, scanner glass borders, and light printer dust.
- **Grit:** heavy grain, dry brush sweeps, cracked ink, rubber brayer texture, and layered washes.
- **Halftone:** worn dry-transfer dots, newsprint ellipses, fine FM stipple, scanlines, and cross-hatching.
- **Paper:** folded poster/zine grids and crumpled sheets.
- **Bitmap:** 1-bit error-diffusion (Atkinson, Floyd-Steinberg, Stucki) and Bayer dithering over silk folds, liquid marble, or uploaded image masks.

You can also layer any two engines together (for knockouts or 2-drum Risograph overprints), upload an image to drive density, drop your own artwork onto the canvas to test overlays, hit `W` to check the raw paths, or export a `.ZIP` batch of variations.

Exports support both standard alpha-masked SVGs and flat no-mask SVGs for plotters/Illustrator, `0.1px` or lean `1px` coordinates, `A4`/`Letter` physical print dimensions, and `1×`/`2×`/`4×` PNGs.

## Running locally

```bash
npm install
npm run dev
```

Build static files to `dist/`:

```bash
npm run build
```

The generator engine (`src/core.ts`) doesn't touch the DOM, so you can also import it directly in Node or another project if you want.

## Shortcuts

| Key | Action |
| :--- | :--- |
| `←` / `→` | Step seed history (`→` at the end rolls a new seed) |
| `Space` | New random seed |
| `R` | Shuffle active engine sliders & exposure |
| `1`–`5` | Switch print engine |
| `P` | Cycle preview (`SOLO` / `TYPE` / `PHOTO`) |
| `W` | Toggle SVG wireframe |
| `I` | Invert ink & paper |
| `C` | Copy raw SVG to clipboard |
| `0` | Fit artwork to viewport |
| `Double-click` | Reset any slider (or restore a modified preset) |

## License

- Code is MIT ([LICENSE](./LICENSE)).
- Generated textures are CC0 (use them wherever, no credit needed).
- The `MIMEOGRAPHIST` wordmark and lamb mark (`src/ui/wordmark.ts`) aren't covered by the MIT license.
- The architectural plates in `src/assets/` are public-domain scans used only for the in-app preview and aren't included in exports.
