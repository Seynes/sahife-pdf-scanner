import type { BookPage } from '../types';
import {
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  getLanguageDirection,
  getLanguageMeta,
  getTranslationReferenceLabel,
  type SupportedLanguage,
} from './languages';

export type ExportPageLayout = 'single' | 'bilingual-inline' | 'alternating-ar-tr';

export interface RenderedPageSpec {
  sourcePageId: string;
  sourcePageNumber: number;
  pageNumber: number;
  role: 'original' | 'translation';
  dir: 'rtl' | 'ltr';
  title: string;
  referenceLabel?: string;
  bookTitle?: string;
  sectionHeading?: string;
  totalBlockCount: number;
  translatedBlockCount: number;
  missingTranslationCount: number;
  linkedPageNumber?: number;
}

export interface PageTranslationReport {
  sourcePageId: string;
  sourcePageNumber: number;
  sectionHeading?: string;
  totalBlocks: number;
  translatedBlocks: number;
  missingBlocks: number;
  missingBlockIds: string[];
  hasOcrUncertaintyMarkers: boolean;
}

export interface AlternatingExportAnalysis {
  totalSourcePages: number;
  totalNonEmptyPages: number;
  totalBlocks: number;
  translatedBlocks: number;
  missingBlocks: number;
  pagesWithMissingTranslations: PageTranslationReport[];
  pageReports: PageTranslationReport[];
  hasAnyMissing: boolean;
}

const OCR_MARKER_RE = /\[\?[^\]]*\]|\[okunamadı\]/i;

function resolveOriginalDirection(
  page: BookPage,
  sourceLang?: SupportedLanguage,
): 'rtl' | 'ltr' {
  if (sourceLang) return getLanguageDirection(sourceLang);
  if (page.detectedLanguage === 'tr') return 'ltr';
  if (page.detectedLanguage === 'ar') return 'rtl';
  if (page.blocks.length === 0) return 'rtl';

  const rtlCount = page.blocks.filter((b) => b.dir === 'rtl').length;
  const ltrCount = page.blocks.length - rtlCount;
  return ltrCount > rtlCount ? 'ltr' : 'rtl';
}

export function extractSectionHeading(page: BookPage): string | undefined {
  const heading = page.blocks.find(
    (b) => (b.type === 'heading' || b.type === 'subheading') && b.text.trim().length > 0,
  );
  if (!heading) return undefined;
  const cleaned = heading.text.replace(/\s+/g, ' ').trim();
  return cleaned.length > 72 ? `${cleaned.slice(0, 72)}…` : cleaned;
}

/**
 * Her BookPage için eksik tercüme, blok sayısı ve OCR belirsizlik işaretlerini analiz eder.
 * Orijinal `BookPage` veya `OcrBlock` verisini hiçbir şekilde değiştirmez.
 */
export function analyzeAlternatingExport(pages: BookPage[]): AlternatingExportAnalysis {
  const sorted = [...pages].sort((a, b) => a.order - b.order);
  const pageReports: PageTranslationReport[] = [];
  let totalBlocks = 0;
  let translatedBlocks = 0;
  let missingBlocks = 0;
  let totalNonEmptyPages = 0;

  for (const page of sorted) {
    const nonEmptyBlocks = page.blocks.filter((b) => b.text.trim().length > 0);
    if (nonEmptyBlocks.length > 0) totalNonEmptyPages += 1;

    const missingBlockIds: string[] = [];
    let pageTranslated = 0;
    let hasOcrUncertaintyMarkers = false;

    for (const blk of nonEmptyBlocks) {
      if (OCR_MARKER_RE.test(blk.text)) {
        hasOcrUncertaintyMarkers = true;
      }
      if (blk.translation && blk.translation.trim().length > 0) {
        pageTranslated += 1;
      } else {
        missingBlockIds.push(blk.id);
      }
    }

    totalBlocks += nonEmptyBlocks.length;
    translatedBlocks += pageTranslated;
    missingBlocks += missingBlockIds.length;

    pageReports.push({
      sourcePageId: page.id,
      sourcePageNumber: page.order + 1,
      sectionHeading: extractSectionHeading(page),
      totalBlocks: nonEmptyBlocks.length,
      translatedBlocks: pageTranslated,
      missingBlocks: missingBlockIds.length,
      missingBlockIds,
      hasOcrUncertaintyMarkers,
    });
  }

  return {
    totalSourcePages: sorted.length,
    totalNonEmptyPages,
    totalBlocks,
    translatedBlocks,
    missingBlocks,
    pagesWithMissingTranslations: pageReports.filter((r) => r.missingBlocks > 0),
    pageReports,
    hasAnyMissing: missingBlocks > 0,
  };
}

export interface BuildAlternatingOptions {
  bookTitle?: string;
  /** Kaynak dil (varsayılan: 'ar'). */
  sourceLang?: SupportedLanguage;
  /** Hedef dil (varsayılan: 'tr'). */
  targetLang?: SupportedLanguage;
  /** Tercümesi eksik olan sayfada hiç çeviri yoksa da asıl metin referanslı hedef sayfa üretilsin mi? */
  includeFallbackForMissing?: boolean;
  /** İçeriği tamamen boş kaynak sayfaları atla (boş sayfa üretme). Varsayılan: true. */
  skipEmptyPages?: boolean;
}

/**
 * Her kaynak BookPage için ardışık iki dışa aktarma sayfası planlar:
 * 1) Asıl metin sayfası (algılanan dile göre RTL/LTR)
 * 2) Türkçe tercüme sayfası (LTR, asıl sayfa numarası ve kitap referanslı)
 */
export function buildAlternatingPages(
  pages: BookPage[],
  options: BuildAlternatingOptions = {},
): RenderedPageSpec[] {
  const {
    bookTitle,
    sourceLang = DEFAULT_SOURCE_LANG,
    targetLang = DEFAULT_TARGET_LANG,
    includeFallbackForMissing = true,
    skipEmptyPages = true,
  } = options;

  const srcMeta = getLanguageMeta(sourceLang);
  const tgtMeta = getLanguageMeta(targetLang);

  const sorted = [...pages].sort((a, b) => a.order - b.order);
  const out: RenderedPageSpec[] = [];
  let seq = 1;

  for (const page of sorted) {
    const nonEmptyBlocks = page.blocks.filter((b) => b.text.trim().length > 0);
    if (skipEmptyPages && nonEmptyBlocks.length === 0) continue;

    const srcNo = page.order + 1;
    const origDir = resolveOriginalDirection(page, sourceLang);
    const origLabel = `Asıl (${srcMeta.shortLabel})`;
    const sectionHeading = extractSectionHeading(page);
    const translatedBlockCount = nonEmptyBlocks.filter(
      (b) => Boolean(b.translation && b.translation.trim().length > 0),
    ).length;
    const missingTranslationCount = nonEmptyBlocks.length - translatedBlockCount;

    const shouldEmitTranslationPage =
      translatedBlockCount > 0 || (includeFallbackForMissing && nonEmptyBlocks.length > 0);

    const origPageNumber = seq++;
    const trPageNumber = shouldEmitTranslationPage ? seq++ : undefined;

    out.push({
      sourcePageId: page.id,
      sourcePageNumber: srcNo,
      pageNumber: origPageNumber,
      role: 'original',
      dir: origDir,
      title: `Sayfa ${srcNo} · ${origLabel}`,
      bookTitle,
      sectionHeading,
      totalBlockCount: nonEmptyBlocks.length,
      translatedBlockCount,
      missingTranslationCount,
      linkedPageNumber: trPageNumber,
    });

    if (trPageNumber !== undefined) {
      out.push({
        sourcePageId: page.id,
        sourcePageNumber: srcNo,
        pageNumber: trPageNumber,
        role: 'translation',
        dir: tgtMeta.dir,
        title: `Sayfa ${srcNo} · Çeviri (${tgtMeta.shortLabel})`,
        referenceLabel: getTranslationReferenceLabel(srcNo, sourceLang, targetLang),
        bookTitle,
        sectionHeading,
        totalBlockCount: nonEmptyBlocks.length,
        translatedBlockCount,
        missingTranslationCount,
        linkedPageNumber: origPageNumber,
      });
    }
  }

  return out;
}
