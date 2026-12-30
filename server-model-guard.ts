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

export interface SanitizedBlock {
  id: string;
  type: ValidBlockType;
  location: ValidBlockLocation;
  dir: 'ltr' | 'rtl';
  text: string;
  translation?: string;
  footnoteMarker?: string;
}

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
    .map((b, i) => {
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      const id =
        typeof b.id === 'string' && b.id.trim().length > 0
          ? b.id.trim()
          : `blk_${now}_${i}_${Math.random().toString(36).slice(2, 7)}`;
      const type = normalizeBlockType(b.type);
      const location =
        type === 'interlinear'
          ? 'interlinear'
          : normalizeBlockLocation(b.location, regionFallback);
      const dir = normalizeDirection(b.dir, text);
      const translation =
        typeof b.translation === 'string' && b.translation.trim().length > 0
          ? b.translation.trim()
          : undefined;
      const footnoteMarker =
        typeof b.footnoteMarker === 'string' && b.footnoteMarker.trim().length > 0
          ? b.footnoteMarker.trim()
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
