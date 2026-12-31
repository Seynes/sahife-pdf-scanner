import type {
  BookPage,
  DetectedLanguage,
  KirikManaEntry,
  OcrBlock,
  SoruCevapKarti,
} from '../types';
import {
  normalizeTextForLanguage,
  type SupportedLanguage,
} from './languages';
import { getPageQualityFlags, type PageQualityFlag } from './pageQuality';

export interface LibraryExportBlock {
  id: string;
  bookId?: string;
  pageNumber?: number;
  type: OcrBlock['type'];
  location: NonNullable<OcrBlock['location']>;
  dir: OcrBlock['dir'];
  footnoteMarker?: string;
  text: string;
  /** Arama/indeksleme için harekesiz ve harf birleştirilmiş kopya; asıl `text` bozulmaz. */
  normalizedText: string;
  translation: string;
  kirikMana?: KirikManaEntry[];
  terkipNotu?: string;
  topluMana?: string;
  ilimEtiketi?: string;
  soruCevapKartlari?: SoruCevapKarti[];
}

export interface LibraryExportPage {
  bookId?: string;
  pageNumber: number;
  width: number;
  height: number;
  detectedLanguage: DetectedLanguage;
  pageQuality: PageQualityFlag[];
  ilimEtiketi?: string;
  soruCevapKartlari?: SoruCevapKarti[];
  blocks: LibraryExportBlock[];
}

export interface LibraryExportPayload {
  schema: 'sahife-library-v1';
  bookId?: string;
  title: string;
  exportedAt: string;
  pages: LibraryExportPage[];
}

const BOOK_EXT_RE = /(\.sahife\.json|\.json|\.pdf|\.epub|\.docx)$/i;

/**
 * Dosya veya kitap adından uzantıları temizleyerek kimlik kökünü döndürür.
 */
export function stripBookFileExtension(name: string): string {
  return (name || '').trim().replace(BOOK_EXT_RE, '').trim();
}

/**
 * Kitap başlığı veya dosya kökünden deterministik, çakışmaya dayanıklı `bookId` üretir.
 * Aynı başlık her cihaz ve dışa aktarımda aynı kimliği verir (`Sahife -> .sahife.json -> El-kitab -> Adab`).
 */
export function deriveBookId(source: string): string {
  const clean = stripBookFileExtension(source) || 'sahife-kitap';
  const normalized = clean.normalize('NFKC').toLowerCase();

  // FNV-1a 32-bit hash (UTF-8 baytları üzerinden, platformdan bağımsız)
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i++) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');

  const slug = clean
    .replace(/[ıİ]/g, 'i')
    .replace(/[ğĞ]/g, 'g')
    .replace(/[şŞ]/g, 's')
    .replace(/[çÇ]/g, 'c')
    .replace(/[öÖ]/g, 'o')
    .replace(/[üÜ]/g, 'u')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);

  return slug ? `book_${slug}_${hex}` : `book_${hex}`;
}

export interface ExportPrecheckSummary {
  totalPages: number;
  unreadableCount: number;
  uncertainCount: number;
  untranslatedBlocks: number;
  pageQualityCounts: Record<PageQualityFlag, number>;
  flaggedPages: number;
  hasWarnings: boolean;
}

const UNREADABLE_MARKER_RE = /\[okunamadı\]/gi;
const UNCERTAIN_WORD_RE = /\[\?[^\]\r\n]+\]/g;

/**
 * Dışa aktarma öncesi kitap sayfalarını tarayıp sade bir ön kontrol özeti üretir:
 * toplam sayfa, `[okunamadı]` ve `[?kelime]` işaret sayıları, çevrilmemiş blok
 * sayısı ve `pageQuality` bayrak dağılımı. Mevcut `BookPage` veya `OcrBlock`
 * verilerini değiştirmez.
 */
export function buildExportPrecheckSummary(pages: BookPage[]): ExportPrecheckSummary {
  let unreadableCount = 0;
  let uncertainCount = 0;
  let untranslatedBlocks = 0;
  let flaggedPages = 0;
  const pageQualityCounts: Record<PageQualityFlag, number> = {
    low_res: 0,
    empty_or_unreadable: 0,
  };

  for (const page of pages) {
    const flags = getPageQualityFlags({
      width: page.width,
      height: page.height,
      status: page.status,
      blocks: page.blocks,
    });
    if (flags.length > 0) {
      flaggedPages += 1;
      for (const flag of flags) {
        pageQualityCounts[flag] += 1;
      }
    }

    for (const block of page.blocks) {
      const text = block.text ?? '';
      if (text.trim().length > 0) {
        if (!block.translation || block.translation.trim().length === 0) {
          untranslatedBlocks += 1;
        }
        const unreadableMatches = text.match(UNREADABLE_MARKER_RE);
        if (unreadableMatches) unreadableCount += unreadableMatches.length;

        const uncertainMatches = text.match(UNCERTAIN_WORD_RE);
        if (uncertainMatches) uncertainCount += uncertainMatches.length;
      }
    }
  }

  return {
    totalPages: pages.length,
    unreadableCount,
    uncertainCount,
    untranslatedBlocks,
    pageQualityCounts,
    flaggedPages,
    hasWarnings:
      unreadableCount > 0 ||
      uncertainCount > 0 ||
      untranslatedBlocks > 0 ||
      flaggedPages > 0,
  };
}

/**
 * Arapça metni yalnızca arama/indeksleme amacıyla sadeleştirir:
 * - Harekeleri (fetha, kesre, damme, tenvin, şedde, cezm, asılı elif) kaldırır
 * - Tatweel (uzatma çizgisi) karakterini siler
 * - Elif varyantlarını (إ أ آ ا → ا), elif-i maksureyi (ى → ي) ve ta-i merbutayı (ة → ه) birleştirir
 * Not: Asıl OCR metni (`text`) hiçbir şekilde değiştirilmez.
 */
export function normalizeArabicForSearch(input: string): string {
  return normalizeTextForLanguage(input, 'ar');
}

/**
 * Kitap sayfalarını ve yapısal bloklarını harici arama/kütüphane sistemleri için
 * `sahife-library-v1` şemasında JSON nesnesine dönüştürür.
 * `sourceLang` verildiğinde ilgili dilin izole normalizasyon kuralı uygulanır
 * (ör. Farsçada `ة → ه` uygulanmaz, Osmanlıca ve Avrupa dilleri özel karakterlerini korur).
 */
export function buildLibraryJson(
  bookTitle: string,
  pages: BookPage[],
  sourceLang?: SupportedLanguage,
  explicitBookId?: string,
): LibraryExportPayload {
  const bookId = explicitBookId?.trim() || deriveBookId(bookTitle);
  return {
    schema: 'sahife-library-v1',
    bookId,
    title: bookTitle,
    exportedAt: new Date().toISOString(),
    pages: [...pages]
      .sort((a, b) => a.order - b.order)
      .map((p) => {
        const pageNumber = p.order + 1;
        return {
          bookId,
          pageNumber,
          width: p.width,
          height: p.height,
          detectedLanguage: p.detectedLanguage ?? 'other',
          pageQuality: getPageQualityFlags({
            width: p.width,
            height: p.height,
            status: p.status,
            blocks: p.blocks,
          }),
          ...(p.ilimEtiketi?.trim() ? { ilimEtiketi: p.ilimEtiketi.trim() } : {}),
          ...(p.soruCevapKartlari && p.soruCevapKartlari.length > 0
            ? { soruCevapKartlari: p.soruCevapKartlari }
            : {}),
          blocks: p.blocks.map((b: OcrBlock) => {
            const normLang: SupportedLanguage = sourceLang
              ? sourceLang
              : b.dir === 'rtl'
                ? 'ar'
                : 'tr';
            return {
              id: b.id,
              bookId,
              pageNumber,
              type: b.type,
              location: b.location ?? 'main',
              dir: b.dir,
              ...(b.footnoteMarker ? { footnoteMarker: b.footnoteMarker } : {}),
              text: b.text,
              normalizedText: normalizeTextForLanguage(b.text, normLang),
              translation: b.translation ?? '',
              ...(b.kirikMana && b.kirikMana.length > 0 ? { kirikMana: b.kirikMana } : {}),
              ...(b.terkipNotu?.trim() ? { terkipNotu: b.terkipNotu.trim() } : {}),
              ...(b.topluMana?.trim() ? { topluMana: b.topluMana.trim() } : {}),
              ...(b.ilimEtiketi?.trim() ? { ilimEtiketi: b.ilimEtiketi.trim() } : {}),
              ...(b.soruCevapKartlari && b.soruCevapKartlari.length > 0
                ? { soruCevapKartlari: b.soruCevapKartlari }
                : {}),
            };
          }),
        };
      }),
  };
}

/**
 * `buildLibraryJson` çıktısını indirilebilir `.json` dosyası olarak cihazda dışa aktarır.
 */
export function exportLibraryJson(
  bookTitle: string,
  pages: BookPage[],
  sourceLang?: SupportedLanguage,
  explicitBookId?: string,
): void {
  const payload = buildLibraryJson(bookTitle, pages, sourceLang, explicitBookId);
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const safeName =
    bookTitle
      .trim()
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '_') || 'sahife_kitap';

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.sahife.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
