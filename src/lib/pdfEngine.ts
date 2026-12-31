import { jsPDF } from 'jspdf';
import type { BlockLocation, BlockType, BookPage, ExportContentMode } from '../types';
import { buildAlternatingPages, type ExportPageLayout } from './bilingualPages';
import { SahifeError } from './errors';
import {
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  getLanguageDirection,
  type SupportedLanguage,
} from './languages';

export type PdfPageSize = 'a4' | 'a5' | 'letter' | 'original';
export type PdfMarginPreset = 'narrow' | 'normal' | 'wide';
export type PdfImageQuality = 'high' | 'balanced' | 'compact';
export type PdfRenderStrategy = 'hybrid_searchable' | 'vector_text' | 'image_only';
export type PdfExportMode =
  | 'original_image'
  | 'ocr_text'
  | 'translation'
  | 'bilingual'
  | 'alternating'
  | 'image_and_text';

export interface PdfHeaderFooterOptions {
  showHeader?: boolean;
  headerText?: string;
  showFooter?: boolean;
  footerText?: string;
  includePageNumbers?: boolean;
}

export interface PdfProgressInfo {
  phase: 'validating' | 'fonts' | 'rendering' | 'verifying' | 'saving' | 'done';
  current: number;
  total: number;
  percent: number;
  message: string;
}

export interface PdfFontBundle {
  serifBase64?: string;
  arabicBase64?: string;
}

export interface PdfExportOptions {
  exportMode?: PdfExportMode;
  pageSize?: PdfPageSize;
  marginPreset?: PdfMarginPreset;
  imageQuality?: PdfImageQuality;
  renderStrategy?: PdfRenderStrategy;
  headerFooter?: PdfHeaderFooterOptions;
  selectedPageIds?: string[];
  includeFallbackForMissing?: boolean;
  sourceLang?: SupportedLanguage;
  targetLang?: SupportedLanguage;
  signal?: AbortSignal;
  onProgress?: (info: PdfProgressInfo) => void;
  /** Üretim sonrası `%PDF-` / `%%EOF` ve mümkünse pdf.js ile yeniden açma kontrolü (varsayılan: true). */
  verifyAfterBuild?: boolean;
  /** Tarayıcı indirmesini tetikle (varsayılan: true). */
  download?: boolean;
  /** Node/test ortamında gömülü TTF fontları doğrudan bellekten geçirmek için. */
  fontBundle?: PdfFontBundle;
}

export interface PdfPageDimensionsMm {
  widthMm: number;
  heightMm: number;
  orientation: 'portrait' | 'landscape';
}

export interface PdfImageQualityProfile {
  dpiScale: number;
  jpegQuality: number;
  maxDimensionPx: number;
  compression: 'NONE' | 'FAST' | 'MEDIUM' | 'SLOW';
  label: string;
}

export interface PdfValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  targetPages: BookPage[];
}

export interface PdfIntegrityResult {
  ok: boolean;
  byteLength: number;
  hasPdfHeader: boolean;
  hasEofMarker: boolean;
  numPages?: number;
  extractedTextSample?: string;
  error?: string;
}

export interface PdfBuildResult {
  blob: Blob;
  bytes: Uint8Array;
  filename: string;
  pageCount: number;
  byteLength: number;
  embeddedFonts: boolean;
  searchableLayer: boolean;
  integrity: PdfIntegrityResult;
}

const STANDARD_PAGE_SIZES_MM: Record<Exclude<PdfPageSize, 'original'>, { w: number; h: number }> = {
  a4: { w: 210, h: 297 },
  a5: { w: 148, h: 210 },
  letter: { w: 215.9, h: 279.4 },
};

const MARGIN_PRESETS_MM: Record<PdfMarginPreset, { x: number; top: number; bottom: number }> = {
  narrow: { x: 10, top: 12, bottom: 12 },
  normal: { x: 18, top: 18, bottom: 18 },
  wide: { x: 26, top: 24, bottom: 24 },
};

const IMAGE_QUALITY_PROFILES: Record<PdfImageQuality, PdfImageQualityProfile> = {
  high: {
    dpiScale: 1.0,
    jpegQuality: 0.94,
    maxDimensionPx: 2200,
    compression: 'FAST',
    label: 'Yüksek kalite (~200 DPI)',
  },
  balanced: {
    dpiScale: 0.85,
    jpegQuality: 0.82,
    maxDimensionPx: 1650,
    compression: 'MEDIUM',
    label: 'Dengeli (önerilen)',
  },
  compact: {
    dpiScale: 0.72,
    jpegQuality: 0.66,
    maxDimensionPx: 1280,
    compression: 'SLOW',
    label: 'Kompakt (düşük boyut)',
  },
};

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const LOCATION_TEXT: Record<BlockLocation, string> = {
  main: 'Ana Metin',
  top_margin: 'Üst Kenar',
  bottom_margin: 'Alt Kenar',
  right_margin: 'Sağ Kenar',
  left_margin: 'Sol Kenar',
  interlinear: 'Satır Arası',
};

interface PdfLineItem {
  kind: BlockType;
  location?: BlockLocation;
  dir: 'ltr' | 'rtl';
  text: string;
  footnoteMarker?: string;
  isTranslation?: boolean;
  isMissingFallback?: boolean;
}

interface PdfTextUnit {
  sourcePageId?: string;
  sourcePageNumber?: number;
  pageNumber: number;
  role?: 'original' | 'translation';
  label: string;
  referenceLabel?: string;
  bookTitle?: string;
  sectionHeading?: string;
  items: PdfLineItem[];
}

function sanitizeFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_');
  return cleaned || 'sahife_kitap';
}

function toPdfBlob(bytes: Uint8Array): Blob {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: 'application/pdf' });
}

function createAbortError(): SahifeError {
  return new SahifeError({
    code: 'ABORTED',
    userMessage: 'PDF dışa aktarma işlemi iptal edildi.',
    retryable: true,
  });
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

async function yieldToMain(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
  }
}

function triggerDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * `"1-3, 5, 8-10"` biçimindeki 1-tabanlı sayfa aralığını sıralı benzersiz
 * indeks dizisine (1..totalPages) çevirir.
 */
export function parsePageRangeSelection(
  input: string,
  totalPages: number,
): { ok: boolean; pageNumbers: number[]; error?: string } {
  const trimmed = input.trim();
  if (!trimmed || totalPages <= 0) {
    return {
      ok: false,
      pageNumbers: [],
      error: totalPages <= 0 ? 'Seçilecek sayfa bulunmuyor.' : 'Geçerli bir sayfa aralığı girin (ör. 1-3, 5).',
    };
  }

  const chosen = new Set<number>();
  const parts = trimmed.split(/[,;]+/).map((p) => p.trim()).filter(Boolean);
  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1) {
        return { ok: false, pageNumbers: [], error: `Geçersiz aralık: "${part}".` };
      }
      if (start > end) {
        return { ok: false, pageNumbers: [], error: `Aralık başlangıcı bitişten büyük olamaz: "${part}".` };
      }
      if (end > totalPages) {
        return {
          ok: false,
          pageNumbers: [],
          error: `"${part}" aralığı toplam sayfa sayısını (${totalPages}) aşıyor.`,
        };
      }
      for (let i = start; i <= end; i += 1) chosen.add(i);
    } else if (/^\d+$/.test(part)) {
      const num = Number(part);
      if (num < 1 || num > totalPages) {
        return {
          ok: false,
          pageNumbers: [],
          error: `Sayfa ${num} mevcut aralık dışında (1–${totalPages}).`,
        };
      }
      chosen.add(num);
    } else {
      return { ok: false, pageNumbers: [], error: `Geçersiz ifade: "${part}". Örnek: 1-3, 5` };
    }
  }

  if (chosen.size === 0) {
    return { ok: false, pageNumbers: [], error: 'En az bir sayfa seçilmelidir.' };
  }

  return { ok: true, pageNumbers: [...chosen].sort((a, b) => a - b) };
}

export function getMarginMm(preset: PdfMarginPreset): {
  x: number;
  top: number;
  bottom: number;
} {
  return MARGIN_PRESETS_MM[preset];
}

export function getImageQualityProfile(quality: PdfImageQuality): PdfImageQualityProfile {
  return IMAGE_QUALITY_PROFILES[quality];
}

export function getPdfPageDimensionsMm(
  pageSize: PdfPageSize,
  sourceWidthPx?: number,
  sourceHeightPx?: number,
): PdfPageDimensionsMm {
  if (pageSize !== 'original') {
    const dim = STANDARD_PAGE_SIZES_MM[pageSize];
    return { widthMm: dim.w, heightMm: dim.h, orientation: 'portrait' };
  }

  if (!sourceWidthPx || !sourceHeightPx || sourceWidthPx <= 0 || sourceHeightPx <= 0) {
    return { widthMm: 210, heightMm: 297, orientation: 'portrait' };
  }

  const ratio = sourceHeightPx / sourceWidthPx;
  const clampedRatio = Math.max(0.4, Math.min(2.5, ratio));
  if (sourceWidthPx > sourceHeightPx) {
    const widthMm = 250;
    return {
      widthMm,
      heightMm: Number((widthMm * clampedRatio).toFixed(2)),
      orientation: 'landscape',
    };
  }
  const widthMm = 210;
  return {
    widthMm,
    heightMm: Number((widthMm * clampedRatio).toFixed(2)),
    orientation: 'portrait',
  };
}

export function mapLegacyContentModeToPdfMode(
  mode: ExportContentMode,
  layout: ExportPageLayout = 'single',
): PdfExportMode {
  if (mode === 'alternating' || (mode === 'bilingual' && layout === 'alternating-ar-tr')) {
    return 'alternating';
  }
  if (mode === 'bilingual') return 'bilingual';
  if (mode === 'translation') return 'translation';
  return 'ocr_text';
}

export function validatePdfExportInput(
  pages: BookPage[],
  options: Pick<PdfExportOptions, 'exportMode' | 'selectedPageIds' | 'renderStrategy'> = {},
): PdfValidationResult {
  const mode = options.exportMode ?? 'ocr_text';
  const errors: string[] = [];
  const warnings: string[] = [];

  const sorted = [...pages].sort((a, b) => a.order - b.order);
  if (sorted.length === 0) {
    return {
      ok: false,
      errors: ['PDF oluşturmak için en az bir sayfa bulunmalıdır.'],
      warnings,
      targetPages: [],
    };
  }

  const selectedIds = options.selectedPageIds;
  const targetPages =
    selectedIds && selectedIds.length > 0
      ? sorted.filter((p) => selectedIds.includes(p.id))
      : sorted;

  if (targetPages.length === 0) {
    return {
      ok: false,
      errors: ['Seçilen sayfalardan hiçbiri mevcut kitapta bulunamadı.'],
      warnings,
      targetPages: [],
    };
  }

  const requiresImages = mode === 'original_image' || mode === 'image_and_text';
  const requiresText =
    mode === 'ocr_text' ||
    mode === 'translation' ||
    mode === 'bilingual' ||
    mode === 'alternating';

  const pagesWithImage = targetPages.filter(
    (p) => p.imageBlob && p.imageBlob.size > 0,
  );
  const pagesWithText = targetPages.filter((p) =>
    p.blocks.some((b) => b.text.trim().length > 0 || Boolean(b.translation?.trim())),
  );
  const pagesWithTranslation = targetPages.filter((p) =>
    p.blocks.some((b) => Boolean(b.translation?.trim())),
  );

  if (requiresImages && pagesWithImage.length === 0) {
    errors.push('Seçilen sayfalarda geçerli görsel verisi bulunamadı.');
  } else if (requiresImages && pagesWithImage.length < targetPages.length) {
    warnings.push(
      `${targetPages.length - pagesWithImage.length} sayfada görsel eksik; bu sayfalar atlanacak.`,
    );
  }

  if (requiresText && pagesWithText.length === 0) {
    errors.push('Seçilen sayfalarda OCR metni bulunamadı. Önce OCR işlemini başlatın.');
  } else if (requiresText && pagesWithText.length < targetPages.length) {
    warnings.push(
      `${targetPages.length - pagesWithText.length} sayfada OCR metni boş; boş sayfa oluşturulmayacak.`,
    );
  }

  if (mode === 'translation' && pagesWithTranslation.length === 0 && pagesWithText.length > 0) {
    warnings.push(
      'Hiçbir sayfada tercüme bulunamadı; asıl metin yedek olarak dışa aktarılacak.',
    );
  }

  if (mode === 'image_and_text' && pagesWithText.length === 0) {
    warnings.push('Seçilen sayfalarda OCR metni yok; yalnızca sayfa görselleri eklenecek.');
  }

  if (targetPages.length > 80) {
    warnings.push(
      `${targetPages.length} sayfalık büyük PDF oluşturuluyor; düşük bellek kullanımı için "Dengeli" veya "Kompakt" kalite önerilir.`,
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    targetPages,
  };
}

/**
 * Üretilen PDF baytlarının temel `%PDF-` / `%%EOF` yapısını doğrular.
 */
export function verifyPdfStructure(bytes: Uint8Array): PdfIntegrityResult {
  const byteLength = bytes.byteLength;
  if (byteLength < 64) {
    return {
      ok: false,
      byteLength,
      hasPdfHeader: false,
      hasEofMarker: false,
      error: 'PDF dosyası geçersiz boyutta (çok küçük veya boş).',
    };
  }

  const headLen = Math.min(16, byteLength);
  let headStr = '';
  for (let i = 0; i < headLen; i += 1) {
    headStr += String.fromCharCode(bytes[i]);
  }
  const hasPdfHeader = headStr.startsWith('%PDF-');

  const tailStart = Math.max(0, byteLength - 1024);
  let tailStr = '';
  for (let i = tailStart; i < byteLength; i += 1) {
    tailStr += String.fromCharCode(bytes[i]);
  }
  const hasEofMarker = tailStr.includes('%%EOF');

  if (!hasPdfHeader || !hasEofMarker) {
    return {
      ok: false,
      byteLength,
      hasPdfHeader,
      hasEofMarker,
      error: 'PDF başlık veya bitiş imzası eksik; dosya bozuk olabilir.',
    };
  }

  return {
    ok: true,
    byteLength,
    hasPdfHeader,
    hasEofMarker,
  };
}

/**
 * Tarayıcı ortamında oluşturulan PDF'yi `pdfjs-dist` ile yeniden açarak
 * sayfa sayısının ve metin/sayfa akışının okunabilir olduğunu test eder.
 */
export async function verifyPdfBlobIntegrity(
  bytes: Uint8Array,
  expectedMinPages = 1,
): Promise<PdfIntegrityResult> {
  const baseCheck = verifyPdfStructure(bytes);
  if (!baseCheck.ok) return baseCheck;

  if (typeof window === 'undefined') {
    return baseCheck;
  }

  try {
    const pdfjsLib = await import('pdfjs-dist');
    const cloned = bytes.slice();
    const loadingTask = pdfjsLib.getDocument({
      data: cloned,
      useSystemFonts: true,
    });
    const doc = await loadingTask.promise;
    const numPages = doc.numPages;
    let extractedTextSample = '';
    if (numPages > 0) {
      const firstPage = await doc.getPage(1);
      const tc = await firstPage.getTextContent();
      extractedTextSample = tc.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .trim()
        .slice(0, 160);
      firstPage.cleanup();
    }
    await loadingTask.destroy();

    if (numPages < expectedMinPages) {
      return {
        ...baseCheck,
        ok: false,
        numPages,
        error: `PDF yeniden açıldığında beklenen sayfa sayısına ulaşılamadı (${numPages}/${expectedMinPages}).`,
      };
    }

    return {
      ...baseCheck,
      ok: true,
      numPages,
      extractedTextSample,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'PDF yeniden açılamadı.';
    return {
      ...baseCheck,
      ok: false,
      error: `PDF bütünlük testi başarısız: ${msg}`,
    };
  }
}

let cachedBrowserFonts: PdfFontBundle | null = null;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function loadBrowserFonts(signal?: AbortSignal): Promise<PdfFontBundle> {
  if (cachedBrowserFonts?.serifBase64 && cachedBrowserFonts?.arabicBase64) {
    return cachedBrowserFonts;
  }
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    return {};
  }

  const bundle: PdfFontBundle = {};
  try {
    const [serifRes, arabicRes] = await Promise.all([
      fetch('/fonts/DejaVuSerif.ttf', { signal }),
      fetch('/fonts/NotoNaskhArabic-Regular.ttf', { signal }),
    ]);
    if (serifRes.ok) {
      bundle.serifBase64 = arrayBufferToBase64(await serifRes.arrayBuffer());
    }
    if (arabicRes.ok) {
      bundle.arabicBase64 = arrayBufferToBase64(await arabicRes.arrayBuffer());
    }
    if (bundle.serifBase64 || bundle.arabicBase64) {
      cachedBrowserFonts = bundle;
    }
  } catch (err) {
    if (signal?.aborted) throw createAbortError();
    // Offline veya test ortamında sessizce canvas fallback'e düş
  }
  return bundle;
}

function registerEmbeddedFonts(
  pdf: jsPDF,
  fonts: PdfFontBundle,
): { hasSerif: boolean; hasArabic: boolean } {
  let hasSerif = false;
  let hasArabic = false;

  if (fonts.serifBase64) {
    pdf.addFileToVFS('DejaVuSerif.ttf', fonts.serifBase64);
    pdf.addFont('DejaVuSerif.ttf', 'SahifeSerif', 'normal', 'Identity-H');
    hasSerif = true;
  }
  if (fonts.arabicBase64) {
    pdf.addFileToVFS('NotoNaskhArabic.ttf', fonts.arabicBase64);
    pdf.addFont('NotoNaskhArabic.ttf', 'SahifeArabic', 'normal', 'Identity-H');
    hasArabic = true;
  }

  return { hasSerif, hasArabic };
}

function getMarginaliaPrefix(item: PdfLineItem): string {
  if (item.isTranslation) return '';
  if (item.kind === 'hasiye') {
    const locLabel =
      item.location && item.location !== 'main'
        ? ` · ${LOCATION_TEXT[item.location]}`
        : '';
    const marker = item.footnoteMarker ? ` ${item.footnoteMarker}` : '';
    return `[Haşiye${locLabel}${marker}] `;
  }
  if (item.kind === 'interlinear') {
    return '[Satır Arası Not] ';
  }
  return '';
}

function getItemPrefix(item: PdfLineItem): string {
  const missingTag = item.isMissingFallback
    ? '[Tercümesi eksik — Asıl metin] '
    : '';
  const marginalia = getMarginaliaPrefix(item);
  if (item.kind === 'footnote' && item.footnoteMarker) {
    return `${missingTag}[${item.footnoteMarker}] `;
  }
  if (missingTag && marginalia) return `${missingTag}${marginalia}`;
  return missingTag || marginalia;
}

function collectPageItems(
  page: BookPage,
  mode: 'original' | 'translation' | 'bilingual',
  targetDir: 'ltr' | 'rtl',
): PdfLineItem[] {
  const items: PdfLineItem[] = [];
  for (const blk of page.blocks) {
    const orig = blk.text.trim();
    const tr = blk.translation?.trim();
    if (mode === 'original') {
      if (orig) {
        items.push({
          kind: blk.type,
          location: blk.location,
          dir: blk.dir,
          text: orig,
          footnoteMarker: blk.footnoteMarker,
        });
      }
    } else if (mode === 'translation') {
      const txt = tr || orig;
      if (txt) {
        items.push({
          kind: blk.type,
          location: blk.location,
          dir: tr ? targetDir : blk.dir,
          text: txt,
          footnoteMarker: blk.footnoteMarker,
          isTranslation: Boolean(tr),
          isMissingFallback: !tr && Boolean(orig),
        });
      }
    } else {
      if (orig) {
        items.push({
          kind: blk.type,
          location: blk.location,
          dir: blk.dir,
          text: orig,
          footnoteMarker: blk.footnoteMarker,
        });
      }
      if (tr && tr !== orig) {
        items.push({
          kind:
            blk.type === 'footnote'
              ? 'footnote'
              : blk.type === 'hasiye'
                ? 'hasiye'
                : blk.type === 'interlinear'
                  ? 'interlinear'
                  : 'paragraph',
          location: blk.location,
          dir: targetDir,
          text: tr,
          footnoteMarker: blk.footnoteMarker,
          isTranslation: true,
        });
      }
    }
  }
  return items;
}

function buildTextUnits(
  pages: BookPage[],
  mode: PdfExportMode,
  projectTitle: string,
  includeFallbackForMissing: boolean,
  sourceLang: SupportedLanguage,
  targetLang: SupportedLanguage,
): PdfTextUnit[] {
  const sorted = [...pages].sort((a, b) => a.order - b.order);
  const targetDir = getLanguageDirection(targetLang);

  if (mode === 'alternating') {
    const byId = new Map(sorted.map((p) => [p.id, p]));
    const specs = buildAlternatingPages(sorted, {
      bookTitle: projectTitle,
      sourceLang,
      targetLang,
      includeFallbackForMissing,
      skipEmptyPages: true,
    });
    const units: PdfTextUnit[] = [];
    for (const spec of specs) {
      const page = byId.get(spec.sourcePageId);
      if (!page) continue;
      if (spec.role === 'original') {
        const items = collectPageItems(page, 'original', targetDir);
        if (items.length === 0) continue;
        units.push({
          sourcePageId: spec.sourcePageId,
          sourcePageNumber: spec.sourcePageNumber,
          pageNumber: spec.pageNumber,
          role: 'original',
          label: spec.title,
          bookTitle: spec.bookTitle,
          sectionHeading: spec.sectionHeading,
          items,
        });
      } else {
        const items: PdfLineItem[] = [];
        for (const blk of page.blocks) {
          const orig = blk.text.trim();
          const tr = blk.translation?.trim();
          if (tr) {
            items.push({
              kind: blk.type,
              location: blk.location,
              dir: targetDir,
              text: tr,
              footnoteMarker: blk.footnoteMarker,
              isTranslation: true,
            });
          } else if (includeFallbackForMissing && orig) {
            items.push({
              kind: blk.type,
              location: blk.location,
              dir: blk.dir,
              text: orig,
              footnoteMarker: blk.footnoteMarker,
              isMissingFallback: true,
            });
          }
        }
        if (items.length === 0) continue;
        units.push({
          sourcePageId: spec.sourcePageId,
          sourcePageNumber: spec.sourcePageNumber,
          pageNumber: spec.pageNumber,
          role: 'translation',
          label: spec.title,
          referenceLabel: spec.referenceLabel,
          bookTitle: spec.bookTitle,
          sectionHeading: spec.sectionHeading,
          items,
        });
      }
    }
    return units;
  }

  const mappedMode =
    mode === 'translation'
      ? 'translation'
      : mode === 'bilingual' || mode === 'image_and_text'
        ? 'bilingual'
        : 'original';

  return sorted
    .map((page, idx) => ({
      sourcePageId: page.id,
      sourcePageNumber: page.order + 1,
      pageNumber: idx + 1,
      label: `Sayfa ${page.order + 1}`,
      items: collectPageItems(page, mappedMode, targetDir),
    }))
    .filter((u) => u.items.length > 0);
}

function wrapTextForCanvas(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
      } else if (currentLine) {
        lines.push(currentLine);
        currentLine = word;
      } else {
        lines.push(word);
        currentLine = '';
      }
    }
    if (currentLine) lines.push(currentLine);
  }
  return lines;
}

function addTextLayerLine(
  pdf: jsPDF,
  line: string,
  xMm: number,
  yMm: number,
  fontSizePt: number,
  isRtl: boolean,
  hasSerif: boolean,
  hasArabic: boolean,
  invisible: boolean,
): void {
  const cleaned = line.trim();
  if (!cleaned) return;
  const containsArabic = ARABIC_SCRIPT_RE.test(cleaned);
  if (containsArabic && hasArabic) {
    pdf.setFont('SahifeArabic', 'normal');
  } else if (hasSerif) {
    pdf.setFont('SahifeSerif', 'normal');
  } else {
    // Gömülü font yoksa Türkçe/Arapça karakterleri bozmamak için metin katmanı ekleme
    if (containsArabic) return;
    pdf.setFont('helvetica', 'normal');
  }

  pdf.setFontSize(fontSizePt);
  pdf.text(cleaned, xMm, yMm, {
    align: isRtl ? 'right' : 'left',
    ...(invisible ? { renderingMode: 'invisible' as const } : {}),
  });
}

async function blobToDataUrlCompressed(
  blob: Blob,
  profile: PdfImageQualityProfile,
  signal?: AbortSignal,
): Promise<{ dataUrl: string; width: number; height: number }> {
  assertNotAborted(signal);
  const url = URL.createObjectURL(blob);
  const canvas = document.createElement('canvas');
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Sayfa görseli okunamadı.'));
      el.src = url;
    });
    assertNotAborted(signal);

    const naturalW = img.naturalWidth || img.width || 1200;
    const naturalH = img.naturalHeight || img.height || 1600;
    const maxDim = profile.maxDimensionPx;
    const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));

    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Görsel dönüştürme bağlamı başlatılamadı.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', profile.jpegQuality);
    return { dataUrl, width: targetW, height: targetH };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    URL.revokeObjectURL(url);
  }
}

function drawVectorHeaderFooter(
  pdf: jsPDF,
  pageDim: PdfPageDimensionsMm,
  margins: { x: number; top: number; bottom: number },
  headerFooter: PdfHeaderFooterOptions,
  headerLabel: string | undefined,
  pageNum: number,
  hasSerif: boolean,
): void {
  const fontName = hasSerif ? 'SahifeSerif' : 'helvetica';
  pdf.setFont(fontName, 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(100, 116, 139);

  if (headerFooter.showHeader && (headerFooter.headerText?.trim() || headerLabel)) {
    const text = headerFooter.headerText?.trim() || headerLabel || '';
    pdf.text(text, pageDim.widthMm / 2, Math.max(7, margins.top * 0.55), {
      align: 'center',
    });
  }

  const footerParts: string[] = [];
  if (headerFooter.showFooter && headerFooter.footerText?.trim()) {
    footerParts.push(headerFooter.footerText.trim());
  }
  if (headerFooter.includePageNumbers !== false) {
    footerParts.push(String(pageNum));
  }
  if (footerParts.length > 0) {
    pdf.text(
      footerParts.join(' · '),
      pageDim.widthMm / 2,
      pageDim.heightMm - Math.max(6, margins.bottom * 0.45),
      { align: 'center' },
    );
  }
}

/**
 * Node.js ve tarayıcı uyumlu, gömülü Unicode TTF fontlu saf metin PDF üreticisi.
 * Türkçe karakterleri (`İ, ı, ğ, ş, ç, ö, ü`) ve Arapça UTF-8 katmanını
 * doğrudan aranabilir/seçilebilir PDF olarak yazar.
 */
export function generateVectorUnicodePdfBytes(
  projectTitle: string,
  pages: BookPage[],
  options: PdfExportOptions = {},
): { bytes: Uint8Array; pageCount: number; embeddedFonts: boolean } {
  const pageSize = options.pageSize ?? 'a4';
  const marginPreset = options.marginPreset ?? 'normal';
  const margins = getMarginMm(marginPreset);
  const mode = options.exportMode ?? 'ocr_text';
  const sourceLang = options.sourceLang ?? DEFAULT_SOURCE_LANG;
  const targetLang = options.targetLang ?? DEFAULT_TARGET_LANG;
  const includeFallbackForMissing = options.includeFallbackForMissing ?? true;
  const headerFooter: PdfHeaderFooterOptions = {
    showHeader: options.headerFooter?.showHeader ?? false,
    headerText: options.headerFooter?.headerText,
    showFooter: options.headerFooter?.showFooter ?? false,
    footerText: options.headerFooter?.footerText,
    includePageNumbers: options.headerFooter?.includePageNumbers ?? true,
  };

  const firstPage = pages[0];
  const baseDim = getPdfPageDimensionsMm(pageSize, firstPage?.width, firstPage?.height);
  const pdf = new jsPDF({
    orientation: baseDim.orientation,
    unit: 'mm',
    format: [baseDim.widthMm, baseDim.heightMm],
    compress: true,
  });
  pdf.setProperties({
    title: projectTitle,
    creator: 'Sahife',
  });

  const { hasSerif, hasArabic } = options.fontBundle
    ? registerEmbeddedFonts(pdf, options.fontBundle)
    : { hasSerif: false, hasArabic: false };

  const contentW = baseDim.widthMm - margins.x * 2;
  const maxY = baseDim.heightMm - margins.bottom;
  let y = margins.top;
  let pageCount = 1;

  const drawTitle = () => {
    pdf.setFont(hasSerif ? 'SahifeSerif' : 'helvetica', 'normal');
    pdf.setFontSize(17);
    pdf.setTextColor(16, 36, 61);
    const titleLines = pdf.splitTextToSize(projectTitle, contentW) as string[];
    for (const ln of titleLines) {
      pdf.text(ln, margins.x, y);
      y += 7.5;
    }
    pdf.setDrawColor(226, 232, 240);
    pdf.line(margins.x, y + 1, baseDim.widthMm - margins.x, y + 1);
    y += 7;
  };

  drawTitle();

  const units = buildTextUnits(
    pages,
    mode === 'original_image' ? 'ocr_text' : mode,
    projectTitle,
    includeFallbackForMissing,
    sourceLang,
    targetLang,
  );

  let currentHeaderLabel: string | undefined;

  const finishAndAddPage = (nextLabel?: string) => {
    drawVectorHeaderFooter(pdf, baseDim, margins, headerFooter, currentHeaderLabel, pageCount, hasSerif);
    pdf.addPage([baseDim.widthMm, baseDim.heightMm], baseDim.orientation);
    pageCount += 1;
    y = margins.top;
    currentHeaderLabel = nextLabel;
  };

  units.forEach((unit, unitIdx) => {
    assertNotAborted(options.signal);
    const label = unit.referenceLabel
      ? [unit.bookTitle || projectTitle, unit.referenceLabel, unit.sectionHeading]
          .filter(Boolean)
          .join(' · ')
      : unit.label;

    if (unitIdx > 0) {
      finishAndAddPage(label);
    } else {
      currentHeaderLabel = label;
    }

    pdf.setFont(hasSerif ? 'SahifeSerif' : 'helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(8, 127, 115);
    pdf.text(label, margins.x, y);
    y += 6;

    for (const item of unit.items) {
      const isRtl = item.dir === 'rtl';
      const fontSize =
        item.kind === 'heading' ? 14 : item.kind === 'subheading' ? 12 : item.kind === 'footnote' ? 8.5 : 10.5;
      const lineH = fontSize * 0.56;
      const fullText = `${getItemPrefix(item)}${item.text}`;
      const containsArabic = ARABIC_SCRIPT_RE.test(fullText);

      if (containsArabic && hasArabic) {
        pdf.setFont('SahifeArabic', 'normal');
      } else if (hasSerif) {
        pdf.setFont('SahifeSerif', 'normal');
      } else {
        pdf.setFont('helvetica', 'normal');
      }
      pdf.setFontSize(fontSize);
      pdf.setTextColor(item.isTranslation ? 51 : 15, item.isTranslation ? 65 : 23, item.isTranslation ? 85 : 42);

      const wrapped = pdf.splitTextToSize(fullText, contentW) as string[];
      for (const ln of wrapped) {
        if (y + lineH > maxY) {
          finishAndAddPage(`${label} (devam)`);
        }
        addTextLayerLine(
          pdf,
          ln,
          isRtl ? baseDim.widthMm - margins.x : margins.x,
          y,
          fontSize,
          isRtl,
          hasSerif,
          hasArabic,
          false,
        );
        y += lineH;
      }
      y += item.kind === 'footnote' ? 2 : 3.5;
    }
  });

  drawVectorHeaderFooter(pdf, baseDim, margins, headerFooter, currentHeaderLabel, pageCount, hasSerif);
  const bytes = new Uint8Array(pdf.output('arraybuffer'));
  return {
    bytes,
    pageCount,
    embeddedFonts: hasSerif || hasArabic,
  };
}

/**
 * Sahife Profesyonel PDF Belge Motoru (tarayıcı).
 * - Tüm 6 dışa aktarma modunu destekler (`original_image`, `ocr_text`, `translation`, `bilingual`, `alternating`, `image_and_text`).
 * - Arapça harf/hareke doğruluğunu HarfBuzz canvas katmanıyla korurken gömülü TTF fontlu
 *   görünmez metin katmanıyla aranabilir ve seçilebilir PDF üretir.
 * - İlerleme bildirimi, iptal (`AbortSignal`), bellek temizliği ve yeniden açma testi içerir.
 */
export async function generateProfessionalPdf(
  projectTitle: string,
  pages: BookPage[],
  options: PdfExportOptions = {},
): Promise<PdfBuildResult> {
  const mode = options.exportMode ?? 'ocr_text';
  const pageSize = options.pageSize ?? 'a4';
  const marginPreset = options.marginPreset ?? 'normal';
  const imageQuality = options.imageQuality ?? 'balanced';
  const renderStrategy = options.renderStrategy ?? 'hybrid_searchable';
  const sourceLang = options.sourceLang ?? DEFAULT_SOURCE_LANG;
  const targetLang = options.targetLang ?? DEFAULT_TARGET_LANG;
  const includeFallbackForMissing = options.includeFallbackForMissing ?? true;
  const verifyAfterBuild = options.verifyAfterBuild ?? true;
  const shouldDownload = options.download ?? true;
  const headerFooter: PdfHeaderFooterOptions = {
    showHeader: options.headerFooter?.showHeader ?? false,
    headerText: options.headerFooter?.headerText,
    showFooter: options.headerFooter?.showFooter ?? false,
    footerText: options.headerFooter?.footerText,
    includePageNumbers: options.headerFooter?.includePageNumbers ?? true,
  };

  const emitProgress = (info: PdfProgressInfo) => {
    options.onProgress?.(info);
  };

  emitProgress({
    phase: 'validating',
    current: 0,
    total: 1,
    percent: 4,
    message: 'Sayfalar ve dışa aktarma ayarları doğrulanıyor...',
  });
  assertNotAborted(options.signal);

  const validation = validatePdfExportInput(pages, {
    exportMode: mode,
    selectedPageIds: options.selectedPageIds,
    renderStrategy,
  });
  if (!validation.ok) {
    throw new SahifeError({
      code: 'VALIDATION_ERROR',
      userMessage: validation.errors[0] || 'PDF doğrulaması başarısız.',
    });
  }

  const targetPages = validation.targetPages;
  const profile = getImageQualityProfile(imageQuality);
  const marginsMm = getMarginMm(marginPreset);

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }
  assertNotAborted(options.signal);

  emitProgress({
    phase: 'fonts',
    current: 0,
    total: 1,
    percent: 10,
    message: 'Unicode ve Arapça fontları hazırlanıyor...',
  });

  const needsEmbeddedFonts = renderStrategy !== 'image_only' && mode !== 'original_image';
  const fontBundle = options.fontBundle ?? (needsEmbeddedFonts ? await loadBrowserFonts(options.signal) : {});
  assertNotAborted(options.signal);

  const firstPage = targetPages[0];
  const initialDim = getPdfPageDimensionsMm(pageSize, firstPage?.width, firstPage?.height);
  const pdf = new jsPDF({
    orientation: initialDim.orientation,
    unit: 'mm',
    format: [initialDim.widthMm, initialDim.heightMm],
    compress: true,
  });
  pdf.setProperties({
    title: projectTitle,
    creator: 'Sahife',
  });

  const { hasSerif, hasArabic } = needsEmbeddedFonts
    ? registerEmbeddedFonts(pdf, fontBundle)
    : { hasSerif: false, hasArabic: false };
  const searchableLayer = needsEmbeddedFonts && (hasSerif || hasArabic);

  // Pure vector shortcut when explicitly chosen and content is Turkish/LTR-only
  const hasAnyArabic = targetPages.some((p) =>
    p.blocks.some(
      (b) =>
        ARABIC_SCRIPT_RE.test(b.text) ||
        (mode !== 'original_image' && b.translation && ARABIC_SCRIPT_RE.test(b.translation)),
    ),
  );
  if (
    renderStrategy === 'vector_text' &&
    mode !== 'original_image' &&
    mode !== 'image_and_text' &&
    !hasAnyArabic &&
    hasSerif
  ) {
    emitProgress({
      phase: 'rendering',
      current: 1,
      total: 1,
      percent: 65,
      message: 'Seçilebilir vektör metin PDF oluşturuluyor...',
    });
    const vec = generateVectorUnicodePdfBytes(projectTitle, targetPages, {
      ...options,
      fontBundle,
    });
    const integrity = verifyAfterBuild
      ? await verifyPdfBlobIntegrity(vec.bytes, 1)
      : verifyPdfStructure(vec.bytes);
    if (!integrity.ok) {
      throw new SahifeError({
        code: 'PDF_ERROR',
        userMessage: integrity.error || 'PDF doğrulaması başarısız.',
      });
    }
    const blob = toPdfBlob(vec.bytes);
    const filename = `${sanitizeFilename(projectTitle)}.pdf`;
    if (shouldDownload) triggerDownload(blob, filename);
    emitProgress({
      phase: 'done',
      current: vec.pageCount,
      total: vec.pageCount,
      percent: 100,
      message: `${vec.pageCount} sayfalık PDF hazırlandı.`,
    });
    return {
      blob,
      bytes: vec.bytes,
      filename,
      pageCount: vec.pageCount,
      byteLength: vec.bytes.byteLength,
      embeddedFonts: vec.embeddedFonts,
      searchableLayer: true,
      integrity,
    };
  }

  let pdfPageCount = 0;

  const addOriginalImagePage = async (page: BookPage, displayIndex: number, totalSteps: number) => {
    assertNotAborted(options.signal);
    const sourceBlob = page.imageBlob;
    if (!sourceBlob || sourceBlob.size === 0) return;

    const { dataUrl, width, height } = await blobToDataUrlCompressed(
      sourceBlob,
      profile,
      options.signal,
    );
    const pageDim = getPdfPageDimensionsMm(pageSize, width, height);
    if (pdfPageCount > 0) {
      pdf.addPage([pageDim.widthMm, pageDim.heightMm], pageDim.orientation);
    }
    pdfPageCount += 1;

    const availW = pageDim.widthMm - marginsMm.x * 2;
    const availH = pageDim.heightMm - marginsMm.top - marginsMm.bottom;
    const imgRatio = height / width;
    let drawW = availW;
    let drawH = drawW * imgRatio;
    if (drawH > availH) {
      drawH = availH;
      drawW = drawH / imgRatio;
    }
    const offsetX = marginsMm.x + (availW - drawW) / 2;
    const offsetY = marginsMm.top + (availH - drawH) / 2;

    pdf.addImage(dataUrl, 'JPEG', offsetX, offsetY, drawW, drawH, undefined, profile.compression);

    if (mode === 'original_image' || headerFooter.showHeader || headerFooter.showFooter || headerFooter.includePageNumbers !== false) {
      drawVectorHeaderFooter(
        pdf,
        pageDim,
        marginsMm,
        headerFooter,
        `Sayfa ${page.order + 1}`,
        pdfPageCount,
        hasSerif,
      );
    }

    // Görüntü üzerine görünmez aranabilir metin katmanı (image_and_text veya karma strateji)
    if (searchableLayer && mode === 'image_and_text' && page.blocks.length > 0) {
      let layerY = marginsMm.top + 8;
      for (const blk of page.blocks) {
        if (layerY > pageDim.heightMm - marginsMm.bottom) break;
        addTextLayerLine(
          pdf,
          blk.text.slice(0, 120),
          blk.dir === 'rtl' ? pageDim.widthMm - marginsMm.x : marginsMm.x,
          layerY,
          8,
          blk.dir === 'rtl',
          hasSerif,
          hasArabic,
          true,
        );
        layerY += 5;
      }
    }

    emitProgress({
      phase: 'rendering',
      current: displayIndex,
      total: totalSteps,
      percent: Math.min(90, 14 + Math.round((displayIndex / Math.max(1, totalSteps)) * 74)),
      message: `Sayfa ${displayIndex} / ${totalSteps} işleniyor...`,
    });
    await yieldToMain();
  };

  // Pure original_image mode
  if (mode === 'original_image') {
    for (let i = 0; i < targetPages.length; i += 1) {
      await addOriginalImagePage(targetPages[i], i + 1, targetPages.length);
    }
  } else {
    // Hybrid HarfBuzz Canvas + Invisible Searchable Unicode Text Layer
    const textUnits = buildTextUnits(
      targetPages,
      mode,
      projectTitle,
      includeFallbackForMissing,
      sourceLang,
      targetLang,
    );

    const unitsByPageId = new Map<string, PdfTextUnit[]>();
    if (mode === 'image_and_text') {
      for (const u of textUnits) {
        if (!u.sourcePageId) continue;
        const arr = unitsByPageId.get(u.sourcePageId) ?? [];
        arr.push(u);
        unitsByPageId.set(u.sourcePageId, arr);
      }
    }

    const renderTextUnitPages = async (
      unit: PdfTextUnit,
      includeTitleBanner: boolean,
      stepIndex: number,
      totalSteps: number,
    ) => {
      assertNotAborted(options.signal);
      if (unit.items.length === 0) return;

      const pageDim = getPdfPageDimensionsMm(pageSize);
      const pxPerMm = 5.9 * profile.dpiScale;
      const PAGE_W = Math.max(600, Math.round(pageDim.widthMm * pxPerMm));
      const PAGE_H = Math.max(800, Math.round(pageDim.heightMm * pxPerMm));
      const MARGIN_X = Math.round(marginsMm.x * pxPerMm);
      const MARGIN_TOP = Math.round(marginsMm.top * pxPerMm);
      const MARGIN_BOTTOM = Math.round(marginsMm.bottom * pxPerMm);
      const CONTENT_W = PAGE_W - MARGIN_X * 2;
      const MAX_Y = PAGE_H - MARGIN_BOTTOM;

      const canvas = document.createElement('canvas');
      canvas.width = PAGE_W;
      canvas.height = PAGE_H;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('PDF oluşturma bağlamı başlatılamadı.');

      interface PlacedTextLine {
        text: string;
        xMm: number;
        yMm: number;
        fontSizePt: number;
        isRtl: boolean;
      }

      let placedLines: PlacedTextLine[] = [];
      let y = MARGIN_TOP;

      const isAlternating = mode === 'alternating';
      const headerLabel =
        headerFooter.headerText?.trim() ||
        (isAlternating && unit.role === 'translation'
          ? [
              unit.bookTitle || projectTitle,
              unit.referenceLabel || `Asıl sayfa ${unit.sourcePageNumber ?? unit.pageNumber}'in Türkçe tercümesi`,
              unit.sectionHeading,
            ]
              .filter(Boolean)
              .join(' · ')
          : isAlternating
            ? unit.label
            : `Kaynak ${unit.label}`);

      const resetCanvas = (topLabel?: string) => {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, PAGE_W, PAGE_H);
        placedLines = [];

        if (headerFooter.showHeader && topLabel) {
          ctx.save();
          ctx.font = `500 ${Math.round(16 * profile.dpiScale)}px "Plus Jakarta Sans", sans-serif`;
          ctx.fillStyle = '#64748B';
          ctx.direction = 'ltr';
          ctx.textAlign = 'center';
          ctx.fillText(topLabel, PAGE_W / 2, Math.max(24, Math.round(MARGIN_TOP * 0.55)));
          ctx.restore();
        }
      };

      const commitCanvas = () => {
        const footerParts: string[] = [];
        if (headerFooter.showFooter && headerFooter.footerText?.trim()) {
          footerParts.push(headerFooter.footerText.trim());
        }
        if (headerFooter.includePageNumbers !== false) {
          footerParts.push(String(pdfPageCount + 1));
        }
        if (footerParts.length > 0) {
          ctx.save();
          ctx.font = `500 ${Math.round(16 * profile.dpiScale)}px "Plus Jakarta Sans", sans-serif`;
          ctx.fillStyle = '#64748B';
          ctx.direction = 'ltr';
          ctx.textAlign = 'center';
          ctx.fillText(footerParts.join(' · '), PAGE_W / 2, PAGE_H - Math.max(18, Math.round(MARGIN_BOTTOM * 0.45)));
          ctx.restore();
        }

        const imgData = canvas.toDataURL('image/jpeg', profile.jpegQuality);
        if (pdfPageCount > 0) {
          pdf.addPage([pageDim.widthMm, pageDim.heightMm], pageDim.orientation);
        }
        pdf.addImage(imgData, 'JPEG', 0, 0, pageDim.widthMm, pageDim.heightMm, undefined, profile.compression);

        if (searchableLayer) {
          for (const pl of placedLines) {
            addTextLayerLine(
              pdf,
              pl.text,
              pl.xMm,
              pl.yMm,
              pl.fontSizePt,
              pl.isRtl,
              hasSerif,
              hasArabic,
              true,
            );
          }
        }
        pdfPageCount += 1;
      };

      try {
        resetCanvas(headerFooter.includePageNumbers !== false || isAlternating ? headerLabel : undefined);

        if (includeTitleBanner) {
          ctx.save();
          const titlePx = Math.round(38 * profile.dpiScale);
          ctx.font = `700 ${titlePx}px "Lora", Georgia, serif`;
          ctx.fillStyle = '#10243D';
          ctx.direction = 'ltr';
          ctx.textAlign = 'left';
          const titleLines = wrapTextForCanvas(ctx, projectTitle, CONTENT_W);
          for (const line of titleLines) {
            ctx.fillText(line, MARGIN_X, y);
            placedLines.push({
              text: line,
              xMm: marginsMm.x,
              yMm: y / pxPerMm,
              fontSizePt: 16,
              isRtl: false,
            });
            y += Math.round(titlePx * 1.32);
          }
          ctx.strokeStyle = '#E2E8F0';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(MARGIN_X, y + 4);
          ctx.lineTo(PAGE_W - MARGIN_X, y + 4);
          ctx.stroke();
          ctx.restore();
          y += Math.round(34 * profile.dpiScale);
        }

        if (headerFooter.includePageNumbers !== false || isAlternating) {
          ctx.save();
          const lblPx = Math.round(17 * profile.dpiScale);
          ctx.font = `600 ${lblPx}px "Plus Jakarta Sans", sans-serif`;
          ctx.fillStyle = isAlternating && unit.role === 'translation' ? '#087F73' : '#64748B';
          ctx.direction = 'ltr';
          ctx.textAlign = 'left';
          ctx.fillText(headerLabel, MARGIN_X, y);
          ctx.restore();
          y += Math.round(30 * profile.dpiScale);
        }

        const bodyItems = unit.items.filter((it) => it.kind !== 'footnote');
        const footnoteItems = unit.items.filter((it) => it.kind === 'footnote');

        const drawItem = (item: PdfLineItem, isFirstFootnote: boolean) => {
          const isRtl = item.dir === 'rtl';
          const isMarginalia = item.kind === 'hasiye' || item.kind === 'interlinear';
          const basePx =
            item.kind === 'heading'
              ? isRtl ? 34 : 30
              : item.kind === 'subheading'
                ? isRtl ? 28 : 24
                : item.kind === 'footnote' || isMarginalia
                  ? isRtl ? 22 : 18
                  : isRtl ? 26 : 22;
          const fontPx = Math.round(basePx * profile.dpiScale);
          const lineH = Math.round(
            (item.kind === 'footnote' || isMarginalia ? (isRtl ? 40 : 28) : isRtl ? 50 : basePx * 1.56) *
              profile.dpiScale,
          );
          const fontPt = Math.max(7, Number((fontPx / pxPerMm * 2.2).toFixed(1)));
          const fontWeight = item.kind === 'heading' || item.kind === 'subheading' ? '700' : '400';
          const fontStyle = item.isTranslation || item.kind === 'interlinear' ? 'italic' : 'normal';
          const fontFamily = isRtl
            ? '"Amiri", "Noto Naskh Arabic", "Traditional Arabic", serif'
            : '"Lora", Georgia, serif';

          ctx.font = `${fontStyle} ${fontWeight} ${fontPx}px ${fontFamily}`;
          const lines = wrapTextForCanvas(ctx, `${getItemPrefix(item)}${item.text}`, CONTENT_W);

          const blockPad = Math.round(
            (item.kind === 'heading' ? 20 : item.kind === 'subheading' ? 14 : isFirstFootnote ? 28 : 4) *
              profile.dpiScale,
          );

          if (y + blockPad + lineH > MAX_Y) {
            commitCanvas();
            resetCanvas(headerFooter.includePageNumbers !== false || isAlternating ? `${headerLabel} (devam)` : undefined);
            y = MARGIN_TOP;
          }
          y += blockPad;

          if (isFirstFootnote) {
            ctx.save();
            ctx.strokeStyle = '#CBD5E1';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(MARGIN_X, y - Math.round(14 * profile.dpiScale));
            ctx.lineTo(MARGIN_X + Math.round(240 * profile.dpiScale), y - Math.round(14 * profile.dpiScale));
            ctx.stroke();
            ctx.restore();
          }

          const drawX = isRtl ? PAGE_W - MARGIN_X : MARGIN_X;
          const drawXMm = isRtl ? pageDim.widthMm - marginsMm.x : marginsMm.x;
          const applyCtxStyle = () => {
            ctx.font = `${fontStyle} ${fontWeight} ${fontPx}px ${fontFamily}`;
            ctx.fillStyle =
              item.kind === 'footnote' ? '#475569' : item.isTranslation ? '#334155' : '#0F172A';
            ctx.direction = isRtl ? 'rtl' : 'ltr';
            ctx.textAlign = isRtl ? 'right' : 'left';
          };

          ctx.save();
          applyCtxStyle();
          for (const line of lines) {
            if (y + lineH > MAX_Y) {
              ctx.restore();
              commitCanvas();
              resetCanvas(headerFooter.includePageNumbers !== false || isAlternating ? `${headerLabel} (devam)` : undefined);
              y = MARGIN_TOP;
              ctx.save();
              applyCtxStyle();
            }
            ctx.fillText(line, drawX, y);
            placedLines.push({
              text: line,
              xMm: drawXMm,
              yMm: y / pxPerMm,
              fontSizePt: fontPt,
              isRtl,
            });
            y += lineH;
          }
          ctx.restore();

          y += Math.round((item.kind === 'footnote' ? 8 : item.isTranslation ? 18 : 12) * profile.dpiScale);
        };

        for (const item of bodyItems) drawItem(item, false);
        footnoteItems.forEach((fn, idx) => drawItem(fn, idx === 0));

        commitCanvas();
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }

      emitProgress({
        phase: 'rendering',
        current: stepIndex,
        total: totalSteps,
        percent: Math.min(90, 14 + Math.round((stepIndex / Math.max(1, totalSteps)) * 74)),
        message: `Sayfa ${stepIndex} / ${totalSteps} işleniyor...`,
      });
      await yieldToMain();
    };

    if (mode === 'image_and_text') {
      const totalSteps = targetPages.length;
      for (let i = 0; i < targetPages.length; i += 1) {
        const pg = targetPages[i];
        await addOriginalImagePage(pg, i + 1, totalSteps);
        const pageUnits = unitsByPageId.get(pg.id) ?? [];
        for (const u of pageUnits) {
          await renderTextUnitPages(u, i === 0, i + 1, totalSteps);
        }
      }
    } else {
      for (let i = 0; i < textUnits.length; i += 1) {
        await renderTextUnitPages(textUnits[i], i === 0, i + 1, textUnits.length);
      }
    }
  }

  assertNotAborted(options.signal);
  emitProgress({
    phase: 'verifying',
    current: pdfPageCount,
    total: pdfPageCount,
    percent: 93,
    message: 'PDF dosyası yeniden açılarak doğrulanıyor...',
  });

  const bytes = new Uint8Array(pdf.output('arraybuffer'));
  const integrity = verifyAfterBuild
    ? await verifyPdfBlobIntegrity(bytes, 1)
    : verifyPdfStructure(bytes);
  if (!integrity.ok) {
    throw new SahifeError({
      code: 'PDF_ERROR',
      userMessage: integrity.error || 'Oluşturulan PDF doğrulanamadı.',
    });
  }

  const blob = toPdfBlob(bytes);
  const filename = `${sanitizeFilename(projectTitle)}.pdf`;

  if (shouldDownload) {
    emitProgress({
      phase: 'saving',
      current: pdfPageCount,
      total: pdfPageCount,
      percent: 98,
      message: 'PDF indiriliyor...',
    });
    triggerDownload(blob, filename);
  }

  emitProgress({
    phase: 'done',
    current: pdfPageCount,
    total: pdfPageCount,
    percent: 100,
    message: `${pdfPageCount} sayfalık PDF hazırlandı.`,
  });

  return {
    blob,
    bytes,
    filename,
    pageCount: pdfPageCount,
    byteLength: bytes.byteLength,
    embeddedFonts: hasSerif || hasArabic,
    searchableLayer,
    integrity,
  };
}
