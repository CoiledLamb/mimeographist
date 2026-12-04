import {
  ASPECT_RATIOS,
  AspectRatioId,
  BlendModeId,
  CompositorParams,
  CustomDensityMap,
  DensityFieldId,
  DensityFieldParams,
  GeneratedVectorDoc,
  GeneratorId,
  GlobalDistortionParams,
  PALETTES,
  PaletteId,
  ParamControlDef,
  ParamValues,
  PresetDefinition,
  PreviewContextId,
} from '../types';
import { DEFAULT_COMPOSITOR } from '../engine/compositor';
import { DEFAULT_DENSITY_FIELD } from '../engine/densityField';
import { buildSvgString, resolvePaletteColors } from '../engine/exporter';
import { randomSeedString } from '../engine/prng';
import {
  decodeStateFromHash,
  encodeStateToHash,
  ShareableStatePayload,
  validatePayload,
} from '../engine/stateCodec';
import type { ZipEntry } from '../engine/zip';
import {
  buildZipBlob,
  composeSvgOverPhoto,
  exportPhotoCompositePng,
  exportSvgToPng,
  fileToDataUrl,
  loadBlobToDensityMap,
  loadImageToDensityMap,
  renderCompositePreviewToCanvas,
  renderPhotoCompositePngBytes,
  renderSvgToPngBytes,
} from '../browser/io';
import { copyTextToClipboard, downloadBlob, downloadTextFile } from 'brutalbench/io';
import {
  type BenchAsset,
  type BenchReturnContext,
  type StudioBusController,
  createStudioBusController,
  parseBenchHashParams,
} from 'brutalbench/bus';
import { type BenchAppId, getAcceptingBenchApps } from 'brutalbench/apps';
import { getBenchFormat } from 'brutalbench/formats';
import { getBenchBrandLockup } from 'brutalbench/mascots';
import {
  getAllBenchPalettes,
  getBenchPalette,
  removeCustomBenchPalette,
  subscribeBenchPalettes,
} from 'brutalbench/palettes';
import { mountBenchReturnBar, mountBrandSwitcher } from 'brutalbench/switcher';
import { getBenchTheme, initBenchTheme, setBenchTheme } from 'brutalbench/theme';
import { createBenchSendToMenu } from 'brutalbench/tray';
import { createViewportController, type ViewportController } from 'brutalbench/viewport';
import { BENCH_GENERATOR_KBD, type BenchCommand, pushBenchEscape } from 'brutalbench/commands';
import { installBenchCommands, type BenchCommandsHandle } from 'brutalbench/palette';
import { isEditableTarget, isKeyOwnedByFocusedControl } from 'brutalbench/shortcuts';
import { attachDropzoneScrim, showBenchToast } from 'brutalbench/toast';
import { GeneratorWorkerClient } from '../browser/workerClient';
import previewPhotoUrl from '../assets/preview-monoliths.jpg';
import previewCoverPlateUrl from '../assets/preview-cover-plate.jpg';

const MASCOT_SVG = getBenchBrandLockup('mimeographist')?.mascot ?? '';
import {
  DEFAULT_DISTORTION,
  GENERATOR_MAP,
  GENERATORS,
  getDefaultParams,
  getSubStyleOptions,
  PRESETS,
} from '../generators';

type SectionId = 'engine' | 'density' | 'compositor' | 'post' | 'ink' | 'format';

const DIM_ZERO_KEYS = new Set([
  'sliceGlitch',
  'warpAmount',
  'pinch',
  'grainOverlay',
  'knockoutDistress',
  'offsetX',
  'offsetY',
  'foldCount',
  'drumScratches',
  'borderBurn',
  'streakStrength',
  'flaking',
  'gridWarp',
  'dryBite',
  'edgeWear',
  'fibers',
  'ditherNoise',
  'warpDepth',
]);

interface StudioState {
  generatorId: GeneratorId;
  seed: string;
  seedHistory: string[];
  historyIndex: number;
  aspectId: AspectRatioId;
  customWidth: number;
  customHeight: number;
  paletteId: PaletteId;
  invert: boolean;
  previewContext: PreviewContextId;
  wireframe: boolean;
  customPhotoUrl: string | null;
  customPhotoDataUrl: string | null;
  customPhotoName: string | null;
  pngScale: number;
  activePresetId: string | null;
  lastPresetId: string | null;
  presetModified: boolean;
  openSections: Record<SectionId, boolean>;
  density: DensityFieldParams;
  customDensityMap: CustomDensityMap | null;
  paramsByGen: Record<GeneratorId, ParamValues>;
  distortion: GlobalDistortionParams;
  compositor: CompositorParams;
}

/**
 * Generates an offline Swiss/brutalist poster or architectural tonal specimen
 * rendered *behind* the live SVG when testing textures in OVER TYPE / OVER PHOTO mode.
 */
function buildPreviewBackdropHtml(
  mode: PreviewContextId,
  width: number,
  height: number,
  isLightInk: boolean,
  customPhotoUrl?: string | null
): string {
  if (mode === 'over-type') {
    const bg = isLightInk ? '#121210' : '#EAE6DD';
    const fg = isLightInk ? '#EBE7DF' : '#121210';
    const wide = width > height * 1.15;
    const padX = Math.round(Math.min(width, height) * 0.056);
    const padY = Math.round(Math.min(width, height) * 0.052);
    const imprintSize = Math.round(Math.max(15, Math.min(width, height) * 0.023));
    const lambSize = Math.round(Math.max(36, Math.min(width, height) * 0.052));

    const imgStyle = isLightInk
      ? 'filter:invert(1);mix-blend-mode:screen;opacity:0.92'
      : 'mix-blend-mode:multiply';
    const coverFont = `'Inter', 'Helvetica Neue', Helvetica, Arial, sans-serif`;

    if (wide) {
      // Swiss monograph horizontal spread for 16:9 / wide custom artboards
      const leftColW = Math.round((width - padX * 3) * 0.45);
      const imgX = padX * 2 + leftColW;
      const imgW = width - imgX - padX;
      const imgY = padY;
      const imgH = height - padY * 2;

      const titleSize = Math.round(Math.min(leftColW / 7.25, height * 0.132));
      const lineStep = Math.round(titleSize * 0.92);
      const y1 = Math.round(padY + titleSize * 0.82);
      const y2 = y1 + lineStep;
      const y3 = y2 + lineStep;
      const footY = height - padY - 4;
      const lambX = padX + leftColW - lambSize;
      const lambY = height - padY - lambSize + 4;
      const mascotMarkup = MASCOT_SVG.replace(
        '<svg class="brand-mascot" xmlns="http://www.w3.org/2000/svg"',
        `<svg x="${lambX}" y="${lambY}" width="${lambSize}" height="${lambSize}" color="${fg}"`
      );

      return `
        <svg class="preview-backdrop" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
          <rect width="${width}" height="${height}" fill="${bg}"/>
          <g fill="${fg}" font-family="${coverFont}" font-weight="800" letter-spacing="${Math.round(-titleSize * 0.042)}">
            <text x="${padX - 2}" y="${y1}" font-size="${titleSize}">MIMEOGRAPHY</text>
            <text x="${padX - 2}" y="${y2}" font-size="${titleSize}">AND</text>
            <text x="${padX - 2}" y="${y3}" font-size="${titleSize}">YOU</text>
          </g>
          <image href="${previewCoverPlateUrl}" x="${imgX}" y="${imgY}" width="${imgW}" height="${imgH}" preserveAspectRatio="xMidYMid slice" style="${imgStyle}"/>
          <text x="${padX}" y="${footY}" fill="${fg}" font-family="${coverFont}" font-size="${imprintSize}" font-weight="700" letter-spacing="-0.3">COILED LAMB STUDIO</text>
          ${mascotMarkup}
        </svg>`;
    }

    // Blue Crow / Uhm! Publishing vertical monograph cover for 4:5, A4, LTR, 1:1
    const contentW = width - padX * 2;
    const titleSize = Math.round(Math.min(contentW / 7.25, height * 0.102));
    const lineStep = Math.round(titleSize * 0.9);
    const y1 = Math.round(padY * 0.85 + titleSize * 0.84);
    const y2 = y1 + lineStep;

    const footerH = Math.round(Math.max(58, height * 0.072));
    const imgX = padX;
    const imgY = y2 + Math.round(titleSize * 0.26);
    const imgW = contentW;
    const imgH = Math.max(120, height - footerH - imgY - Math.round(padY * 0.22));

    const footBaseline = height - Math.round(footerH * 0.36);
    const lambX = width - padX - lambSize;
    const lambY = height - Math.round((footerH + lambSize) * 0.48);
    const mascotMarkup = MASCOT_SVG.replace(
      '<svg class="brand-mascot" xmlns="http://www.w3.org/2000/svg"',
      `<svg x="${lambX}" y="${lambY}" width="${lambSize}" height="${lambSize}" color="${fg}"`
    );

    return `
      <svg class="preview-backdrop" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
        <rect width="${width}" height="${height}" fill="${bg}"/>
        <g fill="${fg}" font-family="${coverFont}" font-weight="800" letter-spacing="${Math.round(-titleSize * 0.042)}">
          <text x="${padX - 2}" y="${y1}" font-size="${titleSize}">MIMEOGRAPHY</text>
          <text x="${padX - 2}" y="${y2}" font-size="${titleSize}">AND YOU</text>
        </g>
        <image href="${previewCoverPlateUrl}" x="${imgX}" y="${imgY}" width="${imgW}" height="${imgH}" preserveAspectRatio="xMidYMid slice" style="${imgStyle}"/>
        <text x="${padX}" y="${footBaseline}" fill="${fg}" font-family="${coverFont}" font-size="${imprintSize}" font-weight="700" letter-spacing="-0.3">COILED LAMB STUDIO</text>
        ${mascotMarkup}
      </svg>`;
  }

  // 'over-photo': user's uploaded artwork or built-in archival brutalist monolith print
  const src = customPhotoUrl || previewPhotoUrl;
  return `<img class="preview-backdrop preview-photo-img" src="${src}" alt="Preview backdrop" draggable="false" />`;
}

/** Sanitizes user-entered seeds for safe cross-platform & ZIP filenames */
function safeFilenameToken(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32) || 'seed';
}

interface PresetSnapshot {
  generatorId: GeneratorId;
  seed: string;
  paletteId: PaletteId;
  invert: boolean;
  density: DensityFieldParams;
  params: ParamValues;
  distortion: GlobalDistortionParams;
  compositor: CompositorParams;
}

export class MimeographistStudio {
  private root: HTMLElement;
  private state: StudioState;
  private presetSnapshots = new Map<string, PresetSnapshot>();
  private workerClient = new GeneratorWorkerClient();
  private currentDoc: GeneratedVectorDoc | null = null;
  private currentSvg = '';
  private renderScheduled = false;
  private hasInitialFit = false;
  private viewport!: ViewportController;
  private benchCommands!: BenchCommandsHandle;
  private copyCanvasTimer: number | null = null;
  private copyCanvasGen = 0;
  private packRunning = false;

  // Cached DOM nodes
  private stageWrapEl!: HTMLElement;
  private artboardEl!: HTMLElement;
  private artboardLiveEl!: HTMLElement;
  private copyCanvasEl!: HTMLCanvasElement;
  private viewportEl!: HTMLElement;
  private customDimRowEl!: HTMLElement;
  private customWInputEl!: HTMLInputElement;
  private customHInputEl!: HTMLInputElement;
  private inspectorDensityControlsEl!: HTMLElement;
  private inspectorGenControlsEl!: HTMLElement;
  private inspectorCompControlsEl!: HTMLElement;
  private inspectorDistortControlsEl!: HTMLElement;
  private maskStatusEl!: HTMLElement;
  private maskClearBtn!: HTMLButtonElement;
  private maskFileInputEl!: HTMLInputElement;
  private photoFileInputEl!: HTMLInputElement;
  private photoUploadBtn!: HTMLButtonElement;
  private photoResetBtn!: HTMLButtonElement;
  private wireBtnEl!: HTMLButtonElement;
  private pngScaleBtnEl!: HTMLButtonElement;
  private shortcutsBtnEl!: HTMLButtonElement;
  private presetPickerEl!: HTMLElement;
  private presetTriggerBtn!: HTMLButtonElement;
  private presetTriggerDotEl!: HTMLElement;
  private presetTriggerNameEl!: HTMLElement;
  private presetTriggerModEl!: HTMLElement;
  private presetFactoryBtn!: HTMLButtonElement;
  private presetMenuEl!: HTMLElement;
  private themeBtnEl!: HTMLButtonElement;
  private theme: 'dark' | 'light' = 'dark';
  private busController!: StudioBusController;
  private benchReturnMode: 'cover-preview' | 'plate-image' | null = null;
  private compatNoticeEl!: HTMLElement;
  private packPngBtnEl!: HTMLButtonElement;
  private seedInputEl!: HTMLInputElement;
  private jsonFileInputEl!: HTMLInputElement;
  private statsPathsEl!: HTMLElement;
  private statsVertsEl!: HTMLElement;
  private statsSizeEl!: HTMLElement;
  private statsTimeEl!: HTMLElement;
  private badgeModeEl!: HTMLElement;
  private badgeDimEl!: HTMLElement;
  private zoomReadoutEl!: HTMLElement;
  private prevSeedBtn!: HTMLButtonElement;
  private nextSeedBtn!: HTMLButtonElement;
  private packModalEl!: HTMLElement;
  private packProgressBarEl!: HTMLElement;
  private packStatusEl!: HTMLElement;
  private packStartBtn!: HTMLButtonElement;

  constructor(root: HTMLElement) {
    this.root = root;

    const paramsByGen = {} as Record<GeneratorId, ParamValues>;
    for (const g of GENERATORS) {
      paramsByGen[g.id] = getDefaultParams(g);
    }

    const initialPreset = PRESETS[0];
    paramsByGen[initialPreset.generator] = {
      ...paramsByGen[initialPreset.generator],
      ...initialPreset.params,
    };

    this.state = {
      generatorId: initialPreset.generator,
      seed: initialPreset.seed,
      seedHistory: [initialPreset.seed],
      historyIndex: 0,
      aspectId: '4:5',
      customWidth: 1080,
      customHeight: 1350,
      paletteId: initialPreset.palette,
      invert: Boolean(initialPreset.invert),
      previewContext: 'solo',
      wireframe: false,
      customPhotoUrl: null,
      customPhotoDataUrl: null,
      customPhotoName: null,
      pngScale: 2,
      activePresetId: initialPreset.id,
      lastPresetId: initialPreset.id,
      presetModified: false,
      openSections: {
        density: true,
        engine: true,
        compositor: Boolean(initialPreset.compositor?.enabled),
        post: false,
        ink: true,
        format: true,
      },
      density: { ...DEFAULT_DENSITY_FIELD, ...(initialPreset.density ?? {}) },
      customDensityMap: null,
      paramsByGen,
      distortion: { ...DEFAULT_DISTORTION, ...initialPreset.distortion },
      compositor: { ...DEFAULT_COMPOSITOR, ...(initialPreset.compositor ?? {}) },
    };

    // Restore shared URL state if present (#s=... or multi-param #s=...&bench=...)
    const hashParams = parseBenchHashParams(window.location.hash);
    const shared = hashParams.s
      ? decodeStateFromHash(`#s=${hashParams.s}`)
      : decodeStateFromHash(window.location.hash);
    if (shared) {
      this.applyPayloadToState(shared);
    }

    // Restore persisted UI theme via brutalbench (with cross-tab live sync)
    this.theme = getBenchTheme();
    this.applyTheme(this.theme, false);

    this.mountShell();
    this.rebuildDensityControls();
    this.rebuildGeneratorControls();
    this.rebuildCompositorControls();
    this.rebuildDistortionControls();
    this.syncToolbarStates();
    this.installCommands();
    this.renderTexture();
    requestAnimationFrame(() => this.fitViewport());

    initBenchTheme((synced) => {
      if (synced !== this.theme) {
        this.applyTheme(synced, false);
      }
    });
    subscribeBenchPalettes(() => {
      this.rebuildPaletteGrid();
      this.syncToolbarStates();
      this.refreshSvgOnly();
    });
    void this.initBenchHandoff();
  }

  private applyPayloadToState(payload: ShareableStatePayload): void {
    const gen = GENERATOR_MAP[payload.g];
    this.state.generatorId = payload.g;
    this.state.seed = payload.s;
    this.state.seedHistory = [payload.s];
    this.state.historyIndex = 0;
    this.state.aspectId =
      payload.a === 'custom' || ASPECT_RATIOS.some((a) => a.id === payload.a) ? payload.a : '4:5';
    if (payload.cw) this.state.customWidth = payload.cw;
    if (payload.ch) this.state.customHeight = payload.ch;
    this.state.paletteId =
      getAllBenchPalettes().some((p) => p.id === payload.p) || payload.p.startsWith('pal-')
        ? payload.p
        : 'paper-ink';
    this.state.invert = Boolean(payload.i);
    this.state.activePresetId = null;
    this.state.lastPresetId = null;
    this.state.presetModified = false;
    this.state.density = { ...DEFAULT_DENSITY_FIELD, ...(payload.density ?? {}) };
    if (this.state.density.mode === 'custom-image' && !this.state.customDensityMap) {
      this.state.density.mode = 'cloudy-wash';
    }
    this.state.paramsByGen[payload.g] = {
      ...getDefaultParams(gen),
      ...payload.params,
    };
    this.state.distortion = { ...DEFAULT_DISTORTION, ...(payload.dist ?? {}) };
    this.state.compositor = { ...DEFAULT_COMPOSITOR, ...(payload.comp ?? {}) };
    if (this.state.compositor.enabled) {
      this.state.openSections.compositor = true;
    }
  }

  private mountShell(): void {
    const brandLockup = getBenchBrandLockup('mimeographist');
    this.root.innerHTML = `
      <div class="studio">
        <header class="topbar">
          <div class="brand" id="brand-launcher">
            ${brandLockup?.mascot ?? ''}
            ${brandLockup?.wordmark ?? ''}
          </div>
          <nav class="mode-tabs" id="mode-tabs">
            ${GENERATORS.map(
              (g) => `
              <button class="mode-tab" data-gen="${g.id}">
                <span class="code">${g.code}</span>
                <span>${g.shortName}</span>
              </button>`
            ).join('')}
          </nav>
          <div class="export-actions">
            <button class="btn" id="btn-share" title="Copy shareable URL with exact seed & parameters">SHARE</button>
            <button class="btn" id="btn-copy-svg" title="Copy raw SVG markup (C)">COPY</button>
            <button class="btn btn-primary" id="btn-dl-svg" title="Download scalable vector SVG">EXPORT .SVG</button>
            <div class="png-split">
              <button class="btn" id="btn-dl-png" title="Download high-res raster PNG">.PNG</button>
              <button class="btn btn-dpi" id="btn-png-scale" title="Cycle PNG export resolution (1× 72 DPI / 2× 150 DPI / 4× 300 DPI)">2×</button>
            </div>
            <button class="btn" id="btn-open-pack" title="Batch export a ZIP pack of multiple randomized textures">ZIP</button>
          </div>
        </header>

        <main class="workspace">
          <section class="stage-column">
            <div class="stage-toolbar" id="stage-toolbar">
              <div class="stage-toolbar-left">
                <div class="preset-picker" id="preset-picker">
                  <button type="button" class="preset-step-btn" id="btn-preset-prev" title="Previous preset">‹</button>
                  <button
                    type="button"
                    class="preset-trigger"
                    id="btn-preset-trigger"
                    aria-haspopup="listbox"
                    aria-expanded="false"
                    title="Browse presets grouped by engine"
                  >
                    <span class="preset-dot" id="preset-trigger-dot"></span>
                    <span class="preset-trigger-name" id="preset-trigger-name">COPIER 82</span>
                    <span class="preset-trigger-mod" id="preset-trigger-mod" title="Modified from preset"></span>
                    <span class="preset-trigger-caret">▾</span>
                  </button>
                  <button type="button" class="preset-step-btn" id="btn-preset-next" title="Next preset">›</button>
                  <button type="button" class="preset-factory-btn" id="btn-preset-factory" title="Restore factory preset" disabled>↺</button>

                  <div class="preset-menu" id="preset-menu" role="listbox">
                    ${GENERATORS.map((g) => {
                      const groupPresets = PRESETS.filter((p) => p.generator === g.id);
                      if (groupPresets.length === 0) return '';
                      return `
                        <div class="preset-group">
                          <div class="preset-group-head"><span>${g.code}</span><span>${g.shortName}</span></div>
                          ${groupPresets
                            .map((p) => {
                              const pal = PALETTES.find((x) => x.id === p.palette) ?? PALETTES[0];
                              return `<button type="button" class="preset-btn preset-item" data-preset="${p.id}" title="${g.code} ${g.shortName} · ${pal.name}">
                                <span class="preset-dot ${pal.bg === null ? 'alpha' : ''}" style="--p-bg:${pal.bg ?? '#222'};--p-fg:${pal.previewFg}"></span>
                                <span class="preset-item-name">${p.name}</span>
                                <span class="preset-item-pal">${pal.name.split(' / ')[0]}</span>
                                <span class="preset-mod-star" title="Modified from preset"></span>
                              </button>`;
                            })
                            .join('')}
                        </div>`;
                    }).join('')}
                  </div>
                </div>

                <div class="stage-dim-badge">
                  <strong id="badge-mode" style="display:none"></strong>
                  <span id="badge-dim">880×1100</span>
                </div>
              </div>

              <div class="stage-toolbar-right">
                <div class="viewport-preview-switch" id="preview-switch" title="Preview mode (P) — custom PHOTO uploads are included in exports">
                  <button class="preview-btn active" data-preview="solo">SOLO</button>
                  <button class="preview-btn" data-preview="over-type">TYPE</button>
                  <button class="preview-btn" data-preview="over-photo">PHOTO</button>
                  <button class="photo-upload-btn" id="btn-upload-photo" title="Upload your own image for the PHOTO preview (or drop it on the canvas)">IMG ↑</button>
                  <button class="photo-upload-btn" id="btn-reset-photo" title="Remove your image, back to the built-in backdrop" disabled>×</button>
                  <input type="file" id="photo-file-input" accept="image/*" style="display:none" />
                </div>
                <span id="bench-sendto-slot"></span>
                <button class="wire-btn" id="btn-wireframe" title="Toggle SVG vector wireframe (W)">
                  <span class="wire-dot"></span>
                  <span>WIRE</span>
                </button>
                <button class="theme-btn" id="btn-theme" title="Toggle Darkroom / Paper Light UI">
                  <span class="theme-glyph">◐</span>
                  <span class="theme-label">LIGHT</span>
                </button>
              </div>
            </div>

            <div class="viewport" id="viewport">
              <div class="artboard-stage-wrap" id="stage-wrap">
                <span class="reg-mark tl"></span>
                <span class="reg-mark tr"></span>
                <span class="reg-mark bl"></span>
                <span class="reg-mark br"></span>
                <div class="artboard-frame" id="artboard">
                  <div class="artboard-live" id="artboard-live"></div>
                  <canvas class="artboard-copy-canvas" id="artboard-copy-canvas" aria-hidden="true"></canvas>
                </div>
              </div>
              <div class="viewport-zoom-controls">
                <button class="zoom-btn" id="zoom-out" title="Zoom out">−</button>
                <button class="zoom-btn" id="zoom-fit" title="Fit to viewport (0)">FIT</button>
                <button class="zoom-btn" id="zoom-in" title="Zoom in">+</button>
                <button class="zoom-btn" id="zoom-readout" title="Reset to 100%">100%</button>
              </div>
            </div>

            <footer class="hud-bar">
              <div class="seed-cluster">
                <span class="seed-label">SEED</span>
                <input class="seed-input" id="seed-input" type="text" spellcheck="false" />
                <button class="hud-btn" id="btn-seed-prev" title="Previous seed (←)">←</button>
                <button class="hud-btn" id="btn-seed-next" title="Next seed (→)">→</button>
                <button class="hud-btn accent" id="btn-randomize" title="Generate new random seed (Space)">
                  RANDOMIZE
                </button>
              </div>
              <div class="stats-cluster">
                <div class="stat-cell">PATHS <strong id="stat-paths">0</strong></div>
                <div class="stat-cell">VERTS <strong id="stat-verts">0</strong></div>
                <div class="stat-cell">SVG <strong id="stat-size">0 KB</strong></div>
                <div class="stat-cell">GEN <strong id="stat-time">0 ms</strong></div>
                <button class="hud-btn help-btn" id="btn-shortcuts" title="All keys (?) · command palette (ctrl/⌘+K)">?</button>
              </div>
            </footer>
          </section>

          <aside class="inspector">
            <div class="section" data-section="engine">
              <div class="section-head" data-toggle-section="engine">
                <div class="section-head-left">
                  <span class="section-chevron">−</span>
                  <span class="section-title" id="gen-section-title">01 PHOTOCOPY</span>
                  <span class="section-badge" id="badge-sec-engine"></span>
                </div>
                <div class="head-actions">
                  <button class="micro-btn" id="btn-shuffle-gen" title="Randomize engine sliders & exposure (R)">SHUFFLE</button>
                  <button class="micro-btn" id="btn-reset-gen">RESET</button>
                </div>
              </div>
              <div class="section-body">
                <div class="controls-stack" id="gen-controls"></div>
              </div>
            </div>

            <div class="section" data-section="density">
              <div class="section-head" data-toggle-section="density">
                <div class="section-head-left">
                  <span class="section-chevron">−</span>
                  <span class="section-title">EXPOSURE</span>
                  <span class="section-badge" id="badge-sec-density"></span>
                </div>
                <div class="head-actions">
                  <button class="micro-btn" id="btn-upload-mask" title="Drive density from your own PNG, JPG, or SVG">MASK ↑</button>
                  <button class="micro-btn" id="btn-clear-mask" title="Remove uploaded density mask" disabled>CLEAR</button>
                </div>
              </div>
              <div class="section-body">
                <input type="file" id="mask-file-input" accept="image/*,.svg" style="display:none" />
                <p class="section-sub" id="mask-status" style="display:none"></p>
                <div class="controls-stack" id="density-controls"></div>
              </div>
            </div>

            <div class="section" data-section="compositor">
              <div class="section-head" data-toggle-section="compositor">
                <div class="section-head-left">
                  <span class="section-chevron">−</span>
                  <span class="section-title">LAYER 02</span>
                  <span class="section-badge" id="badge-sec-compositor"></span>
                </div>
                <div class="head-actions">
                  <button class="micro-btn" id="btn-reset-comp">RESET</button>
                </div>
              </div>
              <div class="section-body">
                <div class="controls-stack" id="comp-controls"></div>
              </div>
            </div>

            <div class="section" data-section="post">
              <div class="section-head" data-toggle-section="post">
                <div class="section-head-left">
                  <span class="section-chevron">−</span>
                  <span class="section-title">POST</span>
                  <span class="section-badge" id="badge-sec-post"></span>
                </div>
                <div class="head-actions">
                  <button class="micro-btn" id="btn-reset-distort">RESET</button>
                </div>
              </div>
              <div class="section-body">
                <div class="compat-notice" id="compat-notice" style="display:none">
                  <span>Alpha knockouts require <strong>ALPHA MASK</strong> (or solid paper).</span>
                  <button class="micro-btn" id="btn-switch-alpha-mask">USE ALPHA MASK</button>
                </div>
                <div class="controls-stack" id="distort-controls"></div>
              </div>
            </div>

            <div class="section" data-section="ink">
              <div class="section-head" data-toggle-section="ink">
                <div class="section-head-left">
                  <span class="section-chevron">−</span>
                  <span class="section-title">PAPER & INK</span>
                  <span class="section-badge" id="badge-sec-ink"></span>
                </div>
                <div class="head-actions">
                  <button class="micro-btn" id="btn-invert" title="Invert paper & ink (I)">INV</button>
                </div>
              </div>
              <div class="section-body">
                <div class="palette-grid" id="palette-grid">
                  ${PALETTES.map(
                    (pal) => `
                    <button class="swatch-btn" data-palette="${pal.id}">
                      <span
                        class="swatch-chip ${pal.bg === null ? 'alpha' : ''}"
                        style="background:${pal.bg ?? 'transparent'};--chip-fg:${pal.previewFg}"
                      ></span>
                      <span>${pal.name.split(' / ')[0]}</span>
                    </button>`
                  ).join('')}
                </div>
              </div>
            </div>

            <div class="section" data-section="format">
              <div class="section-head" data-toggle-section="format">
                <div class="section-head-left">
                  <span class="section-chevron">−</span>
                  <span class="section-title">FORMAT & OUTPUT</span>
                  <span class="section-badge" id="badge-sec-format"></span>
                </div>
                <div class="head-actions">
                  <button class="micro-btn" id="btn-save-json" title="Export current settings as JSON preset">JSON ↓</button>
                  <button class="micro-btn" id="btn-load-json" title="Load JSON preset file">LOAD ↑</button>
                </div>
              </div>
              <div class="section-body">
                <input type="file" id="json-file-input" accept=".json,application/json" style="display:none" />
                <div class="seg-row aspect-six" id="aspect-row">
                  ${ASPECT_RATIOS.map((a) => {
                    const short =
                      a.id === 'LETTER'
                        ? 'LTR'
                        : a.id.replace('x', '×');
                    return `<button class="seg-btn" data-aspect="${a.id}" title="${a.printNote ? `${a.label} (${a.printNote})` : a.label}">${short}</button>`;
                  }).join('')}
                  <button class="seg-btn" data-aspect="custom" title="Custom W × H dimensions">W×H</button>
                </div>
                <div class="custom-dim-row" id="custom-dim-row">
                  <label class="dim-field"><span>W</span><input type="number" id="custom-w" min="320" max="2400" step="10" value="1080" /></label>
                  <span class="dim-x">×</span>
                  <label class="dim-field"><span>H</span><input type="number" id="custom-h" min="320" max="2400" step="10" value="1350" /></label>
                  <span class="dim-unit">PX</span>
                </div>

              </div>
            </div>

            <div class="colophon-foot">
              <div>MIT CODE · CC0 OUTPUTS</div>
            </div>
          </aside>
        </main>

        <!-- BATCH PACK EXPORT MODAL -->
        <div class="modal-backdrop" id="pack-modal" style="display:none">
          <div class="modal-card">
            <div class="modal-head">
              <span class="modal-title">BATCH PACK // .ZIP</span>
              <button class="micro-btn" id="btn-close-pack">ESC</button>
            </div>
            <div class="modal-body">
              <p class="section-sub" style="margin:0 0 14px;">
                Randomized variations using active settings (<code>manifest.json</code> + CC0 license).
              </p>
              <div class="controls-stack">
                <div class="control-row">
                  <div class="control-head">
                    <span class="control-label">TEXTURE COUNT</span>
                  </div>
                  <div class="seg-row" id="pack-count-row" style="grid-template-columns:repeat(4,1fr);margin:0;">
                    <button class="seg-btn" data-pack-count="6">6×</button>
                    <button class="seg-btn active" data-pack-count="12">12×</button>
                    <button class="seg-btn" data-pack-count="24">24×</button>
                    <button class="seg-btn" data-pack-count="36">36×</button>
                  </div>
                </div>
                <div class="control-row">
                  <div class="control-head">
                    <span class="control-label">INCLUDED FORMATS</span>
                  </div>
                  <div class="seg-row" id="pack-format-row" style="grid-template-columns:repeat(3,1fr);margin:0;">
                    <button class="seg-btn active" data-pack-fmt="svg">SVG ONLY</button>
                    <button class="seg-btn" data-pack-fmt="png">PNG 2×</button>
                    <button class="seg-btn" data-pack-fmt="both">SVG + PNG</button>
                  </div>
                </div>
              </div>
              <div class="pack-progress-wrap">
                <div class="pack-progress-track">
                  <div class="pack-progress-bar" id="pack-progress-bar"></div>
                </div>
                <div class="pack-status" id="pack-status">READY TO GENERATE 12 TEXTURES</div>
              </div>
            </div>
            <div class="modal-foot">
              <button class="btn btn-primary" id="btn-start-pack" style="width:100%;height:38px;">
                GENERATE & DOWNLOAD PACK .ZIP
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    const brandEl = this.root.querySelector<HTMLElement>('#brand-launcher');
    if (brandEl) {
      mountBrandSwitcher(brandEl, { currentApp: 'mimeographist' });
    }

    this.stageWrapEl = this.q('#stage-wrap');
    this.artboardEl = this.q('#artboard');
    this.artboardLiveEl = this.q('#artboard-live');
    this.copyCanvasEl = this.q('#artboard-copy-canvas') as HTMLCanvasElement;
    this.viewportEl = this.q('#viewport');
    this.customDimRowEl = this.q('#custom-dim-row');
    this.customWInputEl = this.q('#custom-w') as HTMLInputElement;
    this.customHInputEl = this.q('#custom-h') as HTMLInputElement;
    this.inspectorDensityControlsEl = this.q('#density-controls');
    this.inspectorGenControlsEl = this.q('#gen-controls');
    this.inspectorCompControlsEl = this.q('#comp-controls');
    this.inspectorDistortControlsEl = this.q('#distort-controls');
    this.maskStatusEl = this.q('#mask-status');
    this.maskClearBtn = this.q('#btn-clear-mask') as HTMLButtonElement;
    this.maskFileInputEl = this.q('#mask-file-input') as HTMLInputElement;
    this.photoFileInputEl = this.q('#photo-file-input') as HTMLInputElement;
    this.photoUploadBtn = this.q('#btn-upload-photo') as HTMLButtonElement;
    this.photoResetBtn = this.q('#btn-reset-photo') as HTMLButtonElement;
    this.wireBtnEl = this.q('#btn-wireframe') as HTMLButtonElement;
    this.pngScaleBtnEl = this.q('#btn-png-scale') as HTMLButtonElement;
    this.shortcutsBtnEl = this.q('#btn-shortcuts') as HTMLButtonElement;
    this.presetPickerEl = this.q('#preset-picker');
    this.presetTriggerBtn = this.q('#btn-preset-trigger') as HTMLButtonElement;
    this.presetTriggerDotEl = this.q('#preset-trigger-dot');
    this.presetTriggerNameEl = this.q('#preset-trigger-name');
    this.presetTriggerModEl = this.q('#preset-trigger-mod');
    this.presetFactoryBtn = this.q('#btn-preset-factory') as HTMLButtonElement;
    this.presetMenuEl = this.q('#preset-menu');
    this.themeBtnEl = this.q('#btn-theme') as HTMLButtonElement;
    this.compatNoticeEl = this.q('#compat-notice');
    this.packPngBtnEl = this.q('[data-pack-fmt="png"]') as HTMLButtonElement;
    this.seedInputEl = this.q('#seed-input') as HTMLInputElement;
    this.jsonFileInputEl = this.q('#json-file-input') as HTMLInputElement;
    this.statsPathsEl = this.q('#stat-paths');
    this.statsVertsEl = this.q('#stat-verts');
    this.statsSizeEl = this.q('#stat-size');
    this.statsTimeEl = this.q('#stat-time');
    this.badgeModeEl = this.q('#badge-mode');
    this.badgeDimEl = this.q('#badge-dim');
    this.zoomReadoutEl = this.q('#zoom-readout');
    this.prevSeedBtn = this.q('#btn-seed-prev') as HTMLButtonElement;
    this.nextSeedBtn = this.q('#btn-seed-next') as HTMLButtonElement;
    this.packModalEl = this.q('#pack-modal');
    this.packProgressBarEl = this.q('#pack-progress-bar');
    this.packStatusEl = this.q('#pack-status');
    this.packStartBtn = this.q('#btn-start-pack') as HTMLButtonElement;

    this.bindUiEvents();
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`Missing element ${sel}`);
    return el;
  }

  private bindUiEvents(): void {
    // Mode tabs
    this.root.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.gen as GeneratorId;
        this.switchGenerator(id);
      });
    });

    // Docked preset switcher (dropdown + ‹ / › stepping + ↺ factory reset)
    let releasePresetEscape: (() => void) | null = null;
    const setPresetMenuOpen = (open: boolean) => {
      this.presetMenuEl.classList.toggle('open', open);
      this.presetTriggerBtn.classList.toggle('open', open);
      this.presetTriggerBtn.setAttribute('aria-expanded', String(open));
      releasePresetEscape?.();
      releasePresetEscape = open ? pushBenchEscape(() => setPresetMenuOpen(false)) : null;
    };

    this.presetTriggerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setPresetMenuOpen(!this.presetMenuEl.classList.contains('open'));
    });

    const stepPreset = (delta: number) => {
      const currentId = this.state.activePresetId ?? this.state.lastPresetId;
      const curIdx = currentId ? PRESETS.findIndex((p) => p.id === currentId) : -1;
      const nextIdx =
        curIdx < 0
          ? delta > 0
            ? 0
            : PRESETS.length - 1
          : (curIdx + delta + PRESETS.length) % PRESETS.length;
      this.applyPreset(PRESETS[nextIdx], false);
    };

    this.q('#btn-preset-prev').addEventListener('click', () => {
      setPresetMenuOpen(false);
      stepPreset(-1);
    });
    this.q('#btn-preset-next').addEventListener('click', () => {
      setPresetMenuOpen(false);
      stepPreset(1);
    });
    this.presetFactoryBtn.addEventListener('click', () => {
      const id = this.state.lastPresetId ?? this.state.activePresetId;
      const preset = id ? PRESETS.find((p) => p.id === id) : undefined;
      if (preset) this.applyPreset(preset, true);
    });

    this.root.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const preset = PRESETS.find((p) => p.id === btn.dataset.preset);
        if (preset) {
          this.applyPreset(preset, e.shiftKey);
          setPresetMenuOpen(false);
        }
      });
      btn.addEventListener('dblclick', () => {
        const preset = PRESETS.find((p) => p.id === btn.dataset.preset);
        if (preset) {
          this.applyPreset(preset, true);
          setPresetMenuOpen(false);
        }
      });
    });

    document.addEventListener('click', (e) => {
      if (
        this.presetMenuEl.classList.contains('open') &&
        !this.presetPickerEl.contains(e.target as Node)
      ) {
        setPresetMenuOpen(false);
      }
    });

    // Capability-driven Send-To menu across all accepting BRUTALBENCH studios
    const sendToSlot = this.root.querySelector<HTMLElement>('#bench-sendto-slot');
    if (sendToSlot) {
      sendToSlot.replaceWith(
        createBenchSendToMenu({
          currentApp: 'mimeographist',
          kind: 'plate-image',
          label: 'SEND TO ▾',
          buttonClassName: 'bench-handoff-btn',
          onSelectTarget: (targetApp) => this.sendTextureToStudio(targetApp),
        })
      );
    }

    // Darkroom / Warm Archival Paper Light theme toggle
    this.themeBtnEl.addEventListener('click', () => {
      this.applyTheme(this.theme === 'dark' ? 'light' : 'dark', true);
    });

    // Preview context switcher (SOLO | OVER TYPE | OVER PHOTO) + Custom photo upload & Wireframe [W]
    this.root.querySelectorAll<HTMLButtonElement>('.preview-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.previewContext = btn.dataset.preview as PreviewContextId;
        this.syncToolbarStates();
        this.refreshSvgOnly();
      });
    });

    this.photoUploadBtn.addEventListener('click', () => this.photoFileInputEl.click());
    this.photoFileInputEl.addEventListener('change', () => {
      const file = this.photoFileInputEl.files?.[0];
      this.photoFileInputEl.value = '';
      if (file) this.handleCustomPhotoFile(file);
    });
    this.photoResetBtn.addEventListener('click', () => {
      if (this.state.customPhotoUrl) {
        URL.revokeObjectURL(this.state.customPhotoUrl);
      }
      this.state.customPhotoUrl = null;
      this.state.customPhotoDataUrl = null;
      this.state.customPhotoName = null;
      this.syncToolbarStates();
      this.refreshSvgOnly();
      this.showToast('RESTORED ARCHIVAL MONOLITHS BACKDROP');
    });

    this.wireBtnEl.addEventListener('click', () => {
      this.state.wireframe = !this.state.wireframe;
      this.syncToolbarStates();
      this.refreshSvgOnly();
    });

    // Collapsible sticky inspector accordions (ignore clicks on header action micro-buttons)
    this.root.querySelectorAll<HTMLElement>('[data-toggle-section]').forEach((head) => {
      head.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('.head-actions')) return;
        const secId = head.dataset.toggleSection as SectionId;
        this.state.openSections[secId] = !this.state.openSections[secId];
        this.syncAccordions();
      });
    });

    // ? button opens the shared bench key legend (same list as the ? key and ctrl/cmd+K)
    this.shortcutsBtnEl.addEventListener('click', () => this.benchCommands.registry.run('bench.legend'));

    // Drag-and-drop custom artwork directly onto the stage (shared bench scrim)
    attachDropzoneScrim(this.viewportEl, {
      title: 'DROP ARTWORK TO PREVIEW',
      subtitle: 'PNG / JPG / WEBP · SHOWN UNDER THE TEXTURE IN PHOTO MODE',
      onFiles: (files) => {
        const file = Array.from(files).find((f) => f.type.startsWith('image/'));
        if (file) this.handleCustomPhotoFile(file);
        else this.showToast('DROP AN IMAGE FILE (PNG / JPG / WEBP)', 'warn');
      },
    });

    // Aspect ratios & custom W × H inputs
    this.root.querySelectorAll<HTMLButtonElement>('#aspect-row .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.aspectId = btn.dataset.aspect as AspectRatioId;
        this.syncToolbarStates();
        this.renderTexture(true);
      });
    });

    const onCustomDimChange = () => {
      const w = Math.max(320, Math.min(2400, Math.round(Number(this.customWInputEl.value) || 1000)));
      const h = Math.max(320, Math.min(2400, Math.round(Number(this.customHInputEl.value) || 1000)));
      this.state.customWidth = w;
      this.state.customHeight = h;
      this.customWInputEl.value = String(w);
      this.customHInputEl.value = String(h);
      const cur = this.getActiveDimensions();
      if (this.state.aspectId !== 'custom' && cur.width === w && cur.height === h) return;
      this.state.aspectId = 'custom';
      this.syncToolbarStates();
      this.renderTexture(true);
    };
    this.customWInputEl.addEventListener('change', onCustomDimChange);
    this.customHInputEl.addEventListener('change', onCustomDimChange);

    // Palettes
    this.rebuildPaletteGrid();

    // Invert toggle
    this.q('#btn-invert').addEventListener('click', () => {
      this.state.invert = !this.state.invert;
      this.syncToolbarStates();
      this.refreshSvgOnly();
    });

    // Custom density mask upload/clear
    this.q('#btn-upload-mask').addEventListener('click', () => this.maskFileInputEl.click());
    this.maskFileInputEl.addEventListener('change', () => this.handleMaskUpload());
    this.maskClearBtn.addEventListener('click', () => {
      this.state.customDensityMap = null;
      this.workerClient.setCustomMask(null);
      if (this.state.density.mode === 'custom-image') {
        this.state.density.mode = 'cloudy-wash';
      }
      if (this.state.paramsByGen['bitmap-dither']?.surface === 'exposure-only') {
        this.state.paramsByGen['bitmap-dither'].surface = 'silk-folds';
      }
      this.rebuildDensityControls();
      this.rebuildGeneratorControls();
      this.syncSectionBadges();
      this.scheduleRender();
      this.showToast('CUSTOM DENSITY MASK CLEARED');
    });

    this.q('#btn-switch-alpha-mask').addEventListener('click', () => {
      this.state.distortion.exportCompat = 'standard';
      this.rebuildDistortionControls();
      this.syncToolbarStates();
      this.refreshSvgOnly();
      this.showToast('SWITCHED TO ALPHA MASK MODE');
    });

    // Share URL & JSON Save/Load
    this.q('#btn-share').addEventListener('click', () => this.shareStateUrl());
    this.q('#btn-save-json').addEventListener('click', () => this.exportJsonPreset());
    this.q('#btn-load-json').addEventListener('click', () => this.jsonFileInputEl.click());
    this.jsonFileInputEl.addEventListener('change', () => this.importJsonPreset());

    // Seed input & history
    this.seedInputEl.addEventListener('change', () => {
      const cleaned = this.seedInputEl.value.trim().toUpperCase() || randomSeedString();
      this.pushSeed(cleaned);
    });
    // Enter commits and Escape reverts; both drop focus so SPACE / arrows go back to seeds
    this.seedInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.seedInputEl.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.seedInputEl.value = this.state.seed;
        this.seedInputEl.blur();
      }
    });

    this.q('#btn-randomize').addEventListener('click', () => {
      this.pushSeed(randomSeedString());
    });

    this.prevSeedBtn.addEventListener('click', () => this.stepSeedHistory(-1));
    this.nextSeedBtn.addEventListener('click', () => this.stepSeedHistory(1));

    // Shuffle & Reset buttons
    this.q('#btn-shuffle-gen').addEventListener('click', () => {
      this.randomizeActiveEngineParams();
    });

    this.q('#btn-reset-gen').addEventListener('click', () => {
      const gen = GENERATOR_MAP[this.state.generatorId];
      this.state.paramsByGen[gen.id] = getDefaultParams(gen);
      this.markPresetModified();
      this.rebuildGeneratorControls();
      this.syncToolbarStates();
      this.scheduleRender();
    });

    this.q('#btn-reset-comp').addEventListener('click', () => {
      this.state.compositor = { ...DEFAULT_COMPOSITOR, enabled: false };
      this.markPresetModified();
      this.rebuildCompositorControls();
      this.rebuildDistortionControls();
      this.syncToolbarStates();
      this.scheduleRender();
    });

    this.q('#btn-reset-distort').addEventListener('click', () => {
      this.state.distortion = { ...DEFAULT_DISTORTION, grainOverlay: 0, knockoutDistress: 0 };
      this.markPresetModified();
      this.rebuildDistortionControls();
      this.syncToolbarStates();
      this.scheduleRender();
    });

    // Export buttons + compact DPI scale cycler (1× -> 2× -> 4×)
    this.q('#btn-copy-svg').addEventListener('click', () => this.copySvgToClipboard());
    this.q('#btn-dl-svg').addEventListener('click', () => this.downloadSvg());
    this.q('#btn-dl-png').addEventListener('click', () => this.downloadPng());

    const dpiSteps = [1, 2, 4];
    const dpiNotes: Record<number, string> = { 1: '72 DPI', 2: '150 DPI', 4: '300 DPI' };
    this.pngScaleBtnEl.addEventListener('click', () => {
      const idx = dpiSteps.indexOf(this.state.pngScale);
      const next = dpiSteps[(idx + 1) % dpiSteps.length];
      this.state.pngScale = next;
      this.syncToolbarStates();
      this.showToast(`PNG EXPORT SCALE: ${next}× (${dpiNotes[next]})`);
    });

    // Batch Pack Modal events
    let packCount = 12;
    let packFmt: 'svg' | 'png' | 'both' = 'svg';

    const updatePackPrompt = () => {
      const s = this.state.pngScale;
      this.packPngBtnEl.textContent = `PNG ${s}×`;
      const fmtLabel = packFmt === 'svg' ? 'SVG' : packFmt === 'png' ? `PNG ${s}×` : `SVG + PNG ${s}×`;
      this.packStatusEl.textContent = `READY TO GENERATE ${packCount} ${fmtLabel} TEXTURES`;
    };

    let releasePackEscape: (() => void) | null = null;
    const packEscape = () => {
      // ESC can't abort a running export; keep the modal on the escape stack until it finishes
      if (this.packRunning) releasePackEscape = pushBenchEscape(packEscape);
      else closePack();
    };

    this.q('#btn-open-pack').addEventListener('click', () => {
      this.packModalEl.style.display = 'flex';
      this.packProgressBarEl.style.width = '0%';
      updatePackPrompt();
      releasePackEscape?.();
      releasePackEscape = pushBenchEscape(packEscape);
    });

    const closePack = () => {
      if (this.packRunning) return;
      this.packModalEl.style.display = 'none';
      releasePackEscape?.();
      releasePackEscape = null;
    };

    this.q('#btn-close-pack').addEventListener('click', closePack);
    this.packModalEl.addEventListener('click', (e) => {
      if (e.target === this.packModalEl) closePack();
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pack-count]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.packRunning) return;
        packCount = Number(btn.dataset.packCount) || 12;
        this.root.querySelectorAll('[data-pack-count]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        updatePackPrompt();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-pack-fmt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.packRunning) return;
        packFmt = (btn.dataset.packFmt as 'svg' | 'png' | 'both') ?? 'svg';
        this.root.querySelectorAll('[data-pack-fmt]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        updatePackPrompt();
      });
    });

    this.packStartBtn.addEventListener('click', () => this.runBatchPackExport(packCount, packFmt));

    // Viewport pan & zoom: shared bench controller (scroll pans, ctrl/cmd+scroll and
    // pinch zoom around the cursor, left/space/middle-drag pans).
    this.viewport = createViewportController({
      stageEl: this.viewportEl,
      surfaceEl: this.stageWrapEl,
      getDocSize: () =>
        this.currentDoc
          ? { width: this.currentDoc.width, height: this.currentDoc.height }
          : this.getActiveDimensions(),
      padding: 32,
      // The artboard has no left-click tools of its own, so left-drag pans from anywhere
      panOnLeftDrag: 'anywhere',
      onChange: (vs) => {
        this.zoomReadoutEl.textContent = `${Math.round(vs.zoom * 100)}%`;
      },
      canStartPan: (ev) => !(ev.target as HTMLElement).closest('.viewport-zoom-controls'),
    });
    this.q('#zoom-in').addEventListener('click', () => this.viewport.zoomBy(1.25));
    this.q('#zoom-out').addEventListener('click', () => this.viewport.zoomBy(1 / 1.25));
    this.q('#zoom-fit').addEventListener('click', () => this.fitViewport());
    this.q('#zoom-readout').addEventListener('click', () => this.viewport.setZoom(1));

    window.addEventListener('resize', () => this.fitViewport());
  }

  private handleCustomPhotoFile(file: File): void {
    if (this.state.customPhotoUrl) {
      URL.revokeObjectURL(this.state.customPhotoUrl);
    }
    const objUrl = URL.createObjectURL(file);
    this.state.customPhotoUrl = objUrl;
    this.state.customPhotoDataUrl = null;
    this.state.customPhotoName = file.name;
    this.state.previewContext = 'over-photo';
    this.syncToolbarStates();
    this.refreshSvgOnly();
    this.showToast(`LOADED IMAGE: ${file.name.toUpperCase()} (INCLUDED IN EXPORTS)`);

    fileToDataUrl(file)
      .then((dataUrl) => {
        if (this.state.customPhotoUrl === objUrl) {
          this.state.customPhotoDataUrl = dataUrl;
        }
      })
      .catch(() => {
        // Fallback: PNG exports still work via object URL
      });
  }

  private async handleMaskUpload(): Promise<void> {
    const file = this.maskFileInputEl.files?.[0];
    this.maskFileInputEl.value = '';
    if (!file) return;
    try {
      const map = await loadImageToDensityMap(file);
      this.state.customDensityMap = map;
      this.workerClient.setCustomMask(map);
      this.state.density.mode = 'custom-image';
      this.state.density.strength = 95;
      this.state.paramsByGen['bitmap-dither'].surface = 'exposure-only';
      this.markPresetModified();
      this.rebuildDensityControls();
      this.rebuildGeneratorControls();
      this.syncToolbarStates();
      this.scheduleRender();
      this.showToast(`LOADED DENSITY MASK: ${file.name.toUpperCase()}`);
    } catch {
      this.showToast('COULD NOT READ IMAGE/SVG MASK', 'warn');
    }
  }

  /**
   * Every hotkey and toolbar action goes through the shared bench registry, so the
   * keys, the ctrl/cmd+K palette and the ? legend always agree.
   */
  private installCommands(): void {
    this.benchCommands = installBenchCommands({
      currentApp: 'mimeographist',
      onThemeChange: () => this.applyTheme(getBenchTheme(), false),
    });
    const idle = () => this.packModalEl.style.display === 'none';
    const click = (sel: string) => () => (this.q(sel) as HTMLButtonElement).click();

    const cmds: BenchCommand[] = [
      ...GENERATORS.map((g, i): BenchCommand => ({
        id: `mimeo.gen.${g.id}`,
        label: `ENGINE ${g.code} ${g.shortName}`,
        group: 'ENGINE',
        kbd: BENCH_GENERATOR_KBD[i],
        aliases: [g.name, 'generator', 'engine'],
        when: idle,
        run: () => this.switchGenerator(g.id),
      })),
      {
        id: 'mimeo.seed.random',
        label: 'NEW RANDOM SEED',
        group: 'SEED',
        kbd: 'space',
        aliases: ['randomize', 'reroll'],
        when: idle,
        // The SPACE key path is handled in bindSpaceTap (tap = reroll, hold = pan)
        run: (ev) => {
          if (!ev) this.pushSeed(randomSeedString());
        },
      },
      {
        id: 'mimeo.seed.prev',
        label: 'PREVIOUS SEED',
        group: 'SEED',
        kbd: 'arrowleft,[',
        when: idle,
        run: () => this.stepSeedHistory(-1),
      },
      {
        id: 'mimeo.seed.next',
        label: 'NEXT SEED (ROLLS NEW AT THE END)',
        group: 'SEED',
        kbd: 'arrowright,]',
        when: idle,
        run: () => {
          if (this.state.historyIndex < this.state.seedHistory.length - 1) this.stepSeedHistory(1);
          else this.pushSeed(randomSeedString());
        },
      },
      {
        id: 'mimeo.shuffle',
        label: 'SHUFFLE ENGINE SLIDERS',
        group: 'ENGINE',
        kbd: 'r',
        aliases: ['randomize params'],
        when: idle,
        run: () => this.randomizeActiveEngineParams(),
      },
      { id: 'mimeo.reset.engine', label: 'RESET ENGINE SLIDERS', group: 'ENGINE', run: click('#btn-reset-gen') },
      { id: 'mimeo.reset.layer2', label: 'RESET LAYER 02', group: 'ENGINE', run: click('#btn-reset-comp') },
      { id: 'mimeo.reset.post', label: 'RESET POST', group: 'ENGINE', run: click('#btn-reset-distort') },
      {
        id: 'mimeo.invert',
        label: 'INVERT PAPER & INK',
        group: 'INK',
        kbd: 'i',
        when: idle,
        run: click('#btn-invert'),
      },
      { id: 'mimeo.mask', label: 'UPLOAD DENSITY MASK…', group: 'INK', aliases: ['exposure', 'image'], run: click('#btn-upload-mask') },
      {
        id: 'mimeo.preview.cycle',
        label: 'CYCLE PREVIEW (SOLO / TYPE / PHOTO)',
        group: 'VIEW',
        kbd: 'p',
        when: idle,
        run: () => {
          const order: PreviewContextId[] = ['solo', 'over-type', 'over-photo'];
          this.state.previewContext = order[(order.indexOf(this.state.previewContext) + 1) % order.length];
          this.syncToolbarStates();
          this.refreshSvgOnly();
        },
      },
      { id: 'mimeo.preview.photo', label: 'UPLOAD PREVIEW PHOTO…', group: 'VIEW', aliases: ['backdrop', 'image'], run: click('#btn-upload-photo') },
      { id: 'mimeo.wire', label: 'TOGGLE VECTOR WIREFRAME', group: 'VIEW', kbd: 'w', when: idle, run: click('#btn-wireframe') },
      { id: 'mimeo.fit', label: 'FIT CANVAS', group: 'VIEW', kbd: '0', when: idle, run: () => this.fitViewport() },
      { id: 'mimeo.zoom.100', label: 'ZOOM TO 100%', group: 'VIEW', run: () => this.viewport.setZoom(1) },
      { id: 'mimeo.copy', label: 'COPY SVG MARKUP', group: 'OUTPUT', kbd: 'c', when: idle, run: () => void this.copySvgToClipboard() },
      { id: 'mimeo.export.svg', label: 'EXPORT .SVG', group: 'OUTPUT', aliases: ['download', 'save'], run: click('#btn-dl-svg') },
      { id: 'mimeo.export.png', label: 'EXPORT .PNG', group: 'OUTPUT', aliases: ['download', 'save', 'raster'], run: click('#btn-dl-png') },
      { id: 'mimeo.export.scale', label: 'CYCLE PNG SCALE (1× / 2× / 4×)', group: 'OUTPUT', aliases: ['dpi'], run: click('#btn-png-scale') },
      { id: 'mimeo.export.zip', label: 'BATCH PACK .ZIP…', group: 'OUTPUT', aliases: ['batch', 'download'], run: click('#btn-open-pack') },
      { id: 'mimeo.share', label: 'COPY SHARE LINK', group: 'OUTPUT', aliases: ['url', 'link'], run: click('#btn-share') },
      { id: 'mimeo.json.save', label: 'SAVE SETTINGS .JSON', group: 'OUTPUT', aliases: ['preset'], run: click('#btn-save-json') },
      { id: 'mimeo.json.load', label: 'LOAD SETTINGS .JSON…', group: 'OUTPUT', aliases: ['preset', 'open'], run: click('#btn-load-json') },
      ...getAcceptingBenchApps('plate-image', 'mimeographist').map(
        (app): BenchCommand => ({
          id: `mimeo.send.${app.id}`,
          label: `SEND TEXTURE TO ${app.name.toUpperCase()}`,
          group: 'SEND',
          aliases: ['handoff', 'transfer'],
          run: () => this.sendTextureToStudio(app.id),
        })
      ),
      ...PRESETS.map(
        (p): BenchCommand => ({
          id: `mimeo.preset.${p.id}`,
          label: `PRESET ${p.name}`,
          group: 'PRESET',
          aliases: [GENERATOR_MAP[p.generator].shortName],
          run: () => this.applyPreset(p, false),
        })
      ),
    ];
    this.benchCommands.registry.register(cmds);
    this.bindSpaceTap();
  }

  /**
   * SPACE is shared with the bench viewport: hold + drag pans the stage, a plain tap
   * rolls a new seed. The reroll waits for keyup so a pan never also changes the seed.
   */
  private bindSpaceTap(): void {
    let armed = false;
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || e.repeat) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target) || isKeyOwnedByFocusedControl(e)) return;
      if (this.packModalEl.style.display !== 'none') return;
      armed = true;
    });
    this.viewportEl.addEventListener('pointerdown', () => {
      armed = false;
    });
    window.addEventListener('blur', () => {
      armed = false;
    });
    window.addEventListener('keyup', (e) => {
      if (e.code !== 'Space' || !armed) return;
      armed = false;
      this.pushSeed(randomSeedString());
    });
  }

  private saveActivePresetSnapshot(): void {
    const id = this.state.lastPresetId;
    if (!id || !this.state.presetModified) return;
    this.presetSnapshots.set(id, {
      generatorId: this.state.generatorId,
      seed: this.state.seed,
      paletteId: this.state.paletteId,
      invert: this.state.invert,
      density: { ...this.state.density },
      params: { ...this.state.paramsByGen[this.state.generatorId] },
      distortion: { ...this.state.distortion },
      compositor: { ...this.state.compositor },
    });
  }

  private markPresetModified(): void {
    if (this.state.activePresetId) {
      this.state.lastPresetId = this.state.activePresetId;
      this.state.activePresetId = null;
      this.state.presetModified = true;
    } else if (this.state.lastPresetId) {
      this.state.presetModified = true;
    }
    this.saveActivePresetSnapshot();
  }

  private randomizeActiveEngineParams(): void {
    const gen = GENERATOR_MAP[this.state.generatorId];
    const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
    const rInt = (lo: number, hi: number, step = 1) => {
      const steps = Math.floor((hi - lo) / step);
      return lo + Math.floor(Math.random() * (steps + 1)) * step;
    };
    const rFloat = (lo: number, hi: number, step = 0.1) => {
      const steps = Math.floor((hi - lo) / step);
      return Number((lo + Math.floor(Math.random() * (steps + 1)) * step).toFixed(2));
    };

    // Smartly shuffle Exposure Field (keep custom mask if loaded)
    const expModes: DensityFieldId[] = [
      'cloudy-wash',
      'copier-border',
      'linear-fade',
      'diagonal-sweep',
      'radial-burn',
    ];
    if (this.state.density.mode !== 'custom-image') {
      this.state.density.mode = pick(expModes);
    }
    this.state.density.strength = rInt(44, 92);
    this.state.density.scale = rFloat(1.1, 3.6, 0.1);
    this.state.density.angle = rInt(0, 355, 5);
    this.state.density.invertField = Math.random() < 0.22;

    // Smartly shuffle engine parameters within musical, high-craft sweet spots
    const next: ParamValues = { ...this.state.paramsByGen[gen.id] };
    if (gen.id === 'photocopy') {
      const profile = pick(['toner-decay', 'roller-streaks', 'folded-sheet', 'scanner-glass', 'printer-mist']);
      next.profile = profile;
      next.coverage = profile === 'printer-mist' ? rInt(14, 34) : rInt(24, 62);
      next.contrast = rInt(56, 94);
      next.borderBurn = profile === 'printer-mist' ? 0 : rInt(12, 82);
      next.streakStrength = profile === 'printer-mist' ? 0 : rInt(16, 76);
      next.foldCount = profile === 'folded-sheet' ? rInt(2, 4) : rInt(0, 2);
      next.glassDust = rInt(36, 86);
      next.drumScratches = rInt(0, 34);
      next.tones = pick([1, 2, 2, 3]);
    } else if (gen.id === 'brutalist-grit') {
      const profile = pick(['heavy-grain', 'stipple-wash', 'dry-brush', 'archival-wash', 'dry-roller', 'cracked-ink']);
      next.profile = profile;
      next.macroScale = rFloat(2.4, 7.2, 0.2);
      next.coverage = rInt(32, 66);
      next.microGrain = rInt(34, 90);
      next.grainSize = rFloat(0.9, 2.2, 0.1);
      next.roughness = rInt(46, 94);
      next.anisotropy = profile === 'dry-brush' ? rFloat(2.0, 5.0, 0.2) : rFloat(1.0, 3.4, 0.2);
      next.dryBite = profile === 'archival-wash' || profile === 'stipple-wash' ? 0 : rInt(10, 66);
      next.tones = profile === 'archival-wash' ? pick([2, 3, 4]) : pick([1, 2, 2, 3]);
    } else if (gen.id === 'halftone-transfer') {
      const pattern = pick(['dry-dots', 'newsprint', 'stochastic-fm', 'scanlines', 'crosshatch']);
      next.pattern = pattern;
      next.density = rInt(24, 64, 2);
      next.angle = rInt(0, 88, 1);
      next.inkGain = rInt(18, 62);
      next.dotWear = rInt(18, 76);
      next.flaking = rInt(8, 52);
      next.gridWarp = rInt(0, 32);
      next.contrast = rInt(48, 86);
      next.tones = Math.random() < 0.8 ? 1 : 2;
    } else if (gen.id === 'bitmap-dither') {
      const ditherMode = pick(['atkinson', 'floyd-steinberg', 'stucki', 'bayer-4', 'bayer-8']);
      const surface =
        this.state.density.mode === 'custom-image'
          ? 'exposure-only'
          : pick(['silk-folds', 'silk-folds', 'liquid-marble', 'soft-wash']);
      next.ditherMode = ditherMode;
      next.surface = surface;
      next.pixelSize = rFloat(3.5, 7.5, 0.5);
      next.flowScale = rFloat(1.0, 3.2, 0.1);
      next.warpDepth = rInt(36, 92);
      next.inkWeight = rInt(34, 62);
      next.contrast = rInt(38, 82);
      next.ditherNoise = rInt(0, 22);
      next.tones = pick([1, 1, 2]);
    } else {
      const layout = pick(['four-panel', 'six-panel', 'eight-panel', 'half-fold', 'crumpled']);
      next.layout = layout;
      next.lightAngle = rInt(20, 340, 5);
      next.foldDepth = rInt(48, 92);
      next.creaseWear = rInt(24, 82);
      next.imperfection = layout === 'crumpled' ? rInt(40, 90) : rInt(14, 58);
      next.edgeWear = rInt(14, 68);
      next.fibers = rInt(16, 68);
    }

    this.state.paramsByGen[gen.id] = next;
    this.markPresetModified();
    this.rebuildDensityControls();
    this.rebuildGeneratorControls();
    this.pushSeed(randomSeedString(), true);
    this.showToast(`SHUFFLED ${gen.code} ${gen.shortName} PARAMS`);
  }

  private switchGenerator(id: GeneratorId): void {
    if (this.state.generatorId === id) return;
    this.saveActivePresetSnapshot();
    this.state.generatorId = id;
    this.state.activePresetId = null;
    this.state.lastPresetId = null;
    this.state.presetModified = false;
    this.state.openSections.engine = true;
    this.rebuildDensityControls();
    this.rebuildGeneratorControls();
    this.rebuildDistortionControls();
    this.syncToolbarStates();
    this.scheduleRender();
  }

  private applyPreset(preset: PresetDefinition, forceFactory = false): void {
    this.saveActivePresetSnapshot();

    if (forceFactory) {
      const hadSaved = this.presetSnapshots.delete(preset.id);
      if (hadSaved) {
        this.showToast(`RESTORED FACTORY PRESET: ${preset.name}`);
      }
    }

    const saved = !forceFactory ? this.presetSnapshots.get(preset.id) : undefined;
    const gen = GENERATOR_MAP[saved ? saved.generatorId : preset.generator];

    if (saved) {
      this.state.generatorId = saved.generatorId;
      this.state.paletteId = saved.paletteId;
      this.state.invert = saved.invert;
      this.state.activePresetId = null;
      this.state.lastPresetId = preset.id;
      this.state.presetModified = true;
      this.state.density = { ...saved.density };
      this.state.paramsByGen[saved.generatorId] = { ...saved.params };
      this.state.distortion = { ...saved.distortion };
      this.state.compositor = { ...saved.compositor };
      this.state.openSections.engine = true;
      this.state.openSections.compositor = this.state.compositor.enabled;
      this.pushSeed(saved.seed, false);
    } else {
      this.state.generatorId = preset.generator;
      this.state.paletteId = preset.palette;
      this.state.invert = Boolean(preset.invert);
      this.state.activePresetId = preset.id;
      this.state.lastPresetId = preset.id;
      this.state.presetModified = false;
      this.state.density = {
        ...DEFAULT_DENSITY_FIELD,
        ...(preset.density ?? {}),
      };
      this.state.paramsByGen[preset.generator] = {
        ...getDefaultParams(gen),
        ...preset.params,
      };
      this.state.distortion = {
        ...DEFAULT_DISTORTION,
        ...preset.distortion,
      };
      this.state.compositor = {
        ...DEFAULT_COMPOSITOR,
        ...(preset.compositor ?? { enabled: false }),
      };
      this.state.openSections.engine = true;
      this.state.openSections.compositor = this.state.compositor.enabled;
      this.pushSeed(preset.seed, false);
    }

    this.rebuildDensityControls();
    this.rebuildGeneratorControls();
    this.rebuildCompositorControls();
    this.rebuildDistortionControls();
    this.syncToolbarStates();
    this.renderTexture();
  }

  private pushSeed(seed: string, clearPreset = true): void {
    if (clearPreset) this.markPresetModified();
    const hist = this.state.seedHistory.slice(0, this.state.historyIndex + 1);
    if (hist[hist.length - 1] !== seed) {
      hist.push(seed);
    }
    this.state.seedHistory = hist.slice(-40);
    this.state.historyIndex = this.state.seedHistory.length - 1;
    this.state.seed = seed;
    this.syncToolbarStates();
    this.scheduleRender();
  }

  private stepSeedHistory(delta: number): void {
    const nextIdx = this.state.historyIndex + delta;
    if (nextIdx < 0 || nextIdx >= this.state.seedHistory.length) return;
    this.state.historyIndex = nextIdx;
    this.state.seed = this.state.seedHistory[nextIdx];
    this.markPresetModified();
    this.syncToolbarStates();
    this.scheduleRender();
  }

  private rebuildDensityControls(): void {
    const d = this.state.density;
    const hasCustom = Boolean(this.state.customDensityMap);
    const isDryBrush =
      this.state.generatorId === 'brutalist-grit' &&
      String(this.state.paramsByGen['brutalist-grit']?.profile ?? '') === 'dry-brush';
    this.maskClearBtn.disabled = !hasCustom;
    this.maskStatusEl.style.display = hasCustom ? 'block' : 'none';
    this.maskStatusEl.textContent = hasCustom
      ? `CUSTOM MASK: ${this.state.customDensityMap!.name}`
      : '';

    const modeOptions: { value: DensityFieldId; label: string }[] = [
      { value: 'cloudy-wash', label: 'CLOUDY WASH' },
      { value: 'copier-border', label: 'COPIER BORDER' },
      { value: 'linear-fade', label: 'LINEAR FADE' },
      { value: 'diagonal-sweep', label: 'DIAGONAL SWEEP' },
      { value: 'radial-burn', label: 'RADIAL BURN' },
      { value: 'uniform', label: 'UNIFORM SHEET' },
    ];
    if (hasCustom) {
      modeOptions.unshift({ value: 'custom-image', label: 'CUSTOM IMAGE MASK' });
    }

    const defs: ParamControlDef[] = [
      {
        type: 'select',
        key: 'mode',
        label: '',
        defaultValue: 'cloudy-wash',
        options: modeOptions,
      },
    ];

    if (d.mode !== 'uniform') {
      defs.push({
        type: 'range',
        key: 'strength',
        label: 'STRENGTH',
        min: 0,
        max: 100,
        step: 1,
        defaultValue: 72,
        unit: '%',
      });
    }
    if (d.mode === 'linear-fade' || d.mode === 'diagonal-sweep' || isDryBrush) {
      defs.push({
        type: 'range',
        key: 'angle',
        label: isDryBrush ? 'BRUSH ANGLE' : 'ANGLE',
        min: 0,
        max: 360,
        step: 5,
        defaultValue: 135,
        unit: '°',
      });
    }
    if (d.mode !== 'uniform' && d.mode !== 'custom-image') {
      defs.push({ type: 'range', key: 'scale', label: 'SCALE', min: 0.6, max: 6.0, step: 0.1, defaultValue: 2.2 });
    }
    if (d.mode !== 'uniform') {
      defs.push({ type: 'toggle', key: 'invertField', label: 'INVERT', defaultValue: false });
    }

    this.inspectorDensityControlsEl.innerHTML = '';
    for (const def of defs) {
      const key = def.key as keyof DensityFieldParams;
      this.inspectorDensityControlsEl.appendChild(
        this.createControlElement(def, d[key], (val) => {
          (d as unknown as Record<string, unknown>)[key] = val;
          this.markPresetModified();
          this.syncPresetHighlight();
          this.syncSectionBadges();
          if (key === 'mode') {
            this.rebuildDensityControls();
          }
          this.scheduleRender();
        })
      );
    }
  }

  private rebuildGeneratorControls(): void {
    const gen = GENERATOR_MAP[this.state.generatorId];
    this.q('#gen-section-title').textContent = `${gen.code} ${gen.shortName}`;

    const values = this.state.paramsByGen[gen.id];
    const subStyle = String(values[gen.subStyleKey] ?? '');
    this.inspectorGenControlsEl.innerHTML = '';

    for (const rawDef of gen.controls) {
      // Hide sub-style no-op sliders so every visible slider genuinely affects the artwork
      if (gen.id === 'photocopy' && subStyle === 'printer-mist') {
        if (rawDef.key === 'borderBurn' || rawDef.key === 'streakStrength' || rawDef.key === 'contrast') {
          continue;
        }
      }
      if (gen.id === 'brutalist-grit') {
        if (subStyle === 'archival-wash' && (rawDef.key === 'dryBite' || rawDef.key === 'anisotropy')) {
          continue;
        }
        if (subStyle === 'stipple-wash' && rawDef.key === 'dryBite') {
          continue;
        }
      }
      if (gen.id === 'halftone-transfer' && subStyle === 'stochastic-fm' && rawDef.key === 'angle') {
        continue;
      }
      if (gen.id === 'bitmap-dither') {
        const surf = String(values.surface ?? 'silk-folds');
        if (surf === 'exposure-only' && (rawDef.key === 'flowScale' || rawDef.key === 'warpDepth')) {
          continue;
        }
        if (surf === 'soft-wash' && rawDef.key === 'warpDepth') {
          continue;
        }
      }

      // Contextual labels where a shared slider serves a specialized role
      let def = rawDef;
      if (gen.id === 'folded-paper' && subStyle === 'crumpled' && rawDef.key === 'imperfection') {
        def = { ...rawDef, label: 'CRUMPLE CHAOS' };
      } else if (gen.id === 'brutalist-grit' && subStyle === 'dry-brush' && rawDef.key === 'macroScale') {
        def = { ...rawDef, label: 'BRISTLE DENSITY' };
      }

      this.inspectorGenControlsEl.appendChild(
        this.createControlElement(def, values[def.key], (val) => {
          values[def.key] = val;
          this.markPresetModified();
          this.syncPresetHighlight();
          this.syncSectionBadges();
          if (def.key === gen.subStyleKey || (gen.id === 'bitmap-dither' && def.key === 'surface')) {
            this.rebuildGeneratorControls();
            this.rebuildDensityControls();
          }
          this.scheduleRender();
        })
      );
    }
  }

  private appendControlRow(
    container: HTMLElement,
    elA: HTMLElement,
    elB?: HTMLElement
  ): void {
    if (!elB) {
      container.appendChild(elA);
      return;
    }
    const pair = document.createElement('div');
    pair.className = 'control-pair';
    pair.appendChild(elA);
    pair.appendChild(elB);
    container.appendChild(pair);
  }

  private rebuildCompositorControls(): void {
    const c = this.state.compositor;
    const subOptions = [
      { value: 'auto', label: 'AUTO' },
      ...getSubStyleOptions(c.generatorId),
    ];

    const defs: ParamControlDef[] = [
      { type: 'toggle', key: 'enabled', label: 'ENABLE', defaultValue: false },
      {
        type: 'select',
        key: 'generatorId',
        label: 'ENGINE',
        defaultValue: 'photocopy',
        options: GENERATORS.map((g) => ({ value: g.id, label: `${g.code} ${g.shortName}` })),
      },
      {
        type: 'select',
        key: 'subStyle',
        label: 'STYLE',
        defaultValue: 'auto',
        options: subOptions,
      },
      {
        type: 'select',
        key: 'blendMode',
        label: 'BLEND',
        defaultValue: 'knockout',
        options: [
          { value: 'knockout', label: 'KNOCKOUT' },
          { value: 'overprint', label: 'OVERPRINT' },
          { value: 'underprint', label: 'UNDERPRINT' },
        ],
      },
      { type: 'range', key: 'intensity', label: 'WEIGHT', min: 15, max: 90, step: 1, defaultValue: 44, unit: '%' },
      { type: 'range', key: 'scaleMult', label: 'SCALE', min: 0.5, max: 2.2, step: 0.05, defaultValue: 1.0, unit: '×' },
      { type: 'range', key: 'opacity', label: 'OPACITY', min: 15, max: 100, step: 1, defaultValue: 90, unit: '%' },
      { type: 'range', key: 'offsetX', label: 'OFFSET X', min: -16, max: 16, step: 1, defaultValue: 0, unit: 'px' },
      { type: 'range', key: 'offsetY', label: 'OFFSET Y', min: -16, max: 16, step: 1, defaultValue: 0, unit: 'px' },
      { type: 'range', key: 'seedOffset', label: 'SEED OFFSET', min: 1, max: 99, step: 1, defaultValue: 7 },
      ...(c.blendMode !== 'knockout'
        ? ([
            { type: 'toggle', key: 'useSpotInk', label: 'SPOT INK', defaultValue: false },
            ...(!c.useSpotInk
              ? ([{ type: 'toggle', key: 'toneShift', label: 'GREY SHIFT', defaultValue: true }] as ParamControlDef[])
              : []),
          ] as ParamControlDef[])
        : []),
    ];

    const makeEl = (def: ParamControlDef) => {
      const key = def.key as keyof CompositorParams;
      return this.createControlElement(def, c[key], (val) => {
        if (key === 'blendMode') {
          c.blendMode = val as BlendModeId;
          this.rebuildCompositorControls();
        } else if (key === 'generatorId') {
          c.generatorId = val as GeneratorId;
          c.subStyle = 'auto';
          this.rebuildCompositorControls();
          this.rebuildDistortionControls();
        } else {
          (c as unknown as Record<string, unknown>)[key] = val;
        }
        this.markPresetModified();
        this.syncPresetHighlight();
        this.syncSectionBadges();
        if (key === 'enabled' || key === 'useSpotInk') {
          this.rebuildCompositorControls();
          this.rebuildDistortionControls();
        }
        this.scheduleRender();
      });
    };

    this.inspectorCompControlsEl.innerHTML = '';
    const activeDefs = c.enabled ? defs : defs.filter((x) => x.key === 'enabled');
    for (let i = 0; i < activeDefs.length; i++) {
      const def = activeDefs[i];
      if (def.key === 'offsetX' && activeDefs[i + 1]?.key === 'offsetY') {
        this.appendControlRow(this.inspectorCompControlsEl, makeEl(def), makeEl(activeDefs[i + 1]));
        i++;
      } else {
        this.appendControlRow(this.inspectorCompControlsEl, makeEl(def));
      }
    }
  }

  private rebuildDistortionControls(): void {
    const d = this.state.distortion;
    const isContourEngine = (g: GeneratorId) => g === 'photocopy' || g === 'brutalist-grit';
    const compEnabled = this.state.compositor.enabled;
    const compGen = this.state.compositor.generatorId;
    const usesContours =
      isContourEngine(this.state.generatorId) || (compEnabled && isContourEngine(compGen));
    const usesMinSpeck =
      usesContours ||
      this.state.generatorId === 'halftone-transfer' ||
      (compEnabled && compGen === 'halftone-transfer');
    const hideSliceTear =
      this.state.generatorId === 'folded-paper' && (!compEnabled || compGen === 'folded-paper');

    const defs: ParamControlDef[] = [
      {
        type: 'select',
        key: 'exportCompat',
        label: 'SVG MODE',
        defaultValue: 'standard',
        options: [
          { value: 'standard', label: 'ALPHA MASK' },
          { value: 'flat-compat', label: 'FLAT · NO MASK' },
        ],
      },
      {
        type: 'select',
        key: 'svgPrecision',
        label: 'PRECISION',
        defaultValue: '1',
        options: [
          { value: '1', label: '0.1 PX' },
          { value: '0', label: '1 PX' },
        ],
      },
      ...(usesContours
        ? ([
            { type: 'range', key: 'simplifyTolerance', label: 'SIMPLIFY', min: 0.25, max: 3.5, step: 0.05, defaultValue: 0.75, unit: 'px' },
          ] as ParamControlDef[])
        : []),
      ...(usesMinSpeck
        ? ([
            { type: 'range', key: 'minSpeckArea', label: 'MIN SPECK', min: 0, max: 32, step: 1, defaultValue: 4, unit: 'px²' },
          ] as ParamControlDef[])
        : []),
      ...(usesContours
        ? ([{ type: 'toggle', key: 'curveSmooth', label: 'BEZIER CURVE FIT', defaultValue: false }] as ParamControlDef[])
        : []),
      ...(hideSliceTear
        ? []
        : ([
            { type: 'range', key: 'sliceGlitch', label: 'SLICE TEAR', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
            { type: 'range', key: 'sliceBands', label: 'SLICE BANDS', min: 3, max: 28, step: 1, defaultValue: 10 },
          ] as ParamControlDef[])),
      { type: 'range', key: 'warpAmount', label: 'DOMAIN WARP', min: 0, max: 100, step: 1, defaultValue: 0, unit: '%' },
      { type: 'range', key: 'warpScale', label: 'WARP FREQ', min: 0.6, max: 6.0, step: 0.1, defaultValue: 2.0 },
      { type: 'range', key: 'pinch', label: 'RADIAL PINCH', min: -100, max: 100, step: 1, defaultValue: 0, unit: '%' },
      { type: 'range', key: 'grainOverlay', label: 'EXTRA DUST', min: 0, max: 100, step: 1, defaultValue: 8, unit: '%' },
      { type: 'range', key: 'knockoutDistress', label: 'KO DISTRESS', min: 0, max: 100, step: 1, defaultValue: 14, unit: '%' },
      { type: 'toggle', key: 'cropMarks', label: 'PRINT REGISTRATION', defaultValue: false },
    ];

    const rowMap = new Map<string, HTMLElement>();
    const syncCompanionDimming = () => {
      const sb = rowMap.get('sliceBands');
      if (sb) sb.classList.toggle('is-zero', this.state.distortion.sliceGlitch === 0);
      const ws = rowMap.get('warpScale');
      if (ws) ws.classList.toggle('is-zero', this.state.distortion.warpAmount === 0);
    };

    const makeEl = (def: ParamControlDef) => {
      const key = def.key as keyof GlobalDistortionParams;
      const currentVal =
        key === 'curveSmooth'
          ? d.curveSmooth >= 1
          : key === 'svgPrecision'
          ? String(d.svgPrecision)
          : d[key];
      const el = this.createControlElement(def, currentVal, (val) => {
        if (key === 'curveSmooth') {
          this.state.distortion.curveSmooth = val ? 1 : 0;
        } else if (key === 'svgPrecision') {
          this.state.distortion.svgPrecision = Number(val) === 0 ? 0 : 1;
        } else {
          (this.state.distortion as unknown as Record<string, unknown>)[key] = val;
        }
        syncCompanionDimming();
        this.markPresetModified();
        this.syncPresetHighlight();
        this.syncSectionBadges();
        if (
          key === 'cropMarks' ||
          key === 'sliceGlitch' ||
          key === 'sliceBands' ||
          key === 'svgPrecision' ||
          key === 'exportCompat'
        ) {
          this.refreshSvgOnly();
        } else {
          this.scheduleRender();
        }
      });
      rowMap.set(def.key, el);
      return el;
    };

    const pairedPairs: Record<string, string> = {
      simplifyTolerance: 'minSpeckArea',
      sliceGlitch: 'sliceBands',
      warpAmount: 'warpScale',
      grainOverlay: 'knockoutDistress',
    };

    this.inspectorDistortControlsEl.innerHTML = '';
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i];
      if (pairedPairs[def.key] && defs[i + 1]?.key === pairedPairs[def.key]) {
        this.appendControlRow(this.inspectorDistortControlsEl, makeEl(def), makeEl(defs[i + 1]));
        i++;
      } else {
        this.appendControlRow(this.inspectorDistortControlsEl, makeEl(def));
      }
    }
    syncCompanionDimming();
  }

  private createControlElement(
    def: ParamControlDef,
    currentVal: number | string | boolean,
    onChange: (val: number | string | boolean) => void
  ): HTMLElement {
    if (def.type === 'range') {
      // Stepped segmented bar for low-integer params like TONAL LEVELS (1..4) and PAPER CREASES (0..5)
      if ((def.key === 'tones' || def.key === 'foldCount') && def.step === 1 && def.max - def.min <= 5) {
        const row = document.createElement('div');
        row.className = 'control-row';
        const steps: number[] = [];
        for (let v = def.min; v <= def.max; v += def.step) steps.push(v);
        const curNum = Math.round(Number(currentVal));

        row.innerHTML = `
          <div class="control-head">
            <span class="control-label">${def.label}</span>
            <span class="control-value">${curNum}</span>
          </div>
          <div class="seg-row stepped-control" style="grid-template-columns:repeat(${steps.length},1fr)">
            ${steps
              .map(
                (v) =>
                  `<button type="button" class="seg-btn ${v === curNum ? 'active' : ''}" data-step-val="${v}">${v}</button>`
              )
              .join('')}
          </div>
        `;
        const readout = row.querySelector('.control-value')!;
        row.querySelectorAll<HTMLButtonElement>('.seg-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            const next = Number(btn.dataset.stepVal);
            row.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
            readout.textContent = String(next);
            onChange(next);
          });
        });
        return row;
      }

      const row = document.createElement('div');
      row.className = 'control-row';

      const formatVal = (v: number) =>
        `${def.step < 1 ? v.toFixed(def.step < 0.1 ? 2 : 1) : Math.round(v)}${def.unit ?? ''}`;

      const numVal = Number(currentVal);
      const calcPct = (v: number) =>
        `${Math.max(0, Math.min(100, ((v - def.min) / Math.max(1e-6, def.max - def.min)) * 100)).toFixed(1)}%`;

      row.innerHTML = `
        <div class="control-head" title="Double-click to reset to default (${formatVal(def.defaultValue)})">
          <span class="control-label">${def.label}</span>
          <span class="control-value">${formatVal(numVal)}</span>
        </div>
        <input type="range" min="${def.min}" max="${def.max}" step="${def.step}" value="${numVal}" title="Double-click to reset (${formatVal(def.defaultValue)})" />
      `;

      const input = row.querySelector('input')!;
      const readout = row.querySelector('.control-value')!;
      const head = row.querySelector('.control-head')!;

      const applyVisualState = (v: number) => {
        input.style.setProperty('--pct', calcPct(v));
        readout.textContent = formatVal(v);
        row.classList.toggle('is-zero', DIM_ZERO_KEYS.has(def.key) && v === 0);
      };
      applyVisualState(numVal);

      input.addEventListener('input', () => {
        const num = Number(input.value);
        applyVisualState(num);
        onChange(num);
      });

      const resetToDefault = () => {
        input.value = String(def.defaultValue);
        applyVisualState(def.defaultValue);
        onChange(def.defaultValue);
      };
      input.addEventListener('dblclick', resetToDefault);
      head.addEventListener('dblclick', resetToDefault);

      return row;
    }

    if (def.type === 'select') {
      const row = document.createElement('div');
      row.className = 'control-row';
      row.innerHTML = `
        ${def.label ? `<div class="control-head"><span class="control-label">${def.label}</span></div>` : ''}
        <select class="brut-select">
          ${def.options
            .map(
              (o) =>
                `<option value="${o.value}" ${o.value === currentVal ? 'selected' : ''}>${o.label}</option>`
            )
            .join('')}
        </select>
      `;
      const sel = row.querySelector('select')!;
      sel.addEventListener('change', () => onChange(sel.value));
      return row;
    }

    const row = document.createElement('div');
    const isOn = Boolean(currentVal);
    row.className = `toggle-row ${isOn ? 'on' : ''}`;
    row.innerHTML = `
      <span class="control-label">${def.label}</span>
      <span class="toggle-pill">${isOn ? 'ON' : 'OFF'}</span>
    `;
    row.addEventListener('click', () => {
      const next = !row.classList.contains('on');
      row.classList.toggle('on', next);
      row.querySelector('.toggle-pill')!.textContent = next ? 'ON' : 'OFF';
      onChange(next);
    });
    return row;
  }

  private syncAccordions(): void {
    this.root.querySelectorAll<HTMLElement>('.section[data-section]').forEach((sec) => {
      const id = sec.dataset.section as SectionId;
      const isOpen = this.state.openSections[id];
      sec.classList.toggle('collapsed', !isOpen);
      const chev = sec.querySelector('.section-chevron');
      if (chev) chev.textContent = isOpen ? '−' : '+';
    });
    this.syncSectionBadges();
  }

  private syncSectionBadges(): void {
    const setBadge = (id: string, text: string, live = false) => {
      const el = this.q(`#badge-sec-${id}`);
      if (!text) {
        el.classList.remove('visible', 'live');
        el.innerHTML = '';
        return;
      }
      el.classList.add('visible');
      el.classList.toggle('live', live);
      el.innerHTML = `${live ? '<span class="badge-dot"></span>' : ''}<span>${text}</span>`;
    };

    const pal = getBenchPalette(this.state.paletteId);
    const palShort = pal.name.split(' / ')[0];
    const aspectShort = this.state.aspectId === 'LETTER' ? 'LTR' : this.state.aspectId === 'custom' ? 'W×H' : this.state.aspectId;
    setBadge('format', this.state.openSections.format ? '' : aspectShort, false);
    setBadge(
      'ink',
      this.state.openSections.ink ? '' : `${palShort}${this.state.invert ? ' · INV' : ''}`,
      false
    );

    if (this.state.openSections.density) {
      setBadge('density', '', false);
    } else if (this.state.customDensityMap) {
      setBadge('density', 'MASK', true);
    } else if (this.state.density.mode !== 'uniform') {
      setBadge('density', `${this.state.density.strength}%`, false);
    } else {
      setBadge('density', '', false);
    }

    setBadge('engine', '', false);

    if (!this.state.openSections.compositor && this.state.compositor.enabled) {
      const l2 = GENERATOR_MAP[this.state.compositor.generatorId];
      setBadge('compositor', this.state.compositor.useSpotInk ? `ON · SPOT` : `ON · ${l2.code}`, true);
    } else {
      setBadge('compositor', '', false);
    }

    // Only flag non-visual export settings (FLAT / 1PX) when POST is collapsed
    if (this.state.openSections.post) {
      setBadge('post', '', false);
    } else {
      const postFlags: string[] = [];
      if (this.state.distortion.exportCompat === 'flat-compat') postFlags.push('FLAT');
      if (this.state.distortion.svgPrecision === 0) postFlags.push('1PX');
      setBadge('post', postFlags.join(' · '), postFlags.length > 0);
    }
  }

  private syncToolbarStates(): void {
    this.root.querySelectorAll<HTMLButtonElement>('.mode-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.gen === this.state.generatorId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('#aspect-row .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.aspect === this.state.aspectId);
    });
    // W × H always shows the active size; typing a new one switches to W×H (custom)
    const isCustom = this.state.aspectId === 'custom';
    const dims = this.getActiveDimensions();
    this.customDimRowEl.classList.toggle('is-custom', isCustom);
    if (document.activeElement !== this.customWInputEl) this.customWInputEl.value = String(dims.width);
    if (document.activeElement !== this.customHInputEl) this.customHInputEl.value = String(dims.height);
    this.root.querySelectorAll<HTMLButtonElement>('.swatch-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.palette === this.state.paletteId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('.preview-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.preview === this.state.previewContext);
    });

    const isPhoto = this.state.previewContext === 'over-photo';
    // Always present so the toolbar never reflows; uploading switches to PHOTO
    this.photoUploadBtn.classList.toggle('is-live', isPhoto);
    this.photoResetBtn.disabled = !this.state.customPhotoUrl;
    this.wireBtnEl.classList.toggle('active', this.state.wireframe);
    this.pngScaleBtnEl.textContent = `${this.state.pngScale}×`;

    const invertBtn = this.q('#btn-invert');
    invertBtn.classList.toggle('active', this.state.invert);
    this.syncSectionBadges();

    this.syncPresetHighlight();
    this.syncAccordions();

    this.seedInputEl.value = this.state.seed;
    this.prevSeedBtn.disabled = this.state.historyIndex <= 0;
    this.nextSeedBtn.disabled = this.state.historyIndex >= this.state.seedHistory.length - 1;
  }

  private applyTheme(next: 'dark' | 'light', persist = true): void {
    this.theme = next;
    setBenchTheme(next, persist);
    if (this.themeBtnEl) {
      const lbl = this.themeBtnEl.querySelector('.theme-label');
      if (lbl) lbl.textContent = next === 'light' ? 'DARK' : 'LIGHT';
      this.themeBtnEl.classList.toggle('is-light', next === 'light');
    }
  }

  private rebuildPaletteGrid(): void {
    const grid = this.root.querySelector<HTMLElement>('#palette-grid');
    if (!grid) return;
    const allPalettes = getAllBenchPalettes();
    const activeSpec = getBenchPalette(this.state.paletteId);
    grid.innerHTML = allPalettes
      .map(
        (pal) => `
        <button class="swatch-btn${pal.id === this.state.paletteId ? ' active' : ''}" data-palette="${pal.id}" title="${pal.isCustom ? `${pal.name} (Shift+Click to remove)` : pal.name}">
          <span
            class="swatch-chip ${pal.bg === null ? 'alpha' : ''}"
            style="background:${pal.bg ?? 'transparent'};--chip-fg:${pal.previewFg}"
          ></span>
          <span>${pal.name.split(' / ')[0]}</span>
        </button>`
      )
      .join('');

    let delBtn = this.root.querySelector<HTMLButtonElement>('#btn-del-custom-pal');
    if (activeSpec.isCustom) {
      if (!delBtn) {
        delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.id = 'btn-del-custom-pal';
        delBtn.className = 'micro-btn';
        delBtn.style.marginTop = '4px';
        delBtn.style.width = '100%';
        grid.insertAdjacentElement('afterend', delBtn);
      }
      delBtn.textContent = `REMOVE CUSTOM PALETTE (${activeSpec.name}) ×`;
      delBtn.onclick = () => {
        void removeCustomBenchPalette(activeSpec.id).then(() => {
          this.state.paletteId = 'paper-ink';
          this.rebuildPaletteGrid();
          this.syncToolbarStates();
          this.refreshSvgOnly();
          this.showToast('REMOVED CUSTOM BUS PALETTE');
        });
      };
    } else if (delBtn) {
      delBtn.remove();
    }

    grid.querySelectorAll<HTMLButtonElement>('.swatch-btn').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        const id = btn.dataset.palette as PaletteId;
        const spec = getBenchPalette(id);
        if (ev.shiftKey && spec.isCustom) {
          void removeCustomBenchPalette(id).then(() => {
            if (this.state.paletteId === id) this.state.paletteId = 'paper-ink';
            this.rebuildPaletteGrid();
            this.syncToolbarStates();
            this.refreshSvgOnly();
            this.showToast('REMOVED CUSTOM BUS PALETTE');
          });
          return;
        }
        this.state.paletteId = id;
        this.markPresetModified();
        this.rebuildPaletteGrid();
        this.syncToolbarStates();
        this.refreshSvgOnly();
      });
    });
  }

  private async initBenchHandoff(): Promise<void> {
    this.busController = createStudioBusController({
      appId: 'mimeographist',
      onReceiveAsset: (asset, info) => this.applyIncomingBenchAsset(asset, info.returnContext),
    });
    await this.busController.init();
  }

  private async applyIncomingBenchAsset(
    asset: BenchAsset,
    returnCtx: BenchReturnContext | null
  ): Promise<void> {
    const sourceAppName = (returnCtx?.fromAppName ?? asset.fromApp).toUpperCase();

    if (asset.formatId && (asset.formatId === 'custom' || ASPECT_RATIOS.some((a) => a.id === asset.formatId))) {
      this.state.aspectId = asset.formatId;
    }
    if (asset.paletteId) {
      this.state.paletteId = asset.paletteId;
    }

    const recipePayload =
      asset.recipe?.app === 'mimeographist' ? asset.recipe.payload : asset.recipeHash;
    if (recipePayload) {
      const decoded = decodeStateFromHash(
        recipePayload.startsWith('#s=') ? recipePayload : `#s=${recipePayload}`
      );
      if (decoded) {
        this.applyPayloadToState(decoded);
        this.rebuildDensityControls();
        this.rebuildGeneratorControls();
        this.rebuildCompositorControls();
        this.rebuildDistortionControls();
      }
    }

    if (asset.kind === 'cover-preview' && asset.blob) {
      if (this.state.customPhotoUrl) {
        URL.revokeObjectURL(this.state.customPhotoUrl);
      }
      const objUrl = URL.createObjectURL(asset.blob);
      this.state.customPhotoUrl = objUrl;
      this.state.customPhotoDataUrl = null;
      this.state.customPhotoName = asset.label || `${sourceAppName} POSTER`;
      this.state.previewContext = 'over-photo';
      this.benchReturnMode = 'cover-preview';
      fileToDataUrl(asset.blob)
        .then((dataUrl) => {
          if (this.state.customPhotoUrl === objUrl) {
            this.state.customPhotoDataUrl = dataUrl;
          }
        })
        .catch(() => {});
      this.syncToolbarStates();
      this.renderTexture();
      this.showToast(`PREVIEWING ${sourceAppName}: ${this.state.customPhotoName.toUpperCase()}`);
      if (returnCtx) {
        this.showBenchReturnBanner(returnCtx, `${sourceAppName} POSTER`);
      }
    } else if (asset.kind === 'plate-image' && asset.blob) {
      try {
        const map = await loadBlobToDensityMap(asset.blob, asset.label || `${sourceAppName} PLATE`);
        this.state.customDensityMap = map;
        this.workerClient.setCustomMask(map);
        this.state.density.mode = 'custom-image';
        this.state.density.strength = 95;
        this.state.paramsByGen['bitmap-dither'].surface = 'exposure-only';
        this.benchReturnMode = 'plate-image';
        this.markPresetModified();
        this.rebuildDensityControls();
        this.rebuildGeneratorControls();
        this.syncToolbarStates();
        this.scheduleRender();
        this.showToast(`LOADED PLATE AS DENSITY MASK: ${map.name.toUpperCase()}`);
        if (returnCtx) {
          this.showBenchReturnBanner(returnCtx, `${sourceAppName} PLATE`);
        }
      } catch {
        this.showToast('COULD NOT DECODE INCOMING BENCH PLATE', 'warn');
      }
    }
  }

  private showBenchReturnBanner(returnCtx: BenchReturnContext, contextLabel: string): void {
    mountBenchReturnBar({
      tag: 'BRUTALBENCH',
      message: `TUNING FOR ${contextLabel}`,
      ctaLabel: `← SEND BACK TO ${returnCtx.fromAppName}`,
      onReturn: () => this.returnTextureToOrigin(),
      onDismiss: () => {
        this.busController.clearReturnContext();
        this.benchReturnMode = null;
      },
    });
  }

  private buildBenchAssetPayload(kind: 'plate-image' | 'texture-recipe', isRoundTrip: boolean) {
    const payload = this.buildStatePayload();
    const hash = encodeStateToHash(payload);
    const rawCode = hash.startsWith('#s=') ? hash.slice(3) : hash;
    const gen = GENERATOR_MAP[this.state.generatorId];
    const dims = this.getActiveDimensions();
    const svgBlob = new Blob([this.buildExportSvg(false, false)], {
      type: 'image/svg+xml;charset=utf-8',
    });
    return {
      rawCode,
      input: {
        kind,
        label: `${gen.shortName} · ${this.state.seed}`,
        recipeHash: hash,
        recipe: { app: 'mimeographist' as const, payload: hash },
        blob: svgBlob,
        mimeType: 'image/svg+xml',
        width: dims.width,
        height: dims.height,
        formatId: this.state.aspectId,
        paletteId: this.state.paletteId,
        hasAlpha: getBenchPalette(this.state.paletteId).bg === null,
        meta: {
          paletteId: this.state.paletteId,
          aspectId: this.state.aspectId,
          roundTrip: isRoundTrip,
          returnMode: this.benchReturnMode ?? 'texture',
        },
      },
    };
  }

  private async returnTextureToOrigin(): Promise<void> {
    const ctx = this.busController.getReturnContext();
    if (!ctx) return;
    const kind = this.benchReturnMode === 'plate-image' ? 'plate-image' : 'texture-recipe';
    const { rawCode, input } = this.buildBenchAssetPayload(kind, true);
    this.showToast(`RETURNING TO ${ctx.fromAppName} ✓`);
    await this.busController.returnToOrigin(input, { tex: rawCode });
  }

  private async sendTextureToStudio(targetApp: BenchAppId): Promise<void> {
    const kind: 'plate-image' | 'texture-recipe' =
      targetApp === 'bricoleur' ? 'texture-recipe' : 'plate-image';
    const { rawCode, input } = this.buildBenchAssetPayload(kind, false);
    const res = await this.busController.sendToStudio(targetApp, input, {
      openTab: true,
      extraHashParams: { tex: rawCode },
    });
    if (res.asset.persisted && res.asset.persisted !== 'idb') {
      this.showToast(`SENT TO ${targetApp.toUpperCase()} (PRIVATE MODE FALLBACK) →`);
    } else {
      this.showToast(`SENT TEXTURE TO ${targetApp.toUpperCase()} →`);
    }
  }

  private syncPresetHighlight(): void {
    this.root.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
      const id = btn.dataset.preset ?? '';
      const isExact = id === this.state.activePresetId;
      const isMod = !isExact && this.state.presetModified && id === this.state.lastPresetId;
      const hasSaved = this.presetSnapshots.has(id);
      btn.classList.toggle('active', isExact);
      btn.classList.toggle('modified', isMod);
      btn.classList.toggle('has-saved', hasSaved);
    });

    // Update docked preset trigger pill & inline factory-reset button
    const currentId = this.state.activePresetId ?? this.state.lastPresetId;
    const matched = currentId ? PRESETS.find((p) => p.id === currentId) : undefined;
    const pal = getBenchPalette(this.state.paletteId);
    this.presetTriggerDotEl.classList.toggle('alpha', pal.bg === null);
    this.presetTriggerDotEl.style.setProperty('--p-bg', pal.bg ?? '#222');
    this.presetTriggerDotEl.style.setProperty('--p-fg', pal.previewFg);

    if (matched) {
      this.presetTriggerNameEl.textContent = matched.name;
      const isMod = !this.state.activePresetId && this.state.presetModified;
      this.presetTriggerModEl.style.display = isMod ? 'inline-block' : 'none';
      this.presetFactoryBtn.disabled = !isMod;
    } else {
      const gen = GENERATOR_MAP[this.state.generatorId];
      this.presetTriggerNameEl.textContent = `${gen.code} CUSTOM`;
      this.presetTriggerModEl.style.display = 'none';
      this.presetFactoryBtn.disabled = true;
    }

    if (this.themeBtnEl) {
      const lbl = this.themeBtnEl.querySelector('.theme-label');
      if (lbl) lbl.textContent = this.theme === 'light' ? 'DARK' : 'LIGHT';
      this.themeBtnEl.classList.toggle('is-light', this.theme === 'light');
    }
  }

  private scheduleRender(): void {
    if (this.renderScheduled) return;
    this.renderScheduled = true;
    requestAnimationFrame(() => {
      this.renderScheduled = false;
      this.renderTexture();
    });
  }

  private getActiveDimensions(): {
    width: number;
    height: number;
    physicalWidth?: string;
    physicalHeight?: string;
  } {
    if (this.state.aspectId === 'custom') {
      return { width: this.state.customWidth, height: this.state.customHeight };
    }
    const aspect = getBenchFormat(this.state.aspectId);
    return {
      width: aspect.width,
      height: aspect.height,
      physicalWidth: aspect.physicalWidth,
      physicalHeight: aspect.physicalHeight,
    };
  }

  private renderTexture(fitAfter = false): void {
    const gen = GENERATOR_MAP[this.state.generatorId];
    const { width, height } = this.getActiveDimensions();
    const hasL2 = this.state.compositor.enabled;
    const modeLabel = hasL2
      ? `${gen.code} × ${GENERATOR_MAP[this.state.compositor.generatorId].code}`
      : '';
    const dimLabel = `${width}×${height}`;

    this.workerClient.renderLatest(
      {
        primaryId: this.state.generatorId,
        width,
        height,
        seed: this.state.seed,
        primaryParams: { ...this.state.paramsByGen[gen.id] },
        density: { ...this.state.density },
        distortion: { ...this.state.distortion },
        compositor: { ...this.state.compositor },
      },
      (doc) => {
        this.currentDoc = doc;
        this.badgeModeEl.style.display = hasL2 ? 'inline' : 'none';
        this.badgeModeEl.textContent = modeLabel;
        this.badgeDimEl.textContent = dimLabel;
        this.refreshSvgOnly();
        if (fitAfter || !this.hasInitialFit) {
          this.hasInitialFit = true;
          requestAnimationFrame(() => this.fitViewport());
        }
      }
    );
  }

  private refreshSvgOnly(): void {
    if (!this.currentDoc) return;
    const gen = GENERATOR_MAP[this.state.generatorId];
    const palette = getBenchPalette(this.state.paletteId);
    const resolved = resolvePaletteColors(palette, this.state.invert);

    // Pure texture SVG (used for stats & exports)
    this.currentSvg = buildSvgString(this.currentDoc, {
      palette,
      invert: this.state.invert,
      distortion: this.state.distortion,
      seed: this.state.seed,
      generatorName: gen.id,
      pretty: false,
    });

    this.artboardEl.style.width = `${this.currentDoc.width}px`;
    this.artboardEl.style.height = `${this.currentDoc.height}px`;
    this.artboardEl.classList.toggle('wireframe', this.state.wireframe);
    this.viewportEl.classList.toggle('dark-stage', resolved.isLightInk || this.state.wireframe);

    let overlaySvgForCopy = '';
    if (this.state.previewContext === 'solo') {
      this.artboardEl.classList.toggle('checkerboard', palette.bg === null && !this.state.wireframe);
      this.artboardLiveEl.innerHTML = this.currentSvg;
    } else {
      // Live overlay preview: render specimen underneath + transparent-bg texture blended on top
      this.artboardEl.classList.remove('checkerboard');
      const overlaySvg = buildSvgString(this.currentDoc, {
        palette,
        invert: this.state.invert,
        distortion: this.state.distortion,
        seed: this.state.seed,
        generatorName: gen.id,
        pretty: false,
        forceTransparentBg: true,
      });
      overlaySvgForCopy = overlaySvg;
      const backdrop = buildPreviewBackdropHtml(
        this.state.previewContext,
        this.currentDoc.width,
        this.currentDoc.height,
        resolved.isLightInk,
        this.state.customPhotoUrl
      );
      const blendMode = resolved.isLightInk ? 'screen' : 'multiply';
      this.artboardLiveEl.innerHTML = `${backdrop}<div class="preview-texture-overlay" style="mix-blend-mode:${blendMode}">${overlaySvg}</div>`;
    }

    // Keep right-click Copy/Save Image canvas synced with the exact composited preview (debounced so sliders stay 60fps)
    this.scheduleCopyCanvasSync(
      this.state.previewContext,
      this.currentDoc.width,
      this.currentDoc.height,
      resolved.isLightInk,
      this.currentSvg,
      overlaySvgForCopy || this.currentSvg
    );

    // Show clear inline notice if FLAT / NO-MASK + ALPHA transparent palette drops knockouts
    const hasKnockouts = this.currentDoc.layers.some((l) => l.isKnockout && l.paths.length > 0);
    const showCompatNotice =
      this.state.distortion.exportCompat === 'flat-compat' &&
      palette.bg === null &&
      hasKnockouts;
    this.compatNoticeEl.style.display = showCompatNotice ? 'flex' : 'none';
    if (showCompatNotice && !this.state.openSections.post) {
      this.state.openSections.post = true;
      this.syncAccordions();
    }

    const bytes = new Blob([this.currentSvg]).size;
    this.statsPathsEl.textContent = this.currentDoc.stats.pathCount.toLocaleString();
    this.statsVertsEl.textContent = this.currentDoc.stats.vertexCount.toLocaleString();
    this.statsSizeEl.textContent = `${(bytes / 1024).toFixed(1)} KB`;
    this.statsTimeEl.textContent = `${this.currentDoc.stats.computeMs} ms`;
  }

  private scheduleCopyCanvasSync(
    mode: PreviewContextId,
    width: number,
    height: number,
    isLightInk: boolean,
    soloSvg: string,
    overlaySvg: string
  ): void {
    if (this.state.wireframe) return;
    if (this.copyCanvasTimer !== null) window.clearTimeout(this.copyCanvasTimer);
    const gen = ++this.copyCanvasGen;
    const photoSrc = this.state.customPhotoUrl || previewPhotoUrl;
    this.copyCanvasTimer = window.setTimeout(() => {
      this.copyCanvasTimer = null;
      if (gen !== this.copyCanvasGen || this.state.wireframe) return;
      renderCompositePreviewToCanvas({
        canvas: this.copyCanvasEl,
        mode,
        width,
        height,
        isLightInk,
        soloSvg,
        overlaySvg,
        photoSrc,
        coverPlateSrc: previewCoverPlateUrl,
        mascotSvg: MASCOT_SVG,
      }).catch(() => {
        // Ignore transient image-decode interruptions while rapidly changing settings
      });
    }, 160);
  }

  private fitViewport(): void {
    this.viewport?.fit();
  }

  private buildStatePayload(): ShareableStatePayload {
    return {
      v: 3,
      g: this.state.generatorId,
      s: this.state.seed,
      a: this.state.aspectId,
      ...(this.state.aspectId === 'custom'
        ? { cw: this.state.customWidth, ch: this.state.customHeight }
        : {}),
      p: this.state.paletteId,
      i: this.state.invert,
      density: {
        ...this.state.density,
        mode: this.state.density.mode === 'custom-image' ? 'cloudy-wash' : this.state.density.mode,
      },
      params: { ...this.state.paramsByGen[this.state.generatorId] },
      dist: { ...this.state.distortion },
      comp: { ...this.state.compositor },
    };
  }

  private async shareStateUrl(): Promise<void> {
    const hash = encodeStateToHash(this.buildStatePayload());
    window.history.replaceState(null, '', hash);
    const fullUrl = window.location.href;
    if (await copyTextToClipboard(fullUrl)) {
      this.showToast('SHAREABLE PRESET LINK COPIED TO CLIPBOARD');
    } else {
      this.showToast('URL HASH UPDATED — COPY FROM ADDRESS BAR', 'warn');
    }
  }

  private exportJsonPreset(): void {
    const payload = this.buildStatePayload();
    const filename = `mimeographist_${this.state.generatorId}_${safeFilenameToken(this.state.seed)}.json`;
    downloadTextFile(filename, JSON.stringify(payload, null, 2), 'application/json');
    this.showToast(`SAVED ${filename.toUpperCase()}`);
  }

  private async importJsonPreset(): Promise<void> {
    const file = this.jsonFileInputEl.files?.[0];
    this.jsonFileInputEl.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = validatePayload(JSON.parse(text));
      if (!parsed) throw new Error('Invalid MIMEOGRAPHIST preset JSON');
      this.applyPayloadToState(parsed);
      this.rebuildDensityControls();
      this.rebuildGeneratorControls();
      this.rebuildCompositorControls();
      this.rebuildDistortionControls();
      this.syncToolbarStates();
      this.renderTexture();
      requestAnimationFrame(() => this.fitViewport());
      this.showToast(`LOADED PRESET (${parsed.s})`);
    } catch {
      this.showToast('INVALID MIMEOGRAPHIST JSON PRESET FILE', 'warn');
    }
  }

  private async runBatchPackExport(count: number, fmt: 'svg' | 'png' | 'both'): Promise<void> {
    if (this.packRunning) return;
    this.packRunning = true;
    this.packStartBtn.disabled = true;

    try {
      const dims = this.getActiveDimensions();
      const palette = getBenchPalette(this.state.paletteId);
      const genId = this.state.generatorId;
      const pngScale = this.state.pngScale;
      const entries: ZipEntry[] = [];
      const seeds: string[] = [this.state.seed];
      while (seeds.length < count) {
        const s = randomSeedString();
        if (!seeds.includes(s)) seeds.push(s);
      }

      const includeCustomPhoto = this.hasCustomPhotoExport();
      const resolvedPalette = resolvePaletteColors(palette, this.state.invert);
      const blendMode: 'multiply' | 'screen' = resolvedPalette.isLightInk ? 'screen' : 'multiply';

      for (let i = 0; i < count; i++) {
        const seed = seeds[i];
        const idxStr = String(i + 1).padStart(2, '0');
        this.packStatusEl.textContent = `GENERATING ${idxStr} / ${count} (${seed})...`;
        this.packProgressBarEl.style.width = `${Math.round(((i + 0.5) / count) * 100)}%`;

        const doc = await this.workerClient.generateOnce({
          primaryId: genId,
          width: dims.width,
          height: dims.height,
          seed,
          primaryParams: { ...this.state.paramsByGen[genId] },
          density: { ...this.state.density },
          distortion: { ...this.state.distortion },
          compositor: { ...this.state.compositor },
        });

        const baseName = `mimeographist_${idxStr}_${genId}_${safeFilenameToken(seed)}`;
        if (fmt === 'svg' || fmt === 'both') {
          let svgPrint = buildSvgString(doc, {
            palette,
            invert: this.state.invert,
            distortion: this.state.distortion,
            seed,
            generatorName: genId,
            pretty: true,
            forceTransparentBg: includeCustomPhoto && Boolean(this.state.customPhotoDataUrl),
            physicalWidth: dims.physicalWidth,
            physicalHeight: dims.physicalHeight,
          });
          if (includeCustomPhoto && this.state.customPhotoDataUrl) {
            svgPrint = composeSvgOverPhoto(
              svgPrint,
              this.state.customPhotoDataUrl,
              dims.width,
              dims.height,
              blendMode,
              true
            );
          }
          entries.push({ name: `svg/${baseName}.svg`, data: svgPrint });
        }
        if (fmt === 'png' || fmt === 'both') {
          const svgPx = buildSvgString(doc, {
            palette,
            invert: this.state.invert,
            distortion: this.state.distortion,
            seed,
            generatorName: genId,
            pretty: false,
            forceTransparentBg: includeCustomPhoto,
          });
          const pngBytes =
            includeCustomPhoto && this.state.customPhotoUrl
              ? await renderPhotoCompositePngBytes(
                  this.state.customPhotoUrl,
                  svgPx,
                  dims.width,
                  dims.height,
                  pngScale,
                  resolvedPalette.isLightInk
                )
              : await renderSvgToPngBytes(svgPx, dims.width, dims.height, pngScale);
          entries.push({ name: `png/${baseName}_${pngScale}x.png`, data: pngBytes });
        }
      }

      const manifest = {
        generator: 'MIMEOGRAPHIST (MIT Code / CC0 Outputs)',
        exportedAt: new Date().toISOString(),
        count,
        format: fmt,
        dimensions: { width: dims.width, height: dims.height },
        settings: this.buildStatePayload(),
        seeds,
      };
      entries.push({ name: 'manifest.json', data: JSON.stringify(manifest, null, 2) });
      entries.push({
        name: 'LICENSE.txt',
        data: 'Generated with MIMEOGRAPHIST (MIT Licensed generator). All exported texture files in this archive are released under CC0 / Public Domain — free for personal and commercial use with no attribution required.\n',
      });

      this.packStatusEl.textContent = 'PACKAGING .ZIP ARCHIVE...';
      this.packProgressBarEl.style.width = '100%';
      await new Promise((r) => setTimeout(r, 20));

      const zipBlob = buildZipBlob(entries);
      const zipName = `mimeographist_pack_${genId}_${count}x.zip`;
      downloadBlob(zipName, zipBlob);

      this.packStatusEl.textContent = `DONE — DOWNLOADED ${zipName.toUpperCase()}`;
      this.showToast(`EXPORTED ${count}× TEXTURE PACK .ZIP`);
    } catch {
      this.packStatusEl.textContent = 'PACK EXPORT FAILED — TRY AGAIN';
    } finally {
      this.packRunning = false;
      this.packStartBtn.disabled = false;
    }
  }

  private hasCustomPhotoExport(): boolean {
    return this.state.previewContext === 'over-photo' && Boolean(this.state.customPhotoUrl);
  }

  private async copySvgToClipboard(): Promise<void> {
    if (!this.currentDoc) return;
    const prettySvg = this.buildExportSvg(true, true);
    if (await copyTextToClipboard(prettySvg)) {
      this.showToast(
        this.hasCustomPhotoExport()
          ? 'PHOTO + TEXTURE SVG COPIED — PASTE INTO FIGMA / ILLUSTRATOR'
          : 'SVG COPIED TO CLIPBOARD — PASTE INTO FIGMA / ILLUSTRATOR'
      );
    } else {
      this.showToast('CLIPBOARD BLOCKED — USE EXPORT .SVG', 'warn');
    }
  }

  private downloadSvg(): void {
    if (!this.currentDoc) return;
    const prettySvg = this.buildExportSvg(true, true);
    const suffix = this.hasCustomPhotoExport() ? '_composite' : '';
    const filename = `mimeographist_${this.state.generatorId}_${safeFilenameToken(this.state.seed)}${suffix}.svg`;
    downloadTextFile(filename, prettySvg, 'image/svg+xml;charset=utf-8');
    this.showToast(`EXPORTED ${filename.toUpperCase()}`);
  }

  private async downloadPng(): Promise<void> {
    if (!this.currentDoc) return;
    const scale = this.state.pngScale;
    const outW = Math.round(this.currentDoc.width * scale);
    const outH = Math.round(this.currentDoc.height * scale);
    const includePhoto = this.hasCustomPhotoExport();
    const suffix = includePhoto ? '_composite' : '';
    const filename = `mimeographist_${this.state.generatorId}_${safeFilenameToken(this.state.seed)}${suffix}_${outW}x${outH}.png`;
    try {
      if (includePhoto && this.state.customPhotoUrl) {
        const gen = GENERATOR_MAP[this.state.generatorId];
        const palette = getBenchPalette(this.state.paletteId);
        const resolved = resolvePaletteColors(palette, this.state.invert);
        const overlaySvg = buildSvgString(this.currentDoc, {
          palette,
          invert: this.state.invert,
          distortion: this.state.distortion,
          seed: this.state.seed,
          generatorName: gen.id,
          pretty: false,
          forceTransparentBg: true,
        });
        await exportPhotoCompositePng(
          this.state.customPhotoUrl,
          overlaySvg,
          this.currentDoc.width,
          this.currentDoc.height,
          scale,
          resolved.isLightInk,
          filename
        );
        this.showToast(`EXPORTED ${outW}×${outH} PHOTO + TEXTURE PNG`);
      } else {
        const svg = this.buildExportSvg(false, false);
        await exportSvgToPng(svg, this.currentDoc.width, this.currentDoc.height, scale, filename);
        this.showToast(`EXPORTED ${outW}×${outH} PNG`);
      }
    } catch {
      this.showToast('PNG EXPORT FAILED', 'warn');
    }
  }

  private buildExportSvg(pretty: boolean, usePhysicalPrintUnits: boolean): string {
    const gen = GENERATOR_MAP[this.state.generatorId];
    const palette = getBenchPalette(this.state.paletteId);
    const dims = this.getActiveDimensions();
    const includePhoto = this.hasCustomPhotoExport() && Boolean(this.state.customPhotoDataUrl);
    const svg = buildSvgString(this.currentDoc!, {
      palette,
      invert: this.state.invert,
      distortion: this.state.distortion,
      seed: this.state.seed,
      generatorName: gen.id,
      pretty,
      forceTransparentBg: includePhoto,
      ...(usePhysicalPrintUnits
        ? { physicalWidth: dims.physicalWidth, physicalHeight: dims.physicalHeight }
        : {}),
    });
    if (includePhoto && this.state.customPhotoDataUrl) {
      const resolved = resolvePaletteColors(palette, this.state.invert);
      return composeSvgOverPhoto(
        svg,
        this.state.customPhotoDataUrl,
        this.currentDoc!.width,
        this.currentDoc!.height,
        resolved.isLightInk ? 'screen' : 'multiply',
        pretty
      );
    }
    return svg;
  }

  private showToast(msg: string, tone: 'default' | 'signal' | 'warn' = 'default'): void {
    showBenchToast(msg, { tone });
  }
}
