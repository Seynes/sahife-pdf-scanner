export type SupportedLanguage = 'ar' | 'ota' | 'fa' | 'tr' | 'en' | 'de' | 'bs';

export interface LanguageMeta {
  code: SupportedLanguage;
  shortLabel: string;
  label: string;
  dir: 'rtl' | 'ltr';
}

export const DEFAULT_SOURCE_LANG: SupportedLanguage = 'ar';
export const DEFAULT_TARGET_LANG: SupportedLanguage = 'tr';

/**
 * Sabit çekirdek dil kataloğu (7 dil).
 * Tüm çift yönlü kombinasyonlar desteklenir; varsayılan akış AR -> TR'dir.
 */
export const SUPPORTED_LANGUAGES: readonly LanguageMeta[] = [
  { code: 'ar', shortLabel: 'AR', label: 'Arapça', dir: 'rtl' },
  { code: 'ota', shortLabel: 'OTA', label: 'Osmanlıca', dir: 'rtl' },
  { code: 'fa', shortLabel: 'FA', label: 'Farsça', dir: 'rtl' },
  { code: 'tr', shortLabel: 'TR', label: 'Türkçe', dir: 'ltr' },
  { code: 'en', shortLabel: 'EN', label: 'İngilizce', dir: 'ltr' },
  { code: 'de', shortLabel: 'DE', label: 'Almanca', dir: 'ltr' },
  { code: 'bs', shortLabel: 'BS', label: 'Boşnakça', dir: 'ltr' },
] as const;

const LANGUAGE_MAP = new Map<SupportedLanguage, LanguageMeta>(
  SUPPORTED_LANGUAGES.map((item) => [item.code, item]),
);

export const SUPPORTED_LANGUAGE_CODES: readonly SupportedLanguage[] =
  SUPPORTED_LANGUAGES.map((item) => item.code);

export function isSupportedLanguage(value: unknown): value is SupportedLanguage {
  return typeof value === 'string' && LANGUAGE_MAP.has(value as SupportedLanguage);
}

export function getLanguageMeta(code: SupportedLanguage): LanguageMeta {
  return LANGUAGE_MAP.get(code) ?? LANGUAGE_MAP.get(DEFAULT_SOURCE_LANG)!;
}

export function getLanguageDirection(code: SupportedLanguage): 'rtl' | 'ltr' {
  return getLanguageMeta(code).dir;
}

export function buildLanguagePairLabel(
  sourceLang: SupportedLanguage = DEFAULT_SOURCE_LANG,
  targetLang: SupportedLanguage = DEFAULT_TARGET_LANG,
): string {
  return `${getLanguageMeta(sourceLang).shortLabel} → ${getLanguageMeta(targetLang).shortLabel}`;
}

export function getTranslationReferenceLabel(
  sourcePageNumber: number,
  sourceLang: SupportedLanguage = DEFAULT_SOURCE_LANG,
  targetLang: SupportedLanguage = DEFAULT_TARGET_LANG,
): string {
  if (targetLang === 'tr') {
    return `Asıl sayfa ${sourcePageNumber}'in Türkçe tercümesi`;
  }
  const srcShort = getLanguageMeta(sourceLang).shortLabel;
  const tgtMeta = getLanguageMeta(targetLang);
  return `Asıl sayfa ${sourcePageNumber} · ${srcShort} → ${tgtMeta.shortLabel} (${tgtMeta.label})`;
}

/**
 * Dil bazlı izole arama normalizasyonu:
 * - 'ar': hareke/tatweel temizliği, elif birleştirme, ى -> ي, ة -> ه; [okunamadı]/[?kelime] korunur.
 * - 'fa': Farsça harfler (ک, گ, پ, چ, ژ, ی) korunur; ة -> ه kuralı UYGULANMAZ.
 * - 'ota': transkripsiyon/imla işaretleri ve [okunamadı]/[?kelime] rozetleri bozulmaz.
 * - 'de', 'en', 'bs', 'tr': aksan ve özel karakterler (ä, ö, ü, ß, č, ć, dž, đ, š, ž, ğ, ş, ı, İ) korunur.
 */
export function normalizeTextForLanguage(
  input: string,
  lang: SupportedLanguage = DEFAULT_SOURCE_LANG,
): string {
  if (lang === 'ar') {
    return input
      .replace(/[\u064B-\u065F\u0670]/g, '') // harekeler
      .replace(/\u0640/g, '') // tatweel
      .replace(/[إأآا]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim();
  }

  if (lang === 'fa') {
    // Farsça harfleri (ک, گ, پ, چ, ژ, ی) ve ة harfini değiştirme; yalnızca hareke/tatweel/boşluk sadeleştir.
    return input
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/\u0640/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // 'ota', 'de', 'en', 'bs', 'tr': transkripsiyon, aksan ve özel karakterleri birebir koru.
  return input.replace(/\s+/g, ' ').trim();
}
