import { CustomDensityMap } from '../types';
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

/**
 * Decodes an uploaded image/SVG file into a compact luminance CustomDensityMap
 * (dark pixels = high ink density 1.0, white pixels = 0.0).
 */
export async function loadImageToDensityMap(file: File): Promise<CustomDensityMap> {
  const url = URL.createObjectURL(file);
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
      name: file.name,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
