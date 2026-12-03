import {
  GeneratedVectorDoc,
  GlobalDistortionParams,
  PaletteSpec,
  SvgGradientDef,
  VectorLayer,
} from '../types';
import { computeSliceBands } from './distort';

/**
 * Pure, zero-DOM SVG serializer for MIMEOGRAPHIST.
 * Browser download & PNG rasterization helpers live in `src/browser/io.ts`.
 */
export interface SvgBuildOptions {
  palette: PaletteSpec;
  invert: boolean;
  distortion: GlobalDistortionParams;
  seed: string;
  generatorName: string;
  pretty?: boolean;
  /** When true, omits the solid background rect (used for Over Type / Over Photo live preview) */
  forceTransparentBg?: boolean;
  /** Optional physical SVG dimensions (e.g. '210mm' x '297mm' for A4) so Illustrator/Inkscape open at exact print size */
  physicalWidth?: string;
  physicalHeight?: string;
}

/** Sanitizes strings placed inside XML comments so `--`, `<`, or `>` can never corrupt SVG XML or inject markup */
function sanitizeXmlComment(raw: string): string {
  return String(raw ?? '')
    .replace(/--+/g, '-')
    .replace(/[<>]/g, '')
    .slice(0, 48)
    .trim();
}

export function resolvePaletteColors(palette: PaletteSpec, invert: boolean): {
  bg: string | null;
  tones: [string, string, string, string];
  spotInk: string;
  highlightColor: string;
  isLightInk: boolean;
} {
  const baseLightInk = Boolean(palette.isLightInk);
  if (!invert) {
    return {
      bg: palette.bg,
      tones: [...palette.tones] as [string, string, string, string],
      spotInk: palette.spotInk ?? palette.tones[1],
      highlightColor: baseLightInk ? '#FFFFFF' : '#FFFFFF',
      isLightInk: baseLightInk,
    };
  }
  if (palette.bg === null) {
    const invLight = !baseLightInk;
    return {
      bg: null,
      tones: invLight
        ? ['#F4F2EC', '#CFCBC2', '#9A968D', '#66635C']
        : ['#0A0A0A', '#3D3D3D', '#787878', '#B4B4B4'],
      spotInk: invLight ? '#FFFFFF' : '#3D3D3D',
      highlightColor: invLight ? '#FFFFFF' : '#0A0A0A',
      isLightInk: invLight,
    };
  }
  const origBg = palette.bg;
  const origPrimary = palette.tones[0];
  return {
    bg: origPrimary,
    tones: [origBg, palette.tones[3], palette.tones[2], palette.tones[1]],
    spotInk: palette.spotInk ?? origBg,
    highlightColor: origBg,
    isLightInk: !baseLightInk,
  };
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(aHex: string, bHex: string, t: number): string {
  const [ar, ag, ab] = parseHexRgb(aHex);
  const [br, bg, bb] = parseHexRgb(bHex);
  const c = Math.max(0, Math.min(1, t));
  const r = Math.round(ar + (br - ar) * c);
  const g = Math.round(ag + (bg - ag) * c);
  const b = Math.round(ab + (bb - ab) * c);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/**
 * Formats internal layer IDs into clean, legible Figma / Adobe Illustrator layer tree names.
 */
export function formatLayerLabel(rawId: string): string {
  const map: Record<string, string> = {
    'photocopy-toner-1': 'Photocopy_Toner_01',
    'photocopy-toner-2': 'Photocopy_Toner_02',
    'photocopy-toner-3': 'Photocopy_Toner_03',
    'photocopy-toner-4': 'Photocopy_Toner_04',
    'photocopy-toner-dust': 'Photocopy_Toner_Dust',
    'photocopy-drum-scratches': 'Photocopy_Drum_Scratches',
    'photocopy-crease-knockout': 'Photocopy_Fold_Creases',
    'grit-macro-1': 'Grit_Macro_Ink_01',
    'grit-macro-2': 'Grit_Macro_Ink_02',
    'grit-macro-3': 'Grit_Macro_Ink_03',
    'grit-macro-4': 'Grit_Macro_Ink_04',
    'grit-micro-1': 'Grit_Micro_Stipple_01',
    'grit-micro-2': 'Grit_Micro_Stipple_02',
    'grit-micro-3': 'Grit_Micro_Stipple_03',
    'grit-micro-4': 'Grit_Micro_Stipple_04',
    'grit-dry-knockout': 'Grit_DryInk_Knockout',
    'grit-dry-brush-1': 'Grit_DryBrush_01',
    'grit-dry-brush-2': 'Grit_DryBrush_02',
    'grit-wash-rim': 'Wash_Pigment_Rim',
    'halftone-tone-1': 'Halftone_Screen_01',
    'halftone-tone-2': 'Halftone_Screen_02',
    'halftone-tone-3': 'Halftone_Screen_03',
    'halftone-tone-4': 'Halftone_Screen_04',
    'paper-crease-shadow': 'Paper_Crease_Shadows',
    'paper-crease-highlight': 'Paper_Crease_Highlights',
    'paper-fibers': 'Paper_Cotton_Fibers',
    'bitmap-tone-0': 'Bitmap_Dither_Primary',
    'bitmap-tone-1': 'Bitmap_Dither_Midtone',
    'bitmap-tone-2': 'Bitmap_Dither_Accent',
    'vector-grit-overlay': 'Post_Extra_Toner_Dust',
    'xerox-knockout-distress': 'Post_Knockout_Distress',
  };
  if (map[rawId]) return map[rawId];
  if (rawId.startsWith('comp-ko-')) return `Layer02_Knockout_${formatLayerLabel(rawId.slice(8))}`;
  if (rawId.startsWith('comp-over-')) return `Layer02_Overprint_${formatLayerLabel(rawId.slice(10))}`;
  if (rawId.startsWith('comp-under-')) return `Layer02_Underprint_${formatLayerLabel(rawId.slice(11))}`;
  return rawId
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/(^|[-_])([a-z])/g, (_, sep: string, ch: string) => `${sep ? '_' : ''}${ch.toUpperCase()}`);
}

/**
 * Vector hygiene pass on an SVG path `d` string:
 * - Drops any degenerate subpaths containing NaN/Infinity
 * - Applies coordinate decimal precision (0 = integer compact, 1 = 0.1px)
 * - Strips redundant `.0` and `-0` while preserving tiny sub-pixel micro-arc radii (`a`)
 */
export function cleanSvgPathD(rawD: string, precision: 0 | 1): string {
  if (!rawD) return '';
  if (rawD.includes('NaN') || rawD.includes('Infinity')) {
    const cleanSubpaths = rawD
      .split(/(?=M)/)
      .filter((s) => s.length > 4 && !s.includes('NaN') && !s.includes('Infinity'));
    rawD = cleanSubpaths.join(' ');
    if (!rawD) return '';
  }

  if (precision === 1) {
    return rawD.replace(/(-?\d+)\.0(?=\b|[^0-9])/g, '$1').replace(/-0(?=\b|[^0-9.])/g, '0');
  }

  const hasArcs = rawD.includes('a');
  if (!hasArcs) {
    return rawD.replace(/-?\d+\.\d+/g, (m) => {
      const r = Math.round(Number(m));
      return r === 0 ? '0' : String(r);
    });
  }

  return rawD.replace(
    /a(-?\d*\.?\d+) (-?\d*\.?\d+) (-?\d+) ([01]) ([01]) (-?\d*\.?\d+) (-?\d*\.?\d+)|-?\d+\.\d+/g,
    (match, rx, ry, rot, laf, sf, dx, dy) => {
      if (rx !== undefined) {
        // Preserve sub-pixel micro-arc geometry cleanly so tiny dots never distort or collapse
        if (Number(rx) < 1.2 || Number(ry) < 1.2) return match;
        const rxi = Math.max(1, Math.round(Number(rx)));
        const ryi = Math.max(1, Math.round(Number(ry)));
        const dxi = Math.round(Number(dx));
        const dyi = Math.round(Number(dy));
        const f = (n: number) => (n === 0 ? '0' : String(n));
        return `a${f(rxi)} ${f(ryi)} ${rot} ${laf} ${sf} ${f(dxi)} ${f(dyi)}`;
      }
      const r = Math.round(Number(match));
      return r === 0 ? '0' : String(r);
    }
  );
}

function serializeGradientDef(
  grad: SvgGradientDef,
  tones: [string, string, string, string],
  highlightColor: string,
  ind: string
): string[] {
  const resolveStopColor = (c: 'dark' | 'light' | 'mid'): string => {
    if (c === 'light') return highlightColor;
    if (c === 'mid') return tones[2];
    return tones[0];
  };
  const out: string[] = [];
  out.push(
    `${ind}<linearGradient id="${grad.id}" gradientUnits="userSpaceOnUse" x1="${Math.round(grad.x1)}" y1="${Math.round(grad.y1)}" x2="${Math.round(grad.x2)}" y2="${Math.round(grad.y2)}">`
  );
  for (const st of grad.stops) {
    out.push(
      `${ind}  <stop offset="${st.offset}" stop-color="${resolveStopColor(st.color)}" stop-opacity="${st.opacity.toFixed(3)}"/>`
    );
  }
  out.push(`${ind}</linearGradient>`);
  return out;
}

function serializeLayer(
  layer: VectorLayer,
  tones: [string, string, string, string],
  spotInk: string,
  highlightColor: string,
  bg: string | null,
  colorMode: 'normal' | 'mask' | 'paper-overprint',
  precision: 0 | 1,
  ind: string
): string[] {
  if (layer.paths.length === 0) return [];

  let color: string;
  if (colorMode === 'mask') {
    color = '#000000';
  } else if (colorMode === 'paper-overprint') {
    color = bg ?? '#FFFFFF';
  } else if (layer.gradientId) {
    color = `url(#${layer.gradientId})`;
  } else if (layer.usePaperHighlight) {
    color = highlightColor;
  } else if (layer.useSpotInk) {
    color = spotInk;
  } else if (layer.toneMix !== undefined) {
    const targetLight = bg ?? tones[3];
    color = mixHex(tones[0], targetLight, layer.toneMix);
  } else {
    color = tones[Math.min(3, Math.max(0, layer.toneIndex))];
  }

  const fillAttr = layer.fill ? ` fill="${color}"` : ' fill="none"';
  const fillRuleAttr =
    layer.fill && layer.fillRule ? ` fill-rule="${layer.fillRule}"` : '';
  const strokeAttr = layer.stroke
    ? ` stroke="${color}" stroke-width="${(layer.strokeWidth ?? 1.5).toFixed(2)}" stroke-linecap="${
        layer.strokeLinecap ?? 'butt'
      }" stroke-linejoin="${layer.strokeLinejoin ?? 'miter'}"`
    : '';
  const opacityAttr =
    layer.opacity !== undefined && layer.opacity < 0.999
      ? ` opacity="${layer.opacity.toFixed(2)}"`
      : '';
  const styleAttr =
    colorMode === 'normal' && layer.mixBlendMode
      ? ` style="mix-blend-mode:${layer.mixBlendMode}"`
      : '';
  const ox = Math.round(layer.offsetX ?? 0);
  const oy = Math.round(layer.offsetY ?? 0);
  const transformAttr = ox !== 0 || oy !== 0 ? ` transform="translate(${ox} ${oy})"` : '';

  const label = formatLayerLabel(layer.id);
  const out: string[] = [];
  out.push(
    `${ind}<g id="${label}"${fillAttr}${fillRuleAttr}${strokeAttr}${opacityAttr}${styleAttr}${transformAttr}>`
  );
  for (const rawD of layer.paths) {
    const d = cleanSvgPathD(rawD, precision);
    if (!d) continue;
    out.push(`${ind}  <path d="${d}"/>`);
  }
  out.push(`${ind}</g>`);
  return out.length > 2 ? out : [];
}

/**
 * Serializes a GeneratedVectorDoc into a clean, standards-compliant SVG string:
 * - `standard` mode: True SVG `<mask>` alpha knockouts + `<use>` wrapped horizontal slices
 * - `flat-compat` mode: Zero `<mask>` elements (Illustrator / plotter / vinyl friendly)
 * - Supports `<linearGradient>` defs (04 FOLDED PAPER), Risograph spot ink + multiply trapping,
 *   and physical print units (`mm`/`in`) for A4 / US Letter exports
 */
export function buildSvgString(doc: GeneratedVectorDoc, opts: SvgBuildOptions): string {
  const { width, height, layers } = doc;
  const resolved = resolvePaletteColors(opts.palette, opts.invert);
  const bg = opts.forceTransparentBg ? null : resolved.bg;
  const { tones, spotInk, highlightColor } = resolved;
  const nl = opts.pretty ? '\n' : '';
  const ind = opts.pretty ? '  ' : '';
  const precision: 0 | 1 = opts.distortion.svgPrecision === 0 ? 0 : 1;
  const flatCompat = opts.distortion.exportCompat === 'flat-compat' && !opts.forceTransparentBg;

  const visibleLayers = layers.filter((l) => !l.isKnockout && l.paths.length > 0);
  const knockoutLayers = layers.filter((l) => l.isKnockout && l.paths.length > 0);
  const sliceableLayers = visibleLayers.filter((l) => !l.skipSliceGlitch);
  const unsliceableLayers = visibleLayers.filter((l) => l.skipSliceGlitch);
  const useAlphaMask = !flatCompat && knockoutLayers.length > 0;
  const usePaperOverprintKnockout = flatCompat && knockoutLayers.length > 0 && bg !== null;
  const slices = computeSliceBands(width, height, opts.seed, opts.distortion);
  const hasSlices = slices.length > 0 && sliceableLayers.length > 0;
  const gradients = doc.gradients ?? [];

  const uid = `${width}x${height}`;
  const svgWidthAttr = opts.physicalWidth ?? String(width);
  const svgHeightAttr = opts.physicalHeight ?? String(height);
  const safeEngine = sanitizeXmlComment(opts.generatorName);
  const safeSeed = sanitizeXmlComment(opts.seed);

  const chunks: string[] = [];
  chunks.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${width} ${height}" width="${svgWidthAttr}" height="${svgHeightAttr}">`
  );
  chunks.push(
    `${ind}<!-- Generated by MIMEOGRAPHIST (MIT Code / CC0 Outputs) | engine=${safeEngine} | seed=${safeSeed} | compat=${flatCompat ? 'flat-no-mask' : 'standard-alpha-mask'} -->`
  );
  if (flatCompat && knockoutLayers.length > 0 && bg === null) {
    chunks.push(
      `${ind}<!-- Note: Transparent alpha knockouts require ALPHA MASK export mode or a solid paper background -->`
    );
  }

  chunks.push(`${ind}<defs>`);
  chunks.push(
    `${ind}${ind}<clipPath id="mg-artboard-${uid}"><rect x="0" y="0" width="${width}" height="${height}"/></clipPath>`
  );

  for (const grad of gradients) {
    chunks.push(...serializeGradientDef(grad, tones, highlightColor, `${ind}${ind}`));
  }

  if (useAlphaMask) {
    chunks.push(
      `${ind}${ind}<mask id="mg-knockout-${uid}" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}">`
    );
    chunks.push(`${ind}${ind}${ind}<rect x="0" y="0" width="${width}" height="${height}" fill="#FFFFFF"/>`);
    for (const ko of knockoutLayers) {
      chunks.push(
        ...serializeLayer(ko, tones, spotInk, highlightColor, bg, 'mask', precision, `${ind}${ind}${ind}`)
      );
    }
    chunks.push(`${ind}${ind}</mask>`);
  }

  const emitLayerList = (list: VectorLayer[], baseInd: string, includeFlatKnockout: boolean): string[] => {
    const out: string[] = [];
    for (const layer of list) {
      out.push(
        ...serializeLayer(layer, tones, spotInk, highlightColor, bg, 'normal', precision, baseInd)
      );
    }
    if (includeFlatKnockout && usePaperOverprintKnockout) {
      out.push(`${baseInd}<g id="Flat_Knockout_Overprint">`);
      for (const ko of knockoutLayers) {
        out.push(
          ...serializeLayer(
            ko,
            tones,
            spotInk,
            highlightColor,
            bg,
            'paper-overprint',
            precision,
            `${baseInd}${ind}`
          )
        );
      }
      out.push(`${baseInd}</g>`);
    }
    return out;
  };

  if (hasSlices) {
    slices.forEach((sl, idx) => {
      const bandH = sl.y1 - sl.y0 + (idx < slices.length - 1 ? 0.8 : 0);
      chunks.push(
        `${ind}${ind}<clipPath id="mg-slice-${uid}-${idx}"><rect x="0" y="${sl.y0}" width="${width}" height="${bandH.toFixed(1)}" shape-rendering="crispEdges"/></clipPath>`
      );
    });

    const maskAttr = useAlphaMask ? ` mask="url(#mg-knockout-${uid})"` : '';
    chunks.push(`${ind}${ind}<g id="mg-scene-${uid}"${maskAttr}>`);
    if (useAlphaMask) {
      chunks.push(
        `${ind}${ind}${ind}<rect x="0" y="0" width="${width}" height="${height}" fill="#000000" fill-opacity="0"/>`
      );
    }
    chunks.push(...emitLayerList(sliceableLayers, `${ind}${ind}${ind}`, true));
    chunks.push(`${ind}${ind}</g>`);
  }

  chunks.push(`${ind}</defs>`);

  if (bg !== null) {
    chunks.push(`${ind}<rect id="Paper_Background" width="${width}" height="${height}" fill="${bg}"/>`);
  }

  chunks.push(`${ind}<g id="Mimeographist_Artwork" clip-path="url(#mg-artboard-${uid})">`);

  if (hasSlices) {
    slices.forEach((sl, idx) => {
      const shiftInt = Math.round(sl.shiftX);
      const shifted = Math.abs(shiftInt) > 0;
      const tx = shifted ? ` transform="translate(${shiftInt} 0)"` : '';
      const wrapShift = Math.round(shiftInt > 0 ? shiftInt - width : shiftInt + width);
      const wrapUse = shifted
        ? `<use href="#mg-scene-${uid}" xlink:href="#mg-scene-${uid}" transform="translate(${wrapShift} 0)"/>`
        : '';
      chunks.push(
        `${ind}${ind}<g id="Slice_Band_${String(idx + 1).padStart(2, '0')}" clip-path="url(#mg-slice-${uid}-${idx})"><use href="#mg-scene-${uid}" xlink:href="#mg-scene-${uid}"${tx}/>${wrapUse}</g>`
      );
    });
    if (unsliceableLayers.length > 0) {
      chunks.push(`${ind}${ind}<g id="Paper_Substrate_Layers">`);
      chunks.push(...emitLayerList(unsliceableLayers, `${ind}${ind}${ind}`, false));
      chunks.push(`${ind}${ind}</g>`);
    }
  } else {
    const maskAttr = useAlphaMask ? ` mask="url(#mg-knockout-${uid})"` : '';
    chunks.push(`${ind}${ind}<g id="Ink_Layers"${maskAttr}>`);
    if (useAlphaMask) {
      chunks.push(
        `${ind}${ind}${ind}<rect x="0" y="0" width="${width}" height="${height}" fill="#000000" fill-opacity="0"/>`
      );
    }
    chunks.push(...emitLayerList(visibleLayers, `${ind}${ind}${ind}`, true));
    chunks.push(`${ind}${ind}</g>`);
  }

  if (opts.distortion.cropMarks) {
    const m = 24;
    const len = 18;
    const markColor = tones[0];
    const marksD = [
      `M${m} ${m + len}V${m}H${m + len}`,
      `M${width - m - len} ${m}H${width - m}V${m + len}`,
      `M${m} ${height - m - len}V${height - m}H${m + len}`,
      `M${width - m - len} ${height - m}H${width - m}V${height - m - len}`,
      `M${width * 0.5 - 8} ${m}H${width * 0.5 + 8}`,
      `M${width * 0.5 - 8} ${height - m}H${width * 0.5 + 8}`,
    ].join(' ');

    chunks.push(
      `${ind}${ind}<g id="Print_Registration_Marks" fill="none" stroke="${markColor}" stroke-width="1.25">`
    );
    chunks.push(`${ind}${ind}${ind}<path d="${marksD}"/>`);
    chunks.push(
      `${ind}${ind}${ind}<rect x="${m + 4}" y="${m + 4}" width="${width - (m + 4) * 2}" height="${
        height - (m + 4) * 2
      }" stroke-width="0.75" opacity="0.45"/>`
    );
    chunks.push(`${ind}${ind}</g>`);
  }

  chunks.push(`${ind}</g>`);
  chunks.push(`</svg>`);

  return chunks.join(nl);
}
