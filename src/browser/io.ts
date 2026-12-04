import { CustomDensityMap, PreviewContextId } from '../types';
import { clamp01 } from '../engine/noise';
import { buildZipBytes, ZipEntry } from '../engine/zip';

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

export function downloadTextFile(filename: string, content: string, mime: string): void {
  downloadBlob(filename, new Blob([content], { type: mime }));
}

export function buildZipBlob(entries: ZipEntry[]): Blob {
  const bytes = buildZipBytes(entries);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export async function renderSvgToPngBytes(
  svgString: string,
  width: number,
  height: number,
  scale: number
): Promise<Uint8Array> {
  const outW = Math.round(width * scale);
  const outH = Math.round(height * scale);

  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, outW, outH);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!pngBlob) throw new Error('PNG encoding failed');
    const buf = await pngBlob.arrayBuffer();
    return new Uint8Array(buf);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportSvgToPng(
  svgString: string,
  width: number,
  height: number,
  scale: number,
  filename: string
): Promise<void> {
  const bytes = await renderSvgToPngBytes(svgString, width, height, scale);
  downloadBlob(filename, new Blob([bytes.buffer as ArrayBuffer], { type: 'image/png' }));
}

export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * Embeds a user-uploaded image (data URL) underneath a transparent-background texture SVG,
 * wrapping all texture layers in a blended `<g>` group so Figma, Illustrator, and browsers
 * preserve both the photo and editable vector texture paths.
 */
export function composeSvgOverPhoto(
  textureSvg: string,
  imageDataUrl: string,
  width: number,
  height: number,
  blendMode: 'multiply' | 'screen',
  pretty = true
): string {
  const nl = pretty ? '\n' : '';
  const ind = pretty ? '  ' : '';
  const closeIdx = textureSvg.lastIndexOf('</svg>');
  if (closeIdx < 0) return textureSvg;

  // Insert photo right after </defs> (if present), otherwise right after the opening <svg ...> tag
  const defsEnd = textureSvg.indexOf('</defs>');
  const insertAt = defsEnd >= 0 ? defsEnd + '</defs>'.length : textureSvg.indexOf('>') + 1;
  if (insertAt <= 0 || insertAt >= closeIdx) return textureSvg;

  const head = textureSvg.slice(0, insertAt);
  const body = textureSvg.slice(insertAt, closeIdx).trim();
  const safeHref = imageDataUrl.replace(/"/g, '&quot;');

  const photoMarkup =
    `${nl}${ind}<rect id="Photo_Matte" width="${width}" height="${height}" fill="#0d0d0c"/>` +
    `${nl}${ind}<image id="Uploaded_Artwork" href="${safeHref}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>`;

  const textureGroup =
    `${nl}${ind}<g id="Mimeographist_Texture" style="mix-blend-mode:${blendMode}">${nl}` +
    `${body}${nl}` +
    `${ind}</g>${nl}`;

  return `${head}${photoMarkup}${textureGroup}</svg>`;
}

export async function renderPhotoCompositePngBytes(
  photoSrc: string,
  overlaySvg: string,
  width: number,
  height: number,
  scale: number,
  isLightInk: boolean
): Promise<Uint8Array> {
  const outW = Math.round(width * scale);
  const outH = Math.round(height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.imageSmoothingEnabled = true;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.fillStyle = '#0d0d0c';
  ctx.fillRect(0, 0, width, height);

  const [photoImg, texImg] = await Promise.all([
    loadImageCached(photoSrc),
    loadSvgStringImage(overlaySvg),
  ]);
  drawCoverImage(ctx, photoImg, 0, 0, width, height);
  ctx.globalCompositeOperation = isLightInk ? 'screen' : 'multiply';
  ctx.drawImage(texImg, 0, 0, width, height);
  ctx.restore();

  const pngBlob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!pngBlob) throw new Error('PNG encoding failed');
  const buf = await pngBlob.arrayBuffer();
  return new Uint8Array(buf);
}

export async function exportPhotoCompositePng(
  photoSrc: string,
  overlaySvg: string,
  width: number,
  height: number,
  scale: number,
  isLightInk: boolean,
  filename: string
): Promise<void> {
  const bytes = await renderPhotoCompositePngBytes(
    photoSrc,
    overlaySvg,
    width,
    height,
    scale,
    isLightInk
  );
  downloadBlob(filename, new Blob([bytes.buffer as ArrayBuffer], { type: 'image/png' }));
}

/**
 * Decodes an uploaded image/SVG file or Blob into a compact luminance CustomDensityMap
 * (dark pixels = high ink density 1.0, white pixels = 0.0).
 */
export async function loadBlobToDensityMap(blob: Blob, name: string): Promise<CustomDensityMap> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = url;
    });

    const maxDim = 320;
    const aspect =
      img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1;
    const w = aspect >= 1 ? maxDim : Math.max(16, Math.round(maxDim * aspect));
    const h = aspect >= 1 ? Math.max(16, Math.round(maxDim / aspect)) : maxDim;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    // Fill white first so transparent SVGs/PNGs have 0 ink density in transparent regions
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h).data;
    const data = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const r = imgData[i * 4];
      const g = imgData[i * 4 + 1];
      const b = imgData[i * 4 + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      data[i] = clamp01(1 - lum);
    }

    return {
      width: w,
      height: h,
      data,
      name,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function loadImageToDensityMap(file: File): Promise<CustomDensityMap> {
  return loadBlobToDensityMap(file, file.name);
}

const imageLoadCache = new Map<string, Promise<HTMLImageElement>>();

function loadImageCached(src: string): Promise<HTMLImageElement> {
  const cached = imageLoadCache.get(src);
  if (cached) return cached;
  const p = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => {
      imageLoadCache.delete(src);
      reject(err);
    };
    img.src = src;
  });
  // Keep cache bounded (evict old custom blob URLs if many are dropped)
  if (imageLoadCache.size > 16) {
    const firstKey = imageLoadCache.keys().next().value;
    if (firstKey) imageLoadCache.delete(firstKey);
  }
  imageLoadCache.set(src, p);
  return p;
}

function loadSvgStringImage(svgString: string): Promise<HTMLImageElement> {
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (iw - sw) * 0.5;
  const sy = (ih - sh) * 0.5;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  trackingPx: number
): void {
  if (Math.abs(trackingPx) < 0.05) {
    ctx.fillText(text, x, y);
    return;
  }
  let curX = x;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    ctx.fillText(ch, curX, y);
    curX += ctx.measureText(ch).width + trackingPx;
  }
}

export interface PreviewCompositeOptions {
  canvas: HTMLCanvasElement;
  mode: PreviewContextId;
  width: number;
  height: number;
  scale?: number;
  isLightInk: boolean;
  soloSvg: string;
  overlaySvg: string;
  photoSrc: string;
  coverPlateSrc: string;
  mascotSvg: string;
}

/**
 * Composites the live stage preview (SOLO texture, TYPE monograph cover + texture,
 * or PHOTO / custom uploaded artwork + texture with multiply/screen blending) onto
 * a native `<canvas>` so browser Right-Click -> Copy Image / Save Image As... captures
 * the exact WYSIWYG preview with the applied effect baked in.
 */
export async function renderCompositePreviewToCanvas(
  opts: PreviewCompositeOptions
): Promise<void> {
  const {
    canvas,
    mode,
    width,
    height,
    isLightInk,
    soloSvg,
    overlaySvg,
    photoSrc,
    coverPlateSrc,
    mascotSvg,
  } = opts;
  const scale = opts.scale ?? Math.min(2, Math.max(1, 1600 / Math.max(width, height)));
  const outW = Math.round(width * scale);
  const outH = Math.round(height * scale);

  // Render onto an offscreen canvas first so we swap cleanly without flickering blank pixels
  const off = document.createElement('canvas');
  off.width = outW;
  off.height = outH;
  const ctx = off.getContext('2d');
  if (!ctx) return;

  ctx.imageSmoothingEnabled = true;
  ctx.save();
  ctx.scale(scale, scale);

  if (mode === 'solo') {
    const texImg = await loadSvgStringImage(soloSvg);
    ctx.drawImage(texImg, 0, 0, width, height);
  } else if (mode === 'over-photo') {
    ctx.fillStyle = '#0d0d0c';
    ctx.fillRect(0, 0, width, height);
    const [photoImg, texImg] = await Promise.all([
      loadImageCached(photoSrc),
      loadSvgStringImage(overlaySvg),
    ]);
    drawCoverImage(ctx, photoImg, 0, 0, width, height);
    ctx.globalCompositeOperation = isLightInk ? 'screen' : 'multiply';
    ctx.drawImage(texImg, 0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  } else {
    // 'over-type' — Swiss monograph cover + texture blend
    const bg = isLightInk ? '#121210' : '#EAE6DD';
    const fg = isLightInk ? '#EBE7DF' : '#121210';
    const wide = width > height * 1.15;
    const padX = Math.round(Math.min(width, height) * 0.056);
    const padY = Math.round(Math.min(width, height) * 0.052);
    const imprintSize = Math.round(Math.max(15, Math.min(width, height) * 0.023));
    const lambSize = Math.round(Math.max(36, Math.min(width, height) * 0.052));
    const coverFont = `'Inter', 'Helvetica Neue', Helvetica, Arial, sans-serif`;

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const coloredMascot = mascotSvg
      .replace('viewBox="0 0 400 391"', 'width="400" height="391" viewBox="0 0 400 391"')
      .replace(/currentColor/g, fg);
    const [plateImg, mascotImg, texImg] = await Promise.all([
      loadImageCached(coverPlateSrc),
      loadSvgStringImage(coloredMascot),
      loadSvgStringImage(overlaySvg),
    ]);

    let imgX: number;
    let imgY: number;
    let imgW: number;
    let imgH: number;
    let footY: number;
    let lambX: number;
    let lambY: number;

    ctx.fillStyle = fg;
    ctx.textBaseline = 'alphabetic';

    if (wide) {
      const leftColW = Math.round((width - padX * 3) * 0.45);
      imgX = padX * 2 + leftColW;
      imgW = width - imgX - padX;
      imgY = padY;
      imgH = height - padY * 2;

      const titleSize = Math.round(Math.min(leftColW / 7.25, height * 0.132));
      const lineStep = Math.round(titleSize * 0.92);
      const y1 = Math.round(padY + titleSize * 0.82);
      const tracking = Math.round(-titleSize * 0.042);

      ctx.font = `800 ${titleSize}px ${coverFont}`;
      drawTrackedText(ctx, 'MIMEOGRAPHY', padX - 2, y1, tracking);
      drawTrackedText(ctx, 'AND', padX - 2, y1 + lineStep, tracking);
      drawTrackedText(ctx, 'YOU', padX - 2, y1 + lineStep * 2, tracking);

      footY = height - padY - 4;
      lambX = padX + leftColW - lambSize;
      lambY = height - padY - lambSize + 4;
    } else {
      const contentW = width - padX * 2;
      const titleSize = Math.round(Math.min(contentW / 7.25, height * 0.102));
      const lineStep = Math.round(titleSize * 0.9);
      const y1 = Math.round(padY * 0.85 + titleSize * 0.84);
      const y2 = y1 + lineStep;
      const tracking = Math.round(-titleSize * 0.042);

      ctx.font = `800 ${titleSize}px ${coverFont}`;
      drawTrackedText(ctx, 'MIMEOGRAPHY', padX - 2, y1, tracking);
      drawTrackedText(ctx, 'AND YOU', padX - 2, y2, tracking);

      const footerH = Math.round(Math.max(58, height * 0.072));
      imgX = padX;
      imgY = y2 + Math.round(titleSize * 0.26);
      imgW = contentW;
      imgH = Math.max(120, height - footerH - imgY - Math.round(padY * 0.22));

      footY = height - Math.round(footerH * 0.36);
      lambX = width - padX - lambSize;
      lambY = height - Math.round((footerH + lambSize) * 0.48);
    }

    // Draw Choisy engraving plate with exact multiply / inverted-screen blend
    ctx.save();
    if (isLightInk) {
      ctx.filter = 'invert(1)';
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.92;
    } else {
      ctx.globalCompositeOperation = 'multiply';
    }
    drawCoverImage(ctx, plateImg, imgX, imgY, imgW, imgH);
    ctx.restore();

    // Imprint & lamb mark
    ctx.fillStyle = fg;
    ctx.font = `700 ${imprintSize}px ${coverFont}`;
    drawTrackedText(ctx, 'COILED LAMB STUDIO', padX, footY, -0.3);
    ctx.drawImage(mascotImg, lambX, lambY, lambSize, lambSize);

    // Composite active print texture on top
    ctx.globalCompositeOperation = isLightInk ? 'screen' : 'multiply';
    ctx.drawImage(texImg, 0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }

  ctx.restore();

  if (canvas.width !== outW || canvas.height !== outH) {
    canvas.width = outW;
    canvas.height = outH;
  }
  const destCtx = canvas.getContext('2d');
  if (destCtx) {
    destCtx.clearRect(0, 0, outW, outH);
    destCtx.drawImage(off, 0, 0);
  }
}
