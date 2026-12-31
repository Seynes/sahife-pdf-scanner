import type {
  BookPage,
  DetectedLanguage,
  OcrBlock,
  OcrMode,
} from '../types';
import { blobToBase64 } from './imageUtils';
import {
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  isSupportedLanguage,
  SUPPORTED_LANGUAGE_CODES,
  type SupportedLanguage,
} from './languages';
import {
  mergeAndDeduplicateManuscriptResults,
  splitManuscriptRegions,
  type ManuscriptRegionCrop,
  type RegionOcrOutput,
} from './manuscriptProcessor';

export const MAX_CONCURRENCY = 4;
const MAX_AUTO_RETRIES = 2;

export interface DeviceBudgetHint {
  deviceMemory?: number;
  hardwareConcurrency?: number;
  viewportWidth?: number;
}

export interface OcrRunOptions {
  ocrMode?: OcrMode;
  sourceLang?: SupportedLanguage;
  targetLang?: SupportedLanguage;
  otaTranscription?: boolean;
}

export interface TranslationRunOptions {
  sourceLang?: SupportedLanguage;
  targetLang?: SupportedLanguage;
  otaTranscription?: boolean;
}

function assertAllowedLanguagePair(
  sourceLang?: SupportedLanguage,
  targetLang?: SupportedLanguage,
): { sourceLang: SupportedLanguage; targetLang: SupportedLanguage } {
  const src = sourceLang ?? DEFAULT_SOURCE_LANG;
  const tgt = targetLang ?? DEFAULT_TARGET_LANG;
  if (!isSupportedLanguage(src)) {
    throw new Error(
      `Desteklenmeyen kaynak dil: ${String(src)}. İzin verilenler: ${SUPPORTED_LANGUAGE_CODES.join(', ')}.`,
    );
  }
  if (!isSupportedLanguage(tgt)) {
    throw new Error(
      `Desteklenmeyen hedef dil: ${String(tgt)}. İzin verilenler: ${SUPPORTED_LANGUAGE_CODES.join(', ')}.`,
    );
  }
  return { sourceLang: src, targetLang: tgt };
}

function readDeviceBudget(hint?: DeviceBudgetHint): Required<DeviceBudgetHint> {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number })
      : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;
  return {
    deviceMemory: hint?.deviceMemory ?? nav?.deviceMemory ?? 8,
    hardwareConcurrency: hint?.hardwareConcurrency ?? nav?.hardwareConcurrency ?? 8,
    viewportWidth: hint?.viewportWidth ?? win?.innerWidth ?? 1280,
  };
}

/**
 * Cihaz belleği, çekirdek sayısı ve ekran genişliğine göre güvenli eşzamanlılık
 * sınırını belirler. 100+ sayfalık kitaplarda mobil bellek taşmasını önler.
 */
export function getAdaptiveConcurrency(
  ocrMode: OcrMode = 'standard',
  itemCount?: number,
  hint?: DeviceBudgetHint,
): number {
  let limit = MAX_CONCURRENCY;
  if (ocrMode === 'manuscript') {
    limit = 1;
  } else {
    const budget = readDeviceBudget(hint);
    if (budget.deviceMemory <= 2) {
      limit = 1;
    } else if (
      budget.deviceMemory <= 4 ||
      budget.hardwareConcurrency <= 4 ||
      budget.viewportWidth < 768
    ) {
      limit = 2;
    }
  }
  if (typeof itemCount === 'number') {
    return Math.max(0, Math.min(limit, itemCount));
  }
  return limit;
}

export function getManuscriptCropConcurrency(
  cropCount: number,
  hint?: DeviceBudgetHint,
): number {
  const budget = readDeviceBudget(hint);
  let limit = MAX_CONCURRENCY;
  if (budget.deviceMemory <= 2 || budget.viewportWidth < 480) {
    limit = 1;
  } else if (
    budget.deviceMemory <= 4 ||
    budget.hardwareConcurrency <= 4 ||
    budget.viewportWidth < 768
  ) {
    limit = 2;
  }
  return Math.max(0, Math.min(limit, cropCount));
}

const MIN_RETRY_AFTER_MS = 500;
const MAX_RETRY_AFTER_MS = 15_000;

export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, Math.round(seconds * 1000)));
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - Date.now();
    if (delta > 0) {
      return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, delta));
    }
  }
  return undefined;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('İşlem durduruldu.', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('İşlem durduruldu.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504 || status === 500;
}

type HttpError = Error & { status?: number; retryAfterMs?: number };

async function postOcrPayload(
  payload: {
    imageBase64: string;
    mimeType: string;
    pageNumber?: number;
    ocrMode: OcrMode;
    region?: ManuscriptRegionCrop['region'];
    sourceLang: SupportedLanguage;
    targetLang: SupportedLanguage;
    otaTranscription: boolean;
  },
  signal?: AbortSignal,
): Promise<{
  detectedLanguage: DetectedLanguage;
  blocks: OcrBlock[];
}> {
  const res = await fetch('/api/ocr', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as {
    detectedLanguage?: DetectedLanguage;
    blocks?: OcrBlock[];
    error?: string;
  };

  if (!res.ok) {
    const err = new Error(
      data.error || `Sunucu hatası (${res.status})`,
    ) as HttpError;
    err.status = res.status;
    err.retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'));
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
  signal?: AbortSignal,
): Promise<{
  detectedLanguage: DetectedLanguage;
  blocks: OcrBlock[];
}> {
  const ocrMode: OcrMode = options.ocrMode ?? 'standard';
  const { sourceLang, targetLang } = assertAllowedLanguagePair(
    options.sourceLang,
    options.targetLang,
  );
  const otaTranscription =
    typeof options.otaTranscription === 'boolean'
      ? options.otaTranscription
      : sourceLang === 'ota';

  // ALWAYS send unfiltered, full-color, full-resolution image to OCR
  const sourceBlob = page.ocrImageBlob ?? page.rawImageBlob ?? page.imageBlob;

  if (ocrMode === 'manuscript') {
    const crops = await splitManuscriptRegions(sourceBlob);
    const results: RegionOcrOutput[] = [];
    let cursor = 0;

    async function cropWorker() {
      while (cursor < crops.length) {
        if (signal?.aborted) return;
        const crop = crops[cursor++];
        if (!crop) return;

        let attempt = 0;
        while (true) {
          if (signal?.aborted) return;
          try {
            const out = await postOcrPayload(
              {
                imageBase64: crop.base64,
                mimeType: crop.mimeType,
                pageNumber: page.order + 1,
                ocrMode: 'manuscript',
                region: crop.region,
                sourceLang,
                targetLang,
                otaTranscription,
              },
              signal,
            );
            results.push({
              region: crop.region,
              detectedLanguage: out.detectedLanguage,
              blocks: out.blocks,
            });
            break;
          } catch (err) {
            if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
              return;
            }
            const httpErr = err as HttpError;
            const status = httpErr?.status ?? 0;
            if (attempt < 1 && (status === 0 || isRetryableStatus(status))) {
              attempt += 1;
              await abortableSleep(httpErr.retryAfterMs ?? 900, signal);
            } else {
              throw err;
            }
          }
        }
      }
    }

    const workers = getManuscriptCropConcurrency(crops.length);
    try {
      await Promise.all(Array.from({ length: workers }, () => cropWorker()));
    } finally {
      // Base64 kırpma tamponlarını hemen GC için serbest bırak
      crops.length = 0;
    }
    if (signal?.aborted) {
      throw new DOMException('OCR işlemi durduruldu.', 'AbortError');
    }
    return mergeAndDeduplicateManuscriptResults(results);
  }

  const imageBase64 = await blobToBase64(sourceBlob);
  const mimeType = sourceBlob.type || 'image/jpeg';

  return postOcrPayload(
    {
      imageBase64,
      mimeType,
      pageNumber: page.order + 1,
      ocrMode: 'standard',
      sourceLang,
      targetLang,
      otaTranscription,
    },
    signal,
  );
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
          const result = await requestOcrForPage(page, options, signal);
          onPageChange(page.id, {
            status: 'done',
            detectedLanguage: result.detectedLanguage,
            blocks: result.blocks,
            error: undefined,
            updatedAt: Date.now(),
          });
          completed = true;
        } catch (err) {
          if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            onPageChange(page.id, { status: 'idle', updatedAt: Date.now() });
            return;
          }
          const httpErr = err as HttpError;
          const status = httpErr?.status ?? 0;
          const canRetry =
            attempt < MAX_AUTO_RETRIES && (status === 0 || isRetryableStatus(status));
          if (canRetry) {
            attempt += 1;
            onPageChange(page.id, { retries: (page.retries ?? 0) + attempt });
            const delay = httpErr.retryAfterMs ?? (attempt === 1 ? 900 : 2200);
            await abortableSleep(delay, signal);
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

  // In manuscript mode, each page already spawns region calls, so page concurrency stays 1;
  // on constrained/mobile devices standard mode also scales down to 1–2 workers.
  const effectiveConcurrency = getAdaptiveConcurrency(
    options.ocrMode ?? 'standard',
    targetPages.length,
  );
  await Promise.all(Array.from({ length: effectiveConcurrency }, () => worker()));
}

export async function requestTurkishTranslation(
  blocks: OcrBlock[],
  signal?: AbortSignal,
  options: TranslationRunOptions = {},
): Promise<Record<string, string>> {
  if (blocks.length === 0) return {};

  const { sourceLang, targetLang } = assertAllowedLanguagePair(
    options.sourceLang,
    options.targetLang,
  );
  const otaTranscription =
    typeof options.otaTranscription === 'boolean'
      ? options.otaTranscription
      : sourceLang === 'ota';

  const res = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceLang,
      targetLang,
      otaTranscription,
      blocks: blocks.map((b) => ({
        id: b.id,
        type: b.type,
        dir: b.dir,
        text: b.text,
        footnoteMarker: b.footnoteMarker,
      })),
    }),
    signal,
  });

  const data = (await res.json().catch(() => ({}))) as {
    translations?: Record<string, string>;
    error?: string;
  };

  if (!res.ok) {
    const err = new Error(data.error || `Çeviri hatası (${res.status})`) as HttpError;
    err.status = res.status;
    err.retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'));
    throw err;
  }

  return data.translations ?? {};
}

export async function runParallelTranslationQueue(
  targetPages: BookPage[],
  onPageChange: (pageId: string, patch: Partial<BookPage>) => void,
  signal?: AbortSignal,
  options: TranslationRunOptions = {},
): Promise<void> {
  const validPages = targetPages.filter((p) => p.blocks.length > 0);
  if (validPages.length === 0) return;

  assertAllowedLanguagePair(options.sourceLang, options.targetLang);

  let cursor = 0;

  async function worker() {
    while (cursor < validPages.length) {
      if (signal?.aborted) return;
      const page = validPages[cursor++];
      if (!page) return;

      onPageChange(page.id, { translating: true, translationError: undefined });
      let attempt = 0;
      let done = false;
      while (attempt <= 1 && !done) {
        try {
          const translations = await requestTurkishTranslation(page.blocks, signal, options);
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
          done = true;
        } catch (err) {
          if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
            onPageChange(page.id, { translating: false });
            return;
          }
          const httpErr = err as HttpError;
          const status = httpErr?.status ?? 0;
          if (attempt < 1 && (status === 0 || isRetryableStatus(status))) {
            attempt += 1;
            try {
              await abortableSleep(httpErr.retryAfterMs ?? 900, signal);
            } catch {
              onPageChange(page.id, { translating: false });
              return;
            }
          } else {
            const msg = err instanceof Error ? err.message : 'Çeviri sırasında hata oluştu.';
            onPageChange(page.id, {
              translating: false,
              translationError: msg,
            });
            break;
          }
        }
      }
    }
  }

  const workerCount = getAdaptiveConcurrency('standard', validPages.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
}
