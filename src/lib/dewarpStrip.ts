import { blobToCanvas } from './documentScanner';

/**
 * Bir şeridin sol/sağ kenarından ortalama kâğıt rengini örnekler.
 * Eski/sararmış kitap ve el yazmalarında kavis düzeltme boşluğunu
 * sert beyaz (#ffffff) yerine doğal kâğıt tonuyla doldurmak için kullanılır.
 */
function sampleEdgePaperColor(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): string {
  try {
    const sampleW = Math.min(12, Math.max(1, width));
    const sampleH = Math.min(height, 160);
    const startY = Math.max(0, Math.floor((height - sampleH) / 2));
    const data = ctx.getImageData(0, startY, sampleW, sampleH).data;
    const count = sampleW * sampleH;
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < count; i++) {
      r += data[i * 4];
      g += data[i * 4 + 1];
      b += data[i * 4 + 2];
    }
    return `rgb(${Math.round(r / count)}, ${Math.round(g / count)}, ${Math.round(b / count)})`;
  } catch {
    return '#ffffff';
  }
}

/**
 * Yatay şerit kaydırma ile basit parabolik kitap kavisi düzeltme (dewarp).
 *
 * - `maxCurvePx > 0`: Orta şeritleri sağa kaydırır (sağdaki sayfanın sırt bükülmesi).
 * - `maxCurvePx < 0`: Orta şeritleri sola kaydırır (soldaki sayfanın sırt bükülmesi).
 * - `maxCurvePx === 0`: Hiçbir piksele dokunmadan orijinal kanvası aynen döndürür.
 * - Kenar haşiyelerinin ve metinlerin kesilmemesi için çıktı genişliği
 *   `|maxCurvePx|` kadar güvenli genişletilir ve boşluk kâğıt rengiyle doldurulur.
 */
export function dewarpHorizontalBands(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  maxCurvePx = 18,
  bands = 24,
): HTMLCanvasElement {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const safeBands = Math.max(1, Math.round(bands));
  const curve = Math.round(maxCurvePx);

  if (curve === 0) {
    const copy = document.createElement('canvas');
    copy.width = safeW;
    copy.height = safeH;
    const cctx = copy.getContext('2d');
    if (cctx) {
      cctx.drawImage(ctx.canvas, 0, 0, safeW, safeH);
    }
    return copy;
  }

  const absCurve = Math.abs(curve);
  const baseOffset = curve < 0 ? absCurve : 0;

  const out = document.createElement('canvas');
  out.width = safeW + absCurve;
  out.height = safeH;
  const octx = out.getContext('2d');
  if (!octx) {
    return ctx.canvas;
  }

  octx.fillStyle = sampleEdgePaperColor(ctx, safeW, safeH);
  octx.fillRect(0, 0, out.width, out.height);

  const bandH = Math.ceil(safeH / safeBands);
  for (let i = 0; i < safeBands; i++) {
    const y = i * bandH;
    if (y >= safeH) break;
    // -1 (üst kenar) .. 0 (orta) .. +1 (alt kenar)
    const norm = (i / Math.max(1, safeBands - 1)) * 2 - 1;
    const shiftX = baseOffset + Math.round((1 - norm * norm) * curve);
    const h = Math.min(bandH, safeH - y);
    octx.drawImage(ctx.canvas, 0, y, safeW, h, shiftX, y, safeW, h);
  }

  return out;
}

/**
 * Bir Blob görsele isteğe bağlı yatay şerit kavis düzeltmesi uygular ve JPEG Blob döndürür.
 * `OffscreenCanvas` ve `createImageBitmap` destekleniyorsa daha düşük bellek iziyle çalışır,
 * işlem sonunda geçici bitmap ve kanvas tamponları hemen serbest bırakılır.
 * `maxCurvePx === 0` ise orijinal Blob değiştirilmeden geri döndürülür.
 */
export async function dewarpBlobHorizontalBands(
  blob: Blob,
  maxCurvePx: number,
  bands = 24,
): Promise<{ blob: Blob; width: number; height: number }> {
  const rounded = Math.round(maxCurvePx);
  const safeBands = Math.max(1, Math.round(bands));

  if (
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function'
  ) {
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    try {
      const safeW = bitmap.width;
      const safeH = bitmap.height;
      if (rounded === 0) {
        return { blob, width: safeW, height: safeH };
      }

      const absCurve = Math.abs(rounded);
      const baseOffset = rounded < 0 ? absCurve : 0;

      // Sample paper color from a small strip via OffscreenCanvas
      const sampleCanvas = new OffscreenCanvas(
        Math.min(12, Math.max(1, safeW)),
        Math.min(safeH, 160),
      );
      const sctx = sampleCanvas.getContext('2d');
      let paperFill = '#ffffff';
      if (sctx) {
        const startY = Math.max(0, Math.floor((safeH - sampleCanvas.height) / 2));
        sctx.drawImage(
          bitmap,
          0,
          startY,
          sampleCanvas.width,
          sampleCanvas.height,
          0,
          0,
          sampleCanvas.width,
          sampleCanvas.height,
        );
        const data = sctx.getImageData(
          0,
          0,
          sampleCanvas.width,
          sampleCanvas.height,
        ).data;
        const count = sampleCanvas.width * sampleCanvas.height;
        let r = 0;
        let g = 0;
        let b = 0;
        for (let i = 0; i < count; i++) {
          r += data[i * 4];
          g += data[i * 4 + 1];
          b += data[i * 4 + 2];
        }
        paperFill = `rgb(${Math.round(r / count)}, ${Math.round(g / count)}, ${Math.round(b / count)})`;
      }
      sampleCanvas.width = 0;
      sampleCanvas.height = 0;

      const outCanvas = new OffscreenCanvas(safeW + absCurve, safeH);
      const octx = outCanvas.getContext('2d');
      if (!octx) {
        throw new Error('Kavis düzeltme bağlamı oluşturulamadı.');
      }

      octx.fillStyle = paperFill;
      octx.fillRect(0, 0, outCanvas.width, outCanvas.height);

      const bandH = Math.ceil(safeH / safeBands);
      for (let i = 0; i < safeBands; i++) {
        const y = i * bandH;
        if (y >= safeH) break;
        const norm = (i / Math.max(1, safeBands - 1)) * 2 - 1;
        const shiftX = baseOffset + Math.round((1 - norm * norm) * rounded);
        const h = Math.min(bandH, safeH - y);
        octx.drawImage(bitmap, 0, y, safeW, h, shiftX, y, safeW, h);
      }

      const outBlob = await outCanvas.convertToBlob({
        type: 'image/jpeg',
        quality: 0.94,
      });
      const width = outCanvas.width;
      const height = outCanvas.height;
      outCanvas.width = 0;
      outCanvas.height = 0;
      return { blob: outBlob, width, height };
    } finally {
      bitmap.close();
    }
  }

  const srcCanvas = await blobToCanvas(blob);
  try {
    if (rounded === 0) {
      return { blob, width: srcCanvas.width, height: srcCanvas.height };
    }

    const ctx = srcCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Kavis düzeltme bağlamı oluşturulamadı.');
    }

    const outCanvas = dewarpHorizontalBands(
      ctx,
      srcCanvas.width,
      srcCanvas.height,
      rounded,
      safeBands,
    );

    try {
      const outBlob = await new Promise<Blob>((resolve, reject) => {
        outCanvas.toBlob(
          (b) =>
            b
              ? resolve(b)
              : reject(new Error('Kavis düzeltilmiş görsel oluşturulamadı.')),
          'image/jpeg',
          0.94,
        );
      });

      return {
        blob: outBlob,
        width: outCanvas.width,
        height: outCanvas.height,
      };
    } finally {
      outCanvas.width = 0;
      outCanvas.height = 0;
    }
  } finally {
    srcCanvas.width = 0;
    srcCanvas.height = 0;
  }
}
