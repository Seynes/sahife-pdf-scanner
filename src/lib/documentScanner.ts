import type { CV, Mat } from '@techstark/opencv-js';
import opencvUrl from '@techstark/opencv-js/dist/opencv.js?url';
import type { Point2D, QuadPoints } from '../types';
import { processCanvasToPageBlobs } from './imageUtils';

let cvPromise: Promise<CV> | null = null;

declare global {
  interface Window {
    cv?: unknown;
  }
}

/**
 * Lazily loads OpenCV.js once via Vite-bundled script asset and resolves when WASM runtime is ready.
 */
export function loadOpenCv(): Promise<CV> {
  if (cvPromise) return cvPromise;

  cvPromise = new Promise<CV>((resolve, reject) => {
    const resolveFromWindow = async () => {
      const rawCv = window.cv as
        | (CV & { then?: (cb: (val: CV) => void, errCb?: (e: unknown) => void) => void; onRuntimeInitialized?: () => void; Mat?: unknown })
        | undefined;
      if (!rawCv) {
        reject(new Error('OpenCV yüklenemedi.'));
        return;
      }

      try {
        if (typeof rawCv.then === 'function') {
          const readyCv = await (rawCv as unknown as Promise<CV>);
          resolve(readyCv);
          return;
        }
        if (rawCv.Mat) {
          resolve(rawCv);
          return;
        }
        rawCv.onRuntimeInitialized = () => {
          resolve(rawCv);
        };
      } catch (err) {
        reject(err);
      }
    };

    if (window.cv) {
      void resolveFromWindow();
      return;
    }

    const script = document.createElement('script');
    script.src = opencvUrl;
    script.async = true;
    script.onload = () => {
      void resolveFromWindow();
    };
    script.onerror = () => {
      cvPromise = null;
      reject(new Error('OpenCV betiği yüklenirken ağ hatası oluştu.'));
    };
    document.head.appendChild(script);
  });

  return cvPromise;
}

export function orderQuadCorners(points: Point2D[]): QuadPoints {
  // Sort by sum (x + y) for TL & BR, and diff (y - x) for TR & BL
  let tl = points[0];
  let br = points[0];
  let tr = points[0];
  let bl = points[0];

  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;

  for (const p of points) {
    const sum = p.x + p.y;
    const diff = p.y - p.x;
    if (sum < minSum) {
      minSum = sum;
      tl = p;
    }
    if (sum > maxSum) {
      maxSum = sum;
      br = p;
    }
    if (diff < minDiff) {
      minDiff = diff;
      tr = p;
    }
    if (diff > maxDiff) {
      maxDiff = diff;
      bl = p;
    }
  }

  return [tl, tr, br, bl];
}

function isReasonableQuad(ordered: QuadPoints, imgW: number, imgH: number): boolean {
  const [tl, tr, br, bl] = ordered;

  // Minimum side length (>= 18% of smallest frame dimension)
  const minDim = Math.min(imgW, imgH) * 0.18;
  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const bottomW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  if (topW < minDim || bottomW < minDim || leftH < minDim || rightH < minDim) {
    return false;
  }

  // Check interior angles via cosine (reject extreme skew / spikes)
  const pts = [tl, tr, br, bl];
  for (let i = 0; i < 4; i++) {
    const p0 = pts[(i + 3) % 4];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % 4];
    const v1x = p0.x - p1.x;
    const v1y = p0.y - p1.y;
    const v2x = p2.x - p1.x;
    const v2y = p2.y - p1.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 1 || len2 < 1) return false;
    const cos = Math.abs((v1x * v2x + v1y * v2y) / (len1 * len2));
    // cos > 0.58 means angle is sharper than ~54° or wider than ~126°
    if (cos > 0.58) return false;
  }

  return true;
}

function extractQuadFromEdgeMat(
  cv: CV,
  edgeMat: Mat,
  imgW: number,
  imgH: number,
): QuadPoints | null {
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  const imgArea = imgW * imgH;
  const minArea = imgArea * 0.16;
  const maxArea = imgArea * 0.96;

  try {
    cv.findContours(edgeMat, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    const candidates: Array<{ idx: number; area: number }> = [];
    for (let i = 0; i < contours.size(); i++) {
      const cnt = contours.get(i);
      const area = cv.contourArea(cnt);
      cnt.delete();
      if (area >= minArea && area <= maxArea) {
        candidates.push({ idx: i, area });
      }
    }

    candidates.sort((a, b) => b.area - a.area);

    for (const cand of candidates.slice(0, 8)) {
      const cnt = contours.get(cand.idx);
      const peri = cv.arcLength(cnt, true);
      let found: QuadPoints | null = null;

      for (const epsFactor of [0.02, 0.03, 0.015, 0.045]) {
        const approx = new cv.Mat();
        try {
          cv.approxPolyDP(cnt, approx, epsFactor * peri, true);
          if (approx.rows === 4 && cv.isContourConvex(approx)) {
            const pts: Point2D[] = [];
            for (let r = 0; r < 4; r++) {
              pts.push({
                x: approx.data32S[r * 2],
                y: approx.data32S[r * 2 + 1],
              });
            }
            const ordered = orderQuadCorners(pts);
            if (isReasonableQuad(ordered, imgW, imgH)) {
              found = ordered;
              break;
            }
          }
        } finally {
          approx.delete();
        }
      }

      cnt.delete();
      if (found) return found;
    }

    return null;
  } finally {
    contours.delete();
    hierarchy.delete();
  }
}

export interface LiveDetectionResult {
  /** Normalized [0..1] quad corners [TL, TR, BR, BL], or null if no document found */
  corners: QuadPoints | null;
  /** Laplacian variance sharpness metric (higher = sharper) */
  sharpness: number;
  /** Compact 16x16 grayscale fingerprint for same-page duplicate suppression */
  fingerprint: Uint8Array;
}

/**
 * Runs fast document quad detection, focus sharpness estimation, and perceptual fingerprint
 * on an already downscaled canvas (longest side ~360px) to keep live camera at full frame rate.
 */
export function detectDocumentOnSmallCanvas(
  cv: CV,
  smallCanvas: HTMLCanvasElement,
): LiveDetectionResult {
  const w = smallCanvas.width;
  const h = smallCanvas.height;

  const src = cv.imread(smallCanvas);
  const gray = new cv.Mat();
  const blurred = new cv.Mat();
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5));
  const edges = new cv.Mat();
  const dilated = new cv.Mat();
  const lap = new cv.Mat();
  const meanMat = new cv.Mat();
  const stdMat = new cv.Mat();
  const smallThumb = new cv.Mat();

  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);

    // 1. Focus sharpness via Laplacian variance inside central region
    const roiX = Math.floor(w * 0.12);
    const roiY = Math.floor(h * 0.12);
    const roiW = Math.max(16, Math.floor(w * 0.76));
    const roiH = Math.max(16, Math.floor(h * 0.76));
    const centerRoi = gray.roi(new cv.Rect(roiX, roiY, roiW, roiH));
    cv.Laplacian(centerRoi, lap, cv.CV_64F);
    cv.meanStdDev(lap, meanMat, stdMat);
    const stdVal = stdMat.data64F[0] ?? 0;
    const sharpness = stdVal * stdVal;
    centerRoi.delete();

    // 2. 16x16 grayscale fingerprint for same-page detection
    cv.resize(gray, smallThumb, new cv.Size(16, 16), 0, 0, cv.INTER_AREA);
    const fingerprint = new Uint8Array(smallThumb.data);

    // 3. Smooth paper text while preserving outer document boundary
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);

    // Pass A: Canny + Morphological Close/Dilate
    cv.Canny(blurred, edges, 45, 135);
    cv.dilate(edges, dilated, kernel);
    let quadPx = extractQuadFromEdgeMat(cv, dilated, w, h);

    // Pass B: Contrast-stretched / Otsu threshold contour fallback (great for pale paper on pale surface)
    if (!quadPx) {
      const morphGrad = new cv.Mat();
      const gradKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
      const thresh = new cv.Mat();
      try {
        cv.morphologyEx(blurred, morphGrad, cv.MORPH_GRADIENT, gradKernel);
        cv.threshold(morphGrad, thresh, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
        cv.morphologyEx(thresh, dilated, cv.MORPH_CLOSE, kernel);
        quadPx = extractQuadFromEdgeMat(cv, dilated, w, h);
      } finally {
        morphGrad.delete();
        gradKernel.delete();
        thresh.delete();
      }
    }

    if (!quadPx) {
      return { corners: null, sharpness, fingerprint };
    }

    const normalized: QuadPoints = [
      { x: clamp01(quadPx[0].x / w), y: clamp01(quadPx[0].y / h) },
      { x: clamp01(quadPx[1].x / w), y: clamp01(quadPx[1].y / h) },
      { x: clamp01(quadPx[2].x / w), y: clamp01(quadPx[2].y / h) },
      { x: clamp01(quadPx[3].x / w), y: clamp01(quadPx[3].y / h) },
    ];

    return { corners: normalized, sharpness, fingerprint };
  } finally {
    src.delete();
    gray.delete();
    blurred.delete();
    kernel.delete();
    edges.delete();
    dilated.delete();
    lap.delete();
    meanMat.delete();
    stdMat.delete();
    smallThumb.delete();
  }
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function averageQuadDelta(a: QuadPoints, b: QuadPoints): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    sum += Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y);
  }
  return sum / 4;
}

export function fingerprintDifference(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 255;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < len; i++) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / len;
  const meanB = sumB / len;
  let diffSum = 0;
  for (let i = 0; i < len; i++) {
    diffSum += Math.abs((a[i] - meanA) - (b[i] - meanB));
  }
  return diffSum / len;
}

export function getDefaultInsetQuad(): QuadPoints {
  return [
    { x: 0.06, y: 0.06 },
    { x: 0.94, y: 0.06 },
    { x: 0.94, y: 0.94 },
    { x: 0.06, y: 0.94 },
  ];
}

function canvasToBlobSyncQuality(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Görsel oluşturulamadı.'))),
      mimeType,
      quality,
    );
  });
}

/**
 * Warps perspective to a flat rectangle using normalized corners at full resolution.
 * Always outputs an unfiltered, full-color, full-resolution `ocrImageBlob` for OCR,
 * and optionally applies shadow reduction & text sharpening only to the display `imageBlob`.
 */
export async function warpAndEnhanceFullRes(
  rawCanvas: HTMLCanvasElement,
  corners: QuadPoints | null,
  options: { enhanceText: boolean } = { enhanceText: false },
): Promise<{
  imageBlob: Blob;
  ocrImageBlob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
  filterApplied: boolean;
}> {
  const cv = await loadOpenCv();
  const srcW = rawCanvas.width;
  const srcH = rawCanvas.height;

  const srcMat = cv.imread(rawCanvas);
  let warpedMat: Mat | null = null;

  try {
    if (corners) {
      const [tl, tr, br, bl] = corners.map((p) => ({
        x: clamp01(p.x) * srcW,
        y: clamp01(p.y) * srcH,
      }));

      const widthTop = Math.hypot(tr.x - tl.x, tr.y - tl.y);
      const widthBottom = Math.hypot(br.x - bl.x, br.y - bl.y);
      const heightLeft = Math.hypot(bl.x - tl.x, bl.y - tl.y);
      const heightRight = Math.hypot(br.x - tr.x, br.y - tr.y);

      let outW = Math.max(240, Math.round(Math.max(widthTop, widthBottom)));
      let outH = Math.max(240, Math.round(Math.max(heightLeft, heightRight)));

      const maxAllowedSide = 3400;
      const scale = Math.min(1, maxAllowedSide / Math.max(outW, outH));
      outW = Math.round(outW * scale);
      outH = Math.round(outH * scale);

      const srcTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
        tl.x,
        tl.y,
        tr.x,
        tr.y,
        br.x,
        br.y,
        bl.x,
        bl.y,
      ]);
      const dstTri = cv.matFromArray(4, 1, cv.CV_32FC2, [
        0,
        0,
        outW - 1,
        0,
        outW - 1,
        outH - 1,
        0,
        outH - 1,
      ]);
      const transform = cv.getPerspectiveTransform(srcTri, dstTri);
      warpedMat = new cv.Mat();

      try {
        cv.warpPerspective(
          srcMat,
          warpedMat,
          transform,
          new cv.Size(outW, outH),
          cv.INTER_CUBIC,
          cv.BORDER_REPLICATE,
        );
      } finally {
        srcTri.delete();
        dstTri.delete();
        transform.delete();
      }
    } else {
      warpedMat = srcMat.clone();
    }

    // 1. Unfiltered, color, full-resolution image ALWAYS saved for OCR
    const unfilteredCanvas = document.createElement('canvas');
    unfilteredCanvas.width = warpedMat.cols;
    unfilteredCanvas.height = warpedMat.rows;
    cv.imshow(unfilteredCanvas, warpedMat);
    const ocrProcessed = await processCanvasToPageBlobs(unfilteredCanvas);
    const ocrImageBlob = await canvasToBlobSyncQuality(unfilteredCanvas, 'image/jpeg', 0.94);

    if (!options.enhanceText) {
      return {
        imageBlob: ocrImageBlob,
        ocrImageBlob,
        thumbnailBlob: ocrProcessed.thumbnailBlob,
        width: unfilteredCanvas.width,
        height: unfilteredCanvas.height,
        filterApplied: false,
      };
    }

    // 2. Optional visual display filter (preserves colored ink while reducing shadows)
    const filteredMat = applyShadowRemovalAndSharpen(cv, warpedMat);
    try {
      const outCanvas = document.createElement('canvas');
      outCanvas.width = filteredMat.cols;
      outCanvas.height = filteredMat.rows;
      cv.imshow(outCanvas, filteredMat);
      const displayProcessed = await processCanvasToPageBlobs(outCanvas);
      return {
        imageBlob: displayProcessed.imageBlob,
        ocrImageBlob,
        thumbnailBlob: displayProcessed.thumbnailBlob,
        width: displayProcessed.width,
        height: displayProcessed.height,
        filterApplied: true,
      };
    } finally {
      filteredMat.delete();
    }
  } finally {
    srcMat.delete();
    if (warpedMat) warpedMat.delete();
  }
}

export async function applyOptionalFilterToBlob(
  unfilteredBlob: Blob,
  enableFilter: boolean,
): Promise<{
  imageBlob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
  filterApplied: boolean;
}> {
  const canvas = await blobToCanvas(unfilteredBlob);
  if (!enableFilter) {
    const base = await processCanvasToPageBlobs(canvas);
    return { ...base, filterApplied: false };
  }
  const cv = await loadOpenCv();
  const mat = cv.imread(canvas);
  const filteredMat = applyShadowRemovalAndSharpen(cv, mat);
  try {
    const outCanvas = document.createElement('canvas');
    outCanvas.width = filteredMat.cols;
    outCanvas.height = filteredMat.rows;
    cv.imshow(outCanvas, filteredMat);
    const res = await processCanvasToPageBlobs(outCanvas);
    return { ...res, filterApplied: true };
  } finally {
    mat.delete();
    filteredMat.delete();
  }
}

/**
 * Color-preserving shadow reduction & sharpening on the Lab lightness channel.
 * Preserves chroma (a/b) and avoids white-clipping colored ink (red rubrics, blue notes, etc.).
 */
function applyShadowRemovalAndSharpen(cv: CV, rgbaMat: Mat): Mat {
  const rgb = new cv.Mat();
  const lab = new cv.Mat();
  const channels = new cv.MatVector();
  const downL = new cv.Mat();
  const dilateL = new cv.Mat();
  const blurBgSmall = new cv.Mat();
  const bgL = new cv.Mat();
  const normL = new cv.Mat();
  const sharpBlur = new cv.Mat();
  const sharpL = new cv.Mat();
  const lut = new cv.Mat(1, 256, cv.CV_8U);
  const outRgb = new cv.Mat();
  const outRgba = new cv.Mat();

  const morphKernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9));

  try {
    cv.cvtColor(rgbaMat, rgb, cv.COLOR_RGBA2RGB);
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    cv.split(lab, channels);

    const L = channels.get(0);
    const a = channels.get(1);
    const b = channels.get(2);

    // 1. Estimate smooth illumination background on 1/4th scale
    const smallW = Math.max(32, Math.round(L.cols / 4));
    const smallH = Math.max(32, Math.round(L.rows / 4));
    cv.resize(L, downL, new cv.Size(smallW, smallH), 0, 0, cv.INTER_AREA);
    cv.dilate(downL, dilateL, morphKernel);
    cv.GaussianBlur(dilateL, blurBgSmall, new cv.Size(31, 31), 0);
    cv.resize(blurBgSmall, bgL, new cv.Size(L.cols, L.rows), 0, 0, cv.INTER_LINEAR);

    // 2. Divide L by background illumination to remove shadows gently without erasing colored ink
    cv.addWeighted(bgL, 1, bgL, 0, 1, bgL);
    cv.divide(L, bgL, normL, 238);

    // 3. Preserve colored ink lightness: only boost near-white neutral highlights, keep midtones rich
    for (let i = 0; i < 256; i++) {
      let val = i;
      if (val >= 240) {
        val = 252;
      } else if (val <= 28) {
        val = Math.max(0, Math.round(val * 0.72));
      } else {
        const t = (val - 28) / (240 - 28);
        const curved = t * t * (3 - 2 * t) * 0.16 + t * 0.84;
        val = Math.round(20 + curved * 230);
      }
      lut.data[i] = val;
    }
    cv.LUT(normL, lut, normL);

    // Protect pixels with high color saturation (colored ink) from lightness washout
    const normData = normL.data;
    const origLData = L.data;
    const aData = a.data;
    const bData = b.data;
    for (let i = 0; i < normData.length; i++) {
      const chroma = Math.abs(aData[i] - 128) + Math.abs(bData[i] - 128);
      if (chroma > 22) {
        // Blend back towards original rich ink lightness for red/blue/colored inks
        normData[i] = Math.round(normData[i] * 0.35 + origLData[i] * 0.65);
      }
    }

    // 4. Gentle Unsharp Mask to crisp up text and harakat
    cv.GaussianBlur(normL, sharpBlur, new cv.Size(3, 3), 0);
    cv.addWeighted(normL, 1.38, sharpBlur, -0.38, 0, sharpL);

    channels.set(0, sharpL);
    L.delete();
    a.delete();
    b.delete();

    cv.merge(channels, lab);
    cv.cvtColor(lab, outRgb, cv.COLOR_Lab2RGB);
    cv.cvtColor(outRgb, outRgba, cv.COLOR_RGB2RGBA);
    return outRgba.clone();
  } finally {
    rgb.delete();
    lab.delete();
    channels.delete();
    downL.delete();
    dilateL.delete();
    blurBgSmall.delete();
    bgL.delete();
    normL.delete();
    sharpBlur.delete();
    sharpL.delete();
    lut.delete();
    outRgb.delete();
    outRgba.delete();
    morphKernel.delete();
  }
}

export async function blobToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return canvas;
    } catch {
      // Fallback below
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      resolve(canvas);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Görsel canvas üzerine yüklenemedi.'));
    };
    img.src = url;
  });
}
