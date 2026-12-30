import { applyOptionalFilterToBlob, blobToCanvas } from './documentScanner';
import { processCanvasToPageBlobs } from './imageUtils';

export type VisualFilterPreset = 'color' | 'enhance' | 'grayscale' | 'bw';

export interface VisualFilterOptions {
  preset: VisualFilterPreset;
  /** -50..+50 arası parlaklık düzeltmesi */
  brightness?: number;
  /** -50..+50 arası kontrast düzeltmesi */
  contrast?: number;
}

export const VISUAL_FILTER_LABELS: Record<VisualFilterPreset, string> = {
  color: 'Renkli (Asıl)',
  enhance: 'Belge Net',
  grayscale: 'Gri Tonlama',
  bw: 'Siyah-Beyaz',
};

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * YALNIZCA ekranda gösterilen önizleme/görsel katmanı (`imageBlob` ve `thumbnailBlob`)
 * için isteğe bağlı filtre, parlaklık ve kontrast uygular.
 *
 * `ocrImageBlob` hiçbir zaman bu fonksiyondan geçmez; OCR daima filtresiz,
 * renkli ve tam çözünürlüklü kopyayı kullanır.
 */
export async function applyVisualPresetToBlob(
  unfilteredBlob: Blob,
  options: VisualFilterOptions,
): Promise<{
  imageBlob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
  filterApplied: boolean;
}> {
  const brightness = Math.max(-50, Math.min(50, options.brightness ?? 0));
  const contrast = Math.max(-50, Math.min(50, options.contrast ?? 0));
  const isNoop = options.preset === 'color' && brightness === 0 && contrast === 0;

  if (isNoop) {
    const canvas = await blobToCanvas(unfilteredBlob);
    const processed = await processCanvasToPageBlobs(canvas);
    return { ...processed, filterApplied: false };
  }

  let baseBlob = unfilteredBlob;
  if (options.preset === 'enhance') {
    const enhanced = await applyOptionalFilterToBlob(unfilteredBlob, true);
    baseBlob = enhanced.imageBlob;
    if (brightness === 0 && contrast === 0) {
      return { ...enhanced, filterApplied: true };
    }
  }

  const canvas = await blobToCanvas(baseBlob);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Filtre bağlamı oluşturulamadı.');
  }

  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = imgData.data;

  // Contrast factor (-50..+50 -> smooth range)
  const cVal = contrast * 2.2;
  const factor = (259 * (cVal + 255)) / (255 * (259 - cVal));
  const bOffset = brightness * 1.8;

  for (let i = 0; i < d.length; i += 4) {
    let r = factor * (d[i] - 128) + 128 + bOffset;
    let g = factor * (d[i + 1] - 128) + 128 + bOffset;
    let b = factor * (d[i + 2] - 128) + 128 + bOffset;

    if (options.preset === 'grayscale') {
      const lum = clampByte(r * 0.299 + g * 0.587 + b * 0.114);
      r = lum;
      g = lum;
      b = lum;
    } else if (options.preset === 'bw') {
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const bw = lum > 148 ? 255 : 0;
      r = bw;
      g = bw;
      b = bw;
    } else {
      r = clampByte(r);
      g = clampByte(g);
      b = clampByte(b);
    }

    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
  }

  ctx.putImageData(imgData, 0, 0);
  const processed = await processCanvasToPageBlobs(canvas);
  return { ...processed, filterApplied: true };
}
