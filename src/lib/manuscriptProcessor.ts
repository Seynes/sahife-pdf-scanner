import type { BlockLocation, DetectedLanguage, OcrBlock } from '../types';
import { blobToCanvas } from './documentScanner';

export interface ManuscriptRegionCrop {
  region: 'main' | 'top_margin' | 'bottom_margin' | 'right_margin' | 'left_margin';
  base64: string;
  mimeType: 'image/jpeg';
  rotationApplied: number;
}

function canvasToBase64Jpeg(canvas: HTMLCanvasElement, quality = 0.93): string {
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

/**
 * Estimates dominant text-line angle via horizontal projection profile variance
 * across candidate rotations on a compact binary ink mask (<5ms).
 * Returns angle in degrees needed to rotate lines horizontal (0 if already horizontal).
 */
function estimateDeskewAngle(cropCanvas: HTMLCanvasElement, region: ManuscriptRegionCrop['region']): number {
  const maxDim = 160;
  const scale = Math.min(1, maxDim / Math.max(cropCanvas.width, cropCanvas.height));
  const sw = Math.max(24, Math.round(cropCanvas.width * scale));
  const sh = Math.max(24, Math.round(cropCanvas.height * scale));

  const tmp = document.createElement('canvas');
  tmp.width = sw;
  tmp.height = sh;
  const ctx = tmp.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 0;
  ctx.drawImage(cropCanvas, 0, 0, sw, sh);

  const imgData = ctx.getImageData(0, 0, sw, sh).data;
  const gray = new Uint8Array(sw * sh);
  let sum = 0;
  for (let i = 0; i < sw * sh; i++) {
    const g = Math.round(
      imgData[i * 4] * 0.299 + imgData[i * 4 + 1] * 0.587 + imgData[i * 4 + 2] * 0.114,
    );
    gray[i] = g;
    sum += g;
  }

  // Ink mask: pixels noticeably darker than local/mean paper brightness
  const meanBrightness = sum / (sw * sh);
  const inkThresh = Math.max(40, meanBrightness - 28);
  const ink = new Uint8Array(sw * sh);
  let inkCount = 0;
  for (let i = 0; i < sw * sh; i++) {
    if (gray[i] < inkThresh) {
      ink[i] = 1;
      inkCount += 1;
    }
  }

  // Skip rotation if margin looks nearly blank
  if (inkCount < sw * sh * 0.012) {
    return 0;
  }

  const scoreAngle = (deg: number): number => {
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const cx = sw / 2;
    const cy = sh / 2;
    const diag = Math.ceil(Math.hypot(sw, sh));
    const rowSums = new Float64Array(diag);
    const halfDiag = diag / 2;

    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        if (ink[y * sw + x] === 0) continue;
        const ry = Math.round((x - cx) * sin + (y - cy) * cos + halfDiag);
        if (ry >= 0 && ry < diag) {
          rowSums[ry] += 1;
        }
      }
    }

    // Variance of row ink sums -> sharper peaks & valleys when lines are horizontal
    let meanRow = 0;
    for (let r = 0; r < diag; r++) meanRow += rowSums[r];
    meanRow /= diag;
    let variance = 0;
    for (let r = 0; r < diag; r++) {
      const d = rowSums[r] - meanRow;
      variance += d * d;
    }
    return variance / diag;
  };

  const zeroScore = scoreAngle(0);
  const candidates =
    region === 'right_margin' || region === 'left_margin'
      ? [90, -90, 45, -45, 30, -30]
      : [45, -45, 30, -30, 15, -15];

  let bestAngle = 0;
  let bestScore = zeroScore;

  for (const deg of candidates) {
    const s = scoreAngle(deg);
    if (s > bestScore * 1.24) {
      bestScore = s;
      bestAngle = deg;
    }
  }

  // For symmetric 90 vs -90 in vertical margins, prefer natural outer-edge reading orientation
  if (bestAngle === 90 || bestAngle === -90) {
    return region === 'right_margin' ? 90 : -90;
  }

  return bestAngle;
}

function sampleMedianPaperColor(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '#F8F5EE';
  const w = Math.min(32, canvas.width);
  const h = Math.min(32, canvas.height);
  const data = ctx.getImageData(0, 0, w, h).data;
  let r = 0;
  let g = 0;
  let b = 0;
  const count = w * h;
  for (let i = 0; i < count; i++) {
    r += data[i * 4];
    g += data[i * 4 + 1];
    b += data[i * 4 + 2];
  }
  return `rgb(${Math.round(r / count)}, ${Math.round(g / count)}, ${Math.round(b / count)})`;
}

function cropAndRotateRegion(
  fullCanvas: HTMLCanvasElement,
  rect: { x: number; y: number; w: number; h: number },
  region: ManuscriptRegionCrop['region'],
): ManuscriptRegionCrop {
  const sx = Math.max(0, Math.round(rect.x));
  const sy = Math.max(0, Math.round(rect.y));
  const sw = Math.max(32, Math.min(fullCanvas.width - sx, Math.round(rect.w)));
  const sh = Math.max(32, Math.min(fullCanvas.height - sy, Math.round(rect.h)));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = sw;
  cropCanvas.height = sh;
  const cctx = cropCanvas.getContext('2d');
  if (!cctx) throw new Error('Parça kırpma bağlamı oluşturulamadı.');
  cctx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

  const angle = region === 'main' ? 0 : estimateDeskewAngle(cropCanvas, region);

  if (angle === 0) {
    return {
      region,
      base64: canvasToBase64Jpeg(cropCanvas, 0.93),
      mimeType: 'image/jpeg',
      rotationApplied: 0,
    };
  }

  const rad = (angle * Math.PI) / 180;
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));
  const outW = Math.round(sw * absCos + sh * absSin);
  const outH = Math.round(sw * absSin + sh * absCos);

  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = outW;
  rotCanvas.height = outH;
  const rctx = rotCanvas.getContext('2d');
  if (!rctx) {
    return {
      region,
      base64: canvasToBase64Jpeg(cropCanvas, 0.93),
      mimeType: 'image/jpeg',
      rotationApplied: 0,
    };
  }

  rctx.fillStyle = sampleMedianPaperColor(cropCanvas);
  rctx.fillRect(0, 0, outW, outH);
  rctx.translate(outW / 2, outH / 2);
  rctx.rotate(rad);
  rctx.drawImage(cropCanvas, -sw / 2, -sh / 2);

  return {
    region,
    base64: canvasToBase64Jpeg(rotCanvas, 0.93),
    mimeType: 'image/jpeg',
    rotationApplied: angle,
  };
}

/**
 * Splits a full-resolution, unfiltered color manuscript image into 5 overlapping regions
 * (main text, top, bottom, right, left margins) and rotates tilted marginalia upright.
 */
export async function splitManuscriptRegions(
  unfilteredFullResBlob: Blob,
): Promise<ManuscriptRegionCrop[]> {
  const fullCanvas = await blobToCanvas(unfilteredFullResBlob);
  const W = fullCanvas.width;
  const H = fullCanvas.height;

  const specs: Array<{
    region: ManuscriptRegionCrop['region'];
    rect: { x: number; y: number; w: number; h: number };
  }> = [
    {
      region: 'main',
      rect: { x: W * 0.13, y: H * 0.11, w: W * 0.74, h: H * 0.78 },
    },
    {
      region: 'top_margin',
      rect: { x: 0, y: 0, w: W, h: H * 0.23 },
    },
    {
      region: 'bottom_margin',
      rect: { x: 0, y: H * 0.77, w: W, h: H * 0.23 },
    },
    {
      region: 'right_margin',
      rect: { x: W * 0.67, y: 0, w: W * 0.33, h: H },
    },
    {
      region: 'left_margin',
      rect: { x: 0, y: 0, w: W * 0.33, h: H },
    },
  ];

  return specs.map((s) => cropAndRotateRegion(fullCanvas, s.rect, s.region));
}

function normalizeForDedup(text: string): string {
  return text
    .replace(/\[okunamadı\]/gi, ' ')
    .replace(/\[\?([^\]]+)\]/g, '$1')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[.,;:!?()[\]{}"'«»\-_/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function tokenize(norm: string): string[] {
  return norm ? norm.split(' ').filter((t) => t.length > 0) : [];
}

function isDuplicateBlock(candidateNorm: string, candidateTokens: string[], existing: Array<{ norm: string; tokens: string[] }>): boolean {
  if (!candidateNorm || candidateTokens.length === 0) return true;

  for (const ref of existing) {
    if (!ref.norm) continue;
    if (candidateNorm === ref.norm) return true;

    // Substring containment for overlapping crop borders
    if (
      candidateNorm.length >= 10 &&
      (ref.norm.includes(candidateNorm) || candidateNorm.includes(ref.norm))
    ) {
      return true;
    }

    // Token overlap check
    const refSet = new Set(ref.tokens);
    let shared = 0;
    for (const tok of candidateTokens) {
      if (refSet.has(tok)) shared += 1;
    }
    const minLen = Math.min(candidateTokens.length, ref.tokens.length);
    if (minLen >= 3 && shared / minLen >= 0.72) {
      return true;
    }
  }

  return false;
}

export interface RegionOcrOutput {
  region: ManuscriptRegionCrop['region'];
  detectedLanguage: DetectedLanguage;
  blocks: OcrBlock[];
}

/**
 * Merges blocks from overlapping manuscript regions in logical reading order,
 * preserving main text & interlinear notes and eliminating overlapping duplicates.
 */
export function mergeAndDeduplicateManuscriptResults(
  outputs: RegionOcrOutput[],
): {
  detectedLanguage: DetectedLanguage;
  blocks: OcrBlock[];
} {
  const byRegion = new Map<ManuscriptRegionCrop['region'], RegionOcrOutput>();
  for (const out of outputs) {
    byRegion.set(out.region, out);
  }

  const mainOut = byRegion.get('main');
  const topOut = byRegion.get('top_margin');
  const rightOut = byRegion.get('right_margin');
  const leftOut = byRegion.get('left_margin');
  const bottomOut = byRegion.get('bottom_margin');

  const acceptedMeta: Array<{ norm: string; tokens: string[] }> = [];
  const mainBlocks: OcrBlock[] = [];

  // 1. Accept main region blocks first (canonical body + headings + interlinear)
  for (const blk of mainOut?.blocks ?? []) {
    const norm = normalizeForDedup(blk.text);
    const tokens = tokenize(norm);
    if (isDuplicateBlock(norm, tokens, acceptedMeta)) continue;
    acceptedMeta.push({ norm, tokens });
    mainBlocks.push({
      ...blk,
      location:
        blk.type === 'interlinear'
          ? 'interlinear'
          : blk.location ?? 'main',
    });
  }

  const filterMarginBlocks = (
    blocks: OcrBlock[] | undefined,
    defaultLoc: BlockLocation,
  ): OcrBlock[] => {
    const kept: OcrBlock[] = [];
    for (const blk of blocks ?? []) {
      const norm = normalizeForDedup(blk.text);
      const tokens = tokenize(norm);
      if (isDuplicateBlock(norm, tokens, acceptedMeta)) continue;
      acceptedMeta.push({ norm, tokens });

      // Default margin notes to 'hasiye' unless clearly heading or footnote
      const adjustedType =
        blk.type === 'paragraph' && (defaultLoc === 'right_margin' || defaultLoc === 'left_margin')
          ? 'hasiye'
          : blk.type;

      kept.push({
        ...blk,
        type: adjustedType,
        location: blk.type === 'interlinear' ? 'interlinear' : defaultLoc,
      });
    }
    return kept;
  };

  const topBlocks = filterMarginBlocks(topOut?.blocks, 'top_margin');
  const rightBlocks = filterMarginBlocks(rightOut?.blocks, 'right_margin');
  const leftBlocks = filterMarginBlocks(leftOut?.blocks, 'left_margin');
  const bottomBlocks = filterMarginBlocks(bottomOut?.blocks, 'bottom_margin');

  const merged = [
    ...topBlocks,
    ...mainBlocks,
    ...rightBlocks,
    ...leftBlocks,
    ...bottomBlocks,
  ];

  const langCounts = new Map<DetectedLanguage, number>();
  for (const out of outputs) {
    if (out.blocks.length > 0) {
      langCounts.set(
        out.detectedLanguage,
        (langCounts.get(out.detectedLanguage) ?? 0) + out.blocks.length,
      );
    }
  }

  let detectedLanguage: DetectedLanguage = mainOut?.detectedLanguage ?? 'other';
  let bestCount = -1;
  for (const [lang, count] of langCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      detectedLanguage = lang;
    }
  }

  return { detectedLanguage, blocks: merged };
}
