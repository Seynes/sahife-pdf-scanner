import type { BookPage, Point2D, QuadPoints } from '../types';
import { applyOptionalFilterToBlob } from './documentScanner';
import { rotateImageBlob } from './imageUtils';

/**
 * Normalleştirilmiş (0..1) bir köşe noktasını ekran koordinatlarında döndürür.
 * (x sağa, y aşağı artar.)
 */
function rotatePoint(p: Point2D, degrees: 90 | -90 | 180): Point2D {
  if (degrees === 90) {
    return { x: 1 - p.y, y: p.x };
  }
  if (degrees === -90) {
    return { x: p.y, y: 1 - p.x };
  }
  return { x: 1 - p.x, y: 1 - p.y };
}

/**
 * Dört köşe dizisini [TL, TR, BR, BL] sırasını koruyarak döndürür.
 */
function rotateQuad(corners: QuadPoints, degrees: 90 | -90 | 180): QuadPoints {
  const [tl, tr, br, bl] = corners.map((p) => rotatePoint(p, degrees));
  if (degrees === 90) {
    return [bl, tl, tr, br];
  }
  if (degrees === -90) {
    return [tr, br, bl, tl];
  }
  return [br, bl, tl, tr];
}

/**
 * Bir kitabın sayfasındaki tüm görsel katmanları (filtresiz OCR görüntüsü,
 * ekranda görünen görsel, küçük önizleme ve varsa ham kamera karesi + köşeler)
 * senkronize biçimde döndürür.
 *
 * - `ocrImageBlob` her zaman filtresiz ve renkli döndürülür.
 * - Görünüm filtresi açıksa filtre döndürülmüş filtresiz görselden yeniden üretilir
 *   (çift filtreleme ve nesil kaybı önlenir).
 */
export async function rotateBookPageAllLayers(
  page: BookPage,
  degrees: 90 | -90 | 180,
): Promise<BookPage> {
  const hasSeparateOcr =
    Boolean(page.ocrImageBlob) && page.ocrImageBlob !== page.imageBlob;

  // 1. Önce filtresiz OCR katmanını döndür
  const rotatedOcr = page.ocrImageBlob
    ? await rotateImageBlob(page.ocrImageBlob, degrees)
    : undefined;

  // 2. Görünüm katmanını ve küçük resmi üret
  let nextImageBlob: Blob;
  let nextThumbBlob: Blob;
  let nextWidth: number;
  let nextHeight: number;

  if (page.filterApplied && rotatedOcr) {
    // Filtre açıksa filtresiz döndürülmüş kopyadan yeniden uygula
    const filtered = await applyOptionalFilterToBlob(rotatedOcr.imageBlob, true);
    nextImageBlob = filtered.imageBlob;
    nextThumbBlob = filtered.thumbnailBlob;
    nextWidth = filtered.width;
    nextHeight = filtered.height;
  } else if (rotatedOcr && !hasSeparateOcr) {
    // Filtre kapalı ve tek görsel varsa aynı sonucu paylaş
    nextImageBlob = rotatedOcr.imageBlob;
    nextThumbBlob = rotatedOcr.thumbnailBlob;
    nextWidth = rotatedOcr.width;
    nextHeight = rotatedOcr.height;
  } else {
    const rotatedView = await rotateImageBlob(page.imageBlob, degrees);
    nextImageBlob = rotatedView.imageBlob;
    nextThumbBlob = rotatedView.thumbnailBlob;
    nextWidth = rotatedView.width;
    nextHeight = rotatedView.height;
  }

  // 3. Köşe düzeltme ekranı için ham kamera karesi ve köşeleri de senkron tut
  const nextRawBlob = page.rawImageBlob
    ? page.rawImageBlob === page.ocrImageBlob && rotatedOcr
      ? rotatedOcr.imageBlob
      : page.rawImageBlob === page.imageBlob
        ? nextImageBlob
        : (await rotateImageBlob(page.rawImageBlob, degrees)).imageBlob
    : undefined;

  const nextCorners = page.corners
    ? rotateQuad(page.corners, degrees)
    : undefined;

  return {
    ...page,
    imageBlob: nextImageBlob,
    ocrImageBlob: rotatedOcr?.imageBlob,
    thumbnailBlob: nextThumbBlob,
    rawImageBlob: nextRawBlob,
    corners: nextCorners,
    width: nextWidth,
    height: nextHeight,
    updatedAt: Date.now(),
  };
}
