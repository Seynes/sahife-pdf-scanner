import {
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  isSupportedLanguage,
  SUPPORTED_LANGUAGE_CODES,
  type SupportedLanguage,
} from './src/lib/languages.ts';

export type ValidBlockType =
  | 'heading'
  | 'subheading'
  | 'paragraph'
  | 'footnote'
  | 'hasiye'
  | 'interlinear';

export type ValidBlockLocation =
  | 'main'
  | 'top_margin'
  | 'bottom_margin'
  | 'right_margin'
  | 'left_margin'
  | 'interlinear';

export type ValidOcrMode = 'standard' | 'manuscript';

export type ValidRegion =
  | 'main'
  | 'top_margin'
  | 'bottom_margin'
  | 'right_margin'
  | 'left_margin';

export type ValidMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface SanitizedBlock {
  id: string;
  type: ValidBlockType;
  location: ValidBlockLocation;
  dir: 'ltr' | 'rtl';
  text: string;
  translation?: string;
  footnoteMarker?: string;
}

export interface ValidatedOcrRequest {
  imageBase64: string;
  mimeType: ValidMimeType;
  pageNumber?: number;
  ocrMode: ValidOcrMode;
  region?: ValidRegion;
  sourceLang: SupportedLanguage;
  targetLang: SupportedLanguage;
  otaTranscription: boolean;
}

export interface ValidatedTranslateBlock {
  id: string;
  type: ValidBlockType;
  dir: 'ltr' | 'rtl';
  text: string;
  footnoteMarker?: string;
}

export interface ValidatedTranslateRequest {
  blocks: ValidatedTranslateBlock[];
  sourceLang: SupportedLanguage;
  targetLang: SupportedLanguage;
  otaTranscription: boolean;
}

export const MAX_IMAGE_BASE64_LENGTH = 34_000_000;
export const MAX_TRANSLATE_BLOCKS = 200;
export const MAX_BLOCK_TEXT_LENGTH = 20_000;
export const MAX_ID_LENGTH = 128;

/**
 * Varsayılan ücretsiz Gemini modeli. Gerekirse sunucu ortam değişkeni
 * `GEMINI_OCR_MODEL` ile kod değiştirmeden güncellenebilir.
 */
export const OCR_MODEL = process.env.GEMINI_OCR_MODEL?.trim() || 'gemini-4-hydrogen';

function hasArabicScript(text: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(text);
}

function normalizeBlockType(raw: unknown): ValidBlockType {
  if (
    raw === 'heading' ||
    raw === 'subheading' ||
    raw === 'paragraph' ||
    raw === 'footnote' ||
    raw === 'hasiye' ||
    raw === 'interlinear'
  ) {
    return raw;
  }
  return 'paragraph';
}

function normalizeBlockLocation(
  raw: unknown,
  fallback?: string,
): ValidBlockLocation {
  if (
    raw === 'main' ||
    raw === 'top_margin' ||
    raw === 'bottom_margin' ||
    raw === 'right_margin' ||
    raw === 'left_margin' ||
    raw === 'interlinear'
  ) {
    return raw;
  }
  if (
    fallback === 'top_margin' ||
    fallback === 'bottom_margin' ||
    fallback === 'right_margin' ||
    fallback === 'left_margin'
  ) {
    return fallback;
  }
  return 'main';
}

function normalizeDirection(raw: unknown, text: string): 'ltr' | 'rtl' {
  if (raw === 'rtl' || raw === 'ltr') {
    return raw;
  }
  return hasArabicScript(text) ? 'rtl' : 'ltr';
}

function isValidRegion(raw: unknown): raw is ValidRegion {
  return (
    raw === 'main' ||
    raw === 'top_margin' ||
    raw === 'bottom_margin' ||
    raw === 'right_margin' ||
    raw === 'left_margin'
  );
}

function isBase64Char(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    (code >= 48 && code <= 57) || // 0-9
    code === 43 || // +
    code === 47 || // /
    code === 61 || // =
    code === 10 || // \n
    code === 13 // \r
  );
}

function isLikelyValidBase64(input: string): boolean {
  const len = input.length;
  if (len === 0) return false;
  // 34MB'lık dizede ağır regex kullanmadan baş, orta ve son kesitleri doğrula
  const sample = 256;
  const checkSlice = (start: number, end: number) => {
    for (let i = start; i < end; i += 1) {
      if (!isBase64Char(input.charCodeAt(i))) return false;
    }
    return true;
  };
  if (len <= sample * 3) {
    return checkSlice(0, len);
  }
  const mid = Math.floor(len / 2) - Math.floor(sample / 2);
  return (
    checkSlice(0, sample) &&
    checkSlice(mid, mid + sample) &&
    checkSlice(len - sample, len)
  );
}

/**
 * `/api/ocr` istek gövdesini sıkı şema kurallarıyla doğrular.
 */
export function validateOcrRequestBody(
  body: unknown,
): { ok: true; data: ValidatedOcrRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Geçersiz istek gövdesi.' };
  }
  const rec = body as Record<string, unknown>;

  if (typeof rec.imageBase64 !== 'string' || rec.imageBase64.trim().length === 0) {
    return { ok: false, error: 'Görsel verisi eksik.' };
  }
  const imageBase64 = rec.imageBase64.trim();
  if (imageBase64.length > MAX_IMAGE_BASE64_LENGTH) {
    return { ok: false, error: 'Görsel boyutu izin verilen sınırı aşıyor.' };
  }
  // Hızlı başlangıç/karakter kontrolü (data URL prefix veya beklenmedik boşluk/kontrol engeli)
  if (imageBase64.startsWith('data:')) {
    return { ok: false, error: 'Görsel verisi ham base64 biçiminde olmalıdır.' };
  }
  if (!isLikelyValidBase64(imageBase64)) {
    return { ok: false, error: 'Görsel verisi geçerli base64 biçiminde değil.' };
  }

  const mimeType: ValidMimeType =
    rec.mimeType === 'image/png' || rec.mimeType === 'image/webp' || rec.mimeType === 'image/jpeg'
      ? rec.mimeType
      : 'image/jpeg';

  let ocrMode: ValidOcrMode = 'standard';
  if (rec.ocrMode !== undefined) {
    if (rec.ocrMode !== 'standard' && rec.ocrMode !== 'manuscript') {
      return { ok: false, error: 'Geçersiz OCR modu.' };
    }
    ocrMode = rec.ocrMode;
  }

  let region: ValidRegion | undefined;
  if (rec.region !== undefined) {
    if (!isValidRegion(rec.region)) {
      return { ok: false, error: 'Geçersiz sayfa bölgesi.' };
    }
    region = rec.region;
  }

  let sourceLang: SupportedLanguage = DEFAULT_SOURCE_LANG;
  if (rec.sourceLang !== undefined) {
    if (!isSupportedLanguage(rec.sourceLang)) {
      return {
        ok: false,
        error: `Desteklenmeyen kaynak dil. İzin verilenler: ${SUPPORTED_LANGUAGE_CODES.join(', ')}.`,
      };
    }
    sourceLang = rec.sourceLang;
  }

  let targetLang: SupportedLanguage = DEFAULT_TARGET_LANG;
  if (rec.targetLang !== undefined) {
    if (!isSupportedLanguage(rec.targetLang)) {
      return {
        ok: false,
        error: `Desteklenmeyen hedef dil. İzin verilenler: ${SUPPORTED_LANGUAGE_CODES.join(', ')}.`,
      };
    }
    targetLang = rec.targetLang;
  }

  const otaTranscription =
    typeof rec.otaTranscription === 'boolean'
      ? rec.otaTranscription
      : sourceLang === 'ota';

  const pageNumber =
    typeof rec.pageNumber === 'number' && Number.isFinite(rec.pageNumber) && rec.pageNumber > 0
      ? Math.floor(rec.pageNumber)
      : undefined;

  return {
    ok: true,
    data: {
      imageBase64,
      mimeType,
      pageNumber,
      ocrMode,
      region,
      sourceLang,
      targetLang,
      otaTranscription,
    },
  };
}

/**
 * `/api/translate` istek gövdesini doğrular ve izin verilen alanlarla sınırlar.
 */
export function validateTranslateRequestBody(
  body: unknown,
):
  | ({ ok: true } & ValidatedTranslateRequest)
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Geçersiz çeviri isteği.' };
  }
  const rec = body as Record<string, unknown>;

  let sourceLang: SupportedLanguage = DEFAULT_SOURCE_LANG;
  if (rec.sourceLang !== undefined) {
    if (!isSupportedLanguage(rec.sourceLang)) {
      return {
        ok: false,
        error: `Desteklenmeyen kaynak dil. İzin verilenler: ${SUPPORTED_LANGUAGE_CODES.join(', ')}.`,
      };
    }
    sourceLang = rec.sourceLang;
  }

  let targetLang: SupportedLanguage = DEFAULT_TARGET_LANG;
  if (rec.targetLang !== undefined) {
    if (!isSupportedLanguage(rec.targetLang)) {
      return {
        ok: false,
        error: `Desteklenmeyen hedef dil. İzin verilenler: ${SUPPORTED_LANGUAGE_CODES.join(', ')}.`,
      };
    }
    targetLang = rec.targetLang;
  }

  const otaTranscription =
    typeof rec.otaTranscription === 'boolean'
      ? rec.otaTranscription
      : sourceLang === 'ota';

  if (!Array.isArray(rec.blocks) || rec.blocks.length === 0) {
    return { ok: false, error: 'Çevrilecek metin bloğu bulunamadı.' };
  }
  if (rec.blocks.length > MAX_TRANSLATE_BLOCKS) {
    return { ok: false, error: `Tek seferde en fazla ${MAX_TRANSLATE_BLOCKS} blok çevrilebilir.` };
  }

  const out: ValidatedTranslateBlock[] = [];
  for (const item of rec.blocks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const b = item as Record<string, unknown>;
    const id = typeof b.id === 'string' ? b.id.trim().slice(0, MAX_ID_LENGTH) : '';
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!id || !text) continue;
    if (text.length > MAX_BLOCK_TEXT_LENGTH) {
      return { ok: false, error: 'Metin bloğu izin verilen uzunluk sınırını aşıyor.' };
    }
    const footnoteMarker =
      typeof b.footnoteMarker === 'string' && b.footnoteMarker.trim().length > 0
        ? b.footnoteMarker.trim().slice(0, 32)
        : undefined;
    out.push({
      id,
      type: normalizeBlockType(b.type),
      dir: normalizeDirection(b.dir, text),
      text,
      ...(footnoteMarker ? { footnoteMarker } : {}),
    });
  }

  if (out.length === 0) {
    return { ok: false, error: 'Geçerli metin bloğu bulunamadı.' };
  }
  return { ok: true, blocks: out, sourceLang, targetLang, otaTranscription };
}

/**
 * Modelden veya istemciden gelen ham blok dizisini doğrular ve güvenli tipe çevirir.
 * - `type` ve `location` yalnızca izin verilen değerleri kabul eder.
 * - `dir` eksikse metindeki Arapça karakter varlığına göre (`rtl` / `ltr`) belirlenir.
 * - Boş metinli bloklar ayıklanır ve eksik `id` değerleri çakışmasız üretilir.
 */
export function sanitizeBlocks(
  raw: unknown,
  regionFallback?: string,
): SanitizedBlock[] {
  if (!Array.isArray(raw)) return [];
  const now = Date.now();
  return raw
    .filter((b): b is Record<string, unknown> => typeof b === 'object' && b !== null)
    .slice(0, MAX_TRANSLATE_BLOCKS)
    .map((b, i) => {
      const text =
        typeof b.text === 'string' ? b.text.trim().slice(0, MAX_BLOCK_TEXT_LENGTH) : '';
      const id =
        typeof b.id === 'string' && b.id.trim().length > 0
          ? b.id.trim().slice(0, MAX_ID_LENGTH)
          : `blk_${now}_${i}_${Math.random().toString(36).slice(2, 7)}`;
      const type = normalizeBlockType(b.type);
      const location =
        type === 'interlinear'
          ? 'interlinear'
          : normalizeBlockLocation(b.location, regionFallback);
      const dir = normalizeDirection(b.dir, text);
      const translation =
        typeof b.translation === 'string' && b.translation.trim().length > 0
          ? b.translation.trim().slice(0, MAX_BLOCK_TEXT_LENGTH)
          : undefined;
      const footnoteMarker =
        typeof b.footnoteMarker === 'string' && b.footnoteMarker.trim().length > 0
          ? b.footnoteMarker.trim().slice(0, 32)
          : undefined;

      return {
        id,
        type,
        location,
        dir,
        text,
        ...(translation ? { translation } : {}),
        ...(footnoteMarker ? { footnoteMarker } : {}),
      };
    })
    .filter((b) => b.text.length > 0);
}
