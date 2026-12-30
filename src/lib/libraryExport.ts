import type { BookPage, DetectedLanguage, OcrBlock } from '../types';

export interface LibraryExportBlock {
  id: string;
  type: OcrBlock['type'];
  location: NonNullable<OcrBlock['location']>;
  dir: OcrBlock['dir'];
  footnoteMarker?: string;
  text: string;
  /** Arama/indeksleme için harekesiz ve harf birleştirilmiş kopya; asıl `text` bozulmaz. */
  normalizedText: string;
  translation: string;
}

export interface LibraryExportPage {
  pageNumber: number;
  width: number;
  height: number;
  detectedLanguage: DetectedLanguage;
  blocks: LibraryExportBlock[];
}

export interface LibraryExportPayload {
  schema: 'sahife-library-v1';
  title: string;
  exportedAt: string;
  pages: LibraryExportPage[];
}

/**
 * Arapça metni yalnızca arama/indeksleme amacıyla sadeleştirir:
 * - Harekeleri (fetha, kesre, damme, tenvin, şedde, cezm, asılı elif) kaldırır
 * - Tatweel (uzatma çizgisi) karakterini siler
 * - Elif varyantlarını (إ أ آ ا → ا), elif-i maksureyi (ى → ي) ve ta-i merbutayı (ة → ه) birleştirir
 * Not: Asıl OCR metni (`text`) hiçbir şekilde değiştirilmez.
 */
export function normalizeArabicForSearch(input: string): string {
  return input
    .replace(/[\u064B-\u065F\u0670]/g, '') // harekeler
    .replace(/\u0640/g, '') // tatweel
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Kitap sayfalarını ve yapısal bloklarını harici arama/kütüphane sistemleri için
 * `sahife-library-v1` şemasında JSON nesnesine dönüştürür.
 */
export function buildLibraryJson(
  bookTitle: string,
  pages: BookPage[],
): LibraryExportPayload {
  return {
    schema: 'sahife-library-v1',
    title: bookTitle,
    exportedAt: new Date().toISOString(),
    pages: [...pages]
      .sort((a, b) => a.order - b.order)
      .map((p) => ({
        pageNumber: p.order + 1,
        width: p.width,
        height: p.height,
        detectedLanguage: p.detectedLanguage ?? 'other',
        blocks: p.blocks.map((b: OcrBlock) => ({
          id: b.id,
          type: b.type,
          location: b.location ?? 'main',
          dir: b.dir,
          ...(b.footnoteMarker ? { footnoteMarker: b.footnoteMarker } : {}),
          text: b.text,
          normalizedText: b.dir === 'rtl' ? normalizeArabicForSearch(b.text) : b.text,
          translation: b.translation ?? '',
        })),
      })),
  };
}

/**
 * `buildLibraryJson` çıktısını indirilebilir `.json` dosyası olarak cihazda dışa aktarır.
 */
export function exportLibraryJson(bookTitle: string, pages: BookPage[]): void {
  const payload = buildLibraryJson(bookTitle, pages);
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
