import type {
  BookPage,
  DetectedLanguage,
  OcrBlock,
  OcrMode,
} from '../types';
import { blobToBase64 } from './imageUtils';
import {
  mergeAndDeduplicateManuscriptResults,
  splitManuscriptRegions,
  type ManuscriptRegionCrop,
  type RegionOcrOutput,
} from './manuscriptProcessor';

export const MAX_CONCURRENCY = 4;
const MAX_AUTO_RETRIES = 2;

export interface OcrRunOptions {
  ocrMode?: OcrMode;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504 || status === 500;
}

async function postOcrPayload(payload: {
  imageBase64: string;
  mimeType: string;
  pageNumber?: number;
  ocrMode: OcrMode;
  region?: ManuscriptRegionCrop['region'];
}): Promise<{
  detectedLanguage: DetectedLanguage;
  blocks: OcrBlock[];
}> {
  const res = await fetch('/api/ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    detectedLanguage?: DetectedLanguage;
    blocks?: OcrBlock[];
    error?: string;
  };

  if (!res.ok) {
    const err = new Error(
      data.error || `Sunucu hatası (${res.status})`,
    ) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return {
    detectedLanguage: data.detectedLanguage ?? 'other',
    blocks: Array.isArray(data.blocks) ? data.blocks : [],
  };
}

export async function requestOcrForPage(
  page: BookPage,
  options: OcrRunOptions = {},
): Promise<{
  detectedLanguage: DetectedLanguage;
  blocks: OcrBlock[];
}> {
  const ocrMode: OcrMode = options.ocrMode ?? 'standard';

  // ALWAYS send unfiltered, full-color, full-resolution image to OCR
  const sourceBlob = page.ocrImageBlob ?? page.rawImageBlob ?? page.imageBlob;

  if (ocrMode === 'manuscript') {
    const crops = await splitManuscriptRegions(sourceBlob);
    const results: RegionOcrOutput[] = [];
    let cursor = 0;

    async function cropWorker() {
      while (cursor < crops.length) {
        const crop = crops[cursor++];
        if (!crop) return;

        let attempt = 0;
        while (true) {
          try {
            const out = await postOcrPayload({
              imageBase64: crop.base64,
              mimeType: crop.mimeType,
              pageNumber: page.order + 1,
              ocrMode: 'manuscript',
              region: crop.region,
            });
            results.push({
              region: crop.region,
              detectedLanguage: out.detectedLanguage,
              blocks: out.blocks,
            });
            break;
          } catch (err) {
            const status = (err as { status?: number })?.status ?? 0;
            if (attempt < 1 && (status === 0 || isRetryableStatus(status))) {
              attempt += 1;
              await sleep(900);
            } else {
              throw err;
            }
          }
        }
      }
    }

    const workers = Math.min(MAX_CONCURRENCY, crops.length);
    await Promise.all(Array.from({ length: workers }, () => cropWorker()));
    return mergeAndDeduplicateManuscriptResults(results);
  }

  const imageBase64 = await blobToBase64(sourceBlob);
  const mimeType = sourceBlob.type || 'image/jpeg';

  return postOcrPayload({
    imageBase64,
    mimeType,
    pageNumber: page.order + 1,
    ocrMode: 'standard',
  });
}

export async function runParallelOcrQueue(
  targetPages: BookPage[],
  onPageChange: (pageId: string, patch: Partial<BookPage>) => void,
  signal?: AbortSignal,
  options: OcrRunOptions = {},
): Promise<void> {
  if (targetPages.length === 0) return;

  for (const p of targetPages) {
    onPageChange(p.id, { status: 'queued', error: undefined });
  }

  let cursor = 0;

  async function worker() {
    while (cursor < targetPages.length) {
      if (signal?.aborted) return;
      const index = cursor++;
      const page = targetPages[index];
      if (!page) return;

      onPageChange(page.id, { status: 'processing', error: undefined });

      let attempt = 0;
      let completed = false;

      while (attempt <= MAX_AUTO_RETRIES && !completed) {
        if (signal?.aborted) return;
        try {
          const result = await requestOcrForPage(page, options);
          onPageChange(page.id, {
            status: 'done',
            detectedLanguage: result.detectedLanguage,
            blocks: result.blocks,
            error: undefined,
            updatedAt: Date.now(),
          });
          completed = true;
        } catch (err) {
          const status = (err as { status?: number })?.status ?? 0;
          const canRetry =
            attempt < MAX_AUTO_RETRIES && (status === 0 || isRetryableStatus(status));
          if (canRetry) {
            attempt += 1;
            onPageChange(page.id, { retries: (page.retries ?? 0) + attempt });
            await sleep(attempt === 1 ? 900 : 2200);
          } else {
            const msg = err instanceof Error ? err.message : 'OCR sırasında hata oluştu.';
            onPageChange(page.id, {
              status: 'error',
              error: msg,
              retries: (page.retries ?? 0) + attempt,
              updatedAt: Date.now(),
            });
            break;
          }
        }
      }
    }
  }

  // In manuscript mode, each page already spawns up to 4 region calls, so limit page concurrency to 1–2 to respect <=4 concurrent API calls
  const effectiveConcurrency =
    options.ocrMode === 'manuscript' ? 1 : Math.min(MAX_CONCURRENCY, targetPages.length);
  await Promise.all(Array.from({ length: effectiveConcurrency }, () => worker()));
}

export async function requestTurkishTranslation(
  blocks: OcrBlock[],
): Promise<Record<string, string>> {
  if (blocks.length === 0) return {};

  const res = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      blocks: blocks.map((b) => ({
        id: b.id,
        type: b.type,
        dir: b.dir,
        text: b.text,
        footnoteMarker: b.footnoteMarker,
      })),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    translations?: Record<string, string>;
    error?: string;
  };

  if (!res.ok) {
    throw new Error(data.error || `Çeviri hatası (${res.status})`);
  }

  return data.translations ?? {};
}

export async function runParallelTranslationQueue(
  targetPages: BookPage[],
  onPageChange: (pageId: string, patch: Partial<BookPage>) => void,
): Promise<void> {
  const validPages = targetPages.filter((p) => p.blocks.length > 0);
  if (validPages.length === 0) return;

  let cursor = 0;

  async function worker() {
    while (cursor < validPages.length) {
      const page = validPages[cursor++];
      if (!page) return;

      onPageChange(page.id, { translating: true, translationError: undefined });
      try {
        const translations = await requestTurkishTranslation(page.blocks);
        const updatedBlocks = page.blocks.map((blk) => ({
          ...blk,
          translation: translations[blk.id] ?? blk.translation,
        }));
        onPageChange(page.id, {
          translating: false,
          blocks: updatedBlocks,
          translationError: undefined,
          updatedAt: Date.now(),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Çeviri sırasında hata oluştu.';
        onPageChange(page.id, {
          translating: false,
          translationError: msg,
        });
      }
    }
  }

  const workerCount = Math.min(MAX_CONCURRENCY, validPages.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
}
