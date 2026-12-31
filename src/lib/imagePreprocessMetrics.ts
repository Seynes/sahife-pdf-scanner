export type OrientationHint = 'portrait_upright' | 'rotated_90_candidate' | 'unknown';
export type ResolutionGrade = 'optimal' | 'upscale_recommended' | 'low_res';

export interface ImagePreprocessMetrics {
  width: number;
  height: number;
  contrastStdDev: number;
  shadowSpread: number;
  sharpnessScore: number;
  orientationHint: OrientationHint;
  resolutionGrade: ResolutionGrade;
  recommendations: string[];
}

/**
 * Ham gri tonlama (0..255) tamponu üzerinde salt-okunur görüntü kalite
 * analizi yapar. Orijinal görüntüyü (`ocrImageBlob`) değiştirmez.
 */
export function analyzeGrayscaleBuffer(
  gray: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): ImagePreprocessMetrics {
  const total = Math.max(0, Math.min(gray.length, width * height));
  const recommendations: string[] = [];

  const minSide = Math.min(width, height);
  const resolutionGrade: ResolutionGrade =
    minSide >= 1200 ? 'optimal' : minSide >= 900 ? 'upscale_recommended' : 'low_res';

  if (resolutionGrade === 'low_res') {
    recommendations.push('Çözünürlük düşük; daha yakın veya yüksek kaliteli çekim önerilir.');
  } else if (resolutionGrade === 'upscale_recommended') {
    recommendations.push('Küçük harekeler için daha yüksek çözünürlük okuma doğruluğunu artırabilir.');
  }

  if (total === 0 || width < 4 || height < 4) {
    return {
      width,
      height,
      contrastStdDev: 0,
      shadowSpread: 0,
      sharpnessScore: 0,
      orientationHint: 'unknown',
      resolutionGrade,
      recommendations,
    };
  }

  // Ortalama ve kontrast (standart sapma)
  let sum = 0;
  for (let i = 0; i < total; i += 1) sum += gray[i];
  const mean = sum / total;

  let varSum = 0;
  for (let i = 0; i < total; i += 1) {
    const d = gray[i] - mean;
    varSum += d * d;
  }
  const contrastStdDev = Number(Math.sqrt(varSum / total).toFixed(2));
  if (contrastStdDev < 28) {
    recommendations.push('Kontrast düşük; görüntü önizlemesinde Belge Net filtresi denenebilir.');
  }

  // 4 çeyrek aydınlık farkı (gölge eşitsizliği göstergesi)
  const midX = Math.floor(width / 2);
  const midY = Math.floor(height / 2);
  const qSum = [0, 0, 0, 0];
  const qCnt = [0, 0, 0, 0];

  const rowSums = new Float64Array(height);
  const colSums = new Float64Array(width);
  let gradSum = 0;
  let gradCount = 0;

  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width;
    for (let x = 0; x < width; x += 1) {
      const val = gray[rowOff + x];
      const q = (y >= midY ? 2 : 0) + (x >= midX ? 1 : 0);
      qSum[q] += val;
      qCnt[q] += 1;
      rowSums[y] += val;
      colSums[x] += val;

      if (x > 0 && y > 0) {
        const dx = Math.abs(val - gray[rowOff + x - 1]);
        const dy = Math.abs(val - gray[rowOff - width + x]);
        gradSum += dx + dy;
        gradCount += 1;
      }
    }
  }

  const qMeans = qSum.map((s, idx) => (qCnt[idx] > 0 ? s / qCnt[idx] : mean));
  const shadowSpread = Number((Math.max(...qMeans) - Math.min(...qMeans)).toFixed(2));
  if (shadowSpread > 35) {
    recommendations.push('Sayfada gölge farkı yüksek; eşit aydınlatma veya gölge giderme önerilir.');
  }

  const sharpnessScore =
    gradCount > 0 ? Number((gradSum / gradCount).toFixed(2)) : 0;
  if (sharpnessScore < 8) {
    recommendations.push('Görüntü bulanık görünüyor; yeniden çekim OCR doğruluğunu artırır.');
  }

  // Satır/sütun projeksiyon varyansı ile basit 90° sayfa yönü sezgisi
  let rowMean = 0;
  for (let y = 0; y < height; y += 1) rowMean += rowSums[y] / width;
  rowMean /= height;
  let rowVar = 0;
  for (let y = 0; y < height; y += 1) {
    const d = rowSums[y] / width - rowMean;
    rowVar += d * d;
  }
  rowVar /= height;

  let colMean = 0;
  for (let x = 0; x < width; x += 1) colMean += colSums[x] / height;
  colMean /= width;
  let colVar = 0;
  for (let x = 0; x < width; x += 1) {
    const d = colSums[x] / height - colMean;
    colVar += d * d;
  }
  colVar /= width;

  let orientationHint: OrientationHint = 'unknown';
  if (rowVar > colVar * 1.35 && rowVar > 10) {
    orientationHint = 'portrait_upright';
  } else if (colVar > rowVar * 1.35 && colVar > 10) {
    orientationHint = 'rotated_90_candidate';
    recommendations.push('Sayfa 90° dönük olabilir; döndürme aracını kontrol edin.');
  }

  return {
    width,
    height,
    contrastStdDev,
    shadowSpread,
    sharpnessScore,
    orientationHint,
    resolutionGrade,
    recommendations,
  };
}
