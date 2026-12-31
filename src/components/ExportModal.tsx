import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Braces,
  CheckCircle2,
  Download,
  FileText,
  FileType,
  Image as ImageIcon,
  Loader2,
  X,
} from 'lucide-react';
import {
  analyzeAlternatingExport,
  buildAlternatingPages,
  type ExportPageLayout,
} from '../lib/bilingualPages';
import {
  exportPagesAsImages,
  exportToDocx,
  exportToEpub,
  exportToPdf,
  exportToText,
} from '../lib/exporters';
import {
  buildExportPrecheckSummary,
  buildLibraryJson,
  exportLibraryJson,
} from '../lib/libraryExport';
import {
  buildLanguagePairLabel,
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  getLanguageMeta,
  type SupportedLanguage,
} from '../lib/languages';
import { PAGE_QUALITY_LABELS } from '../lib/pageQuality';
import {
  parsePageRangeSelection,
  type PdfExportMode,
  type PdfImageQuality,
  type PdfMarginPreset,
  type PdfPageSize,
  type PdfProgressInfo,
  type PdfRenderStrategy,
} from '../lib/pdfEngine';
import { isAbortError } from '../lib/errors';
import type { BookPage, ExportContentMode, ExportFormat } from '../types';

type ExtendedExportOption = ExportFormat | 'txt' | 'images' | 'json';

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectTitle: string;
  bookId?: string;
  pages: BookPage[];
  activePageId?: string | null;
  sourceLang?: SupportedLanguage;
  targetLang?: SupportedLanguage;
  onApplyDewarpToPage?: (
    pageId: string,
    result: { blob: Blob; width: number; height: number; applyToOcr: boolean },
  ) => Promise<void> | void;
  onNotify?: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function ExportModal({
  isOpen,
  onClose,
  projectTitle,
  bookId,
  pages,
  sourceLang = DEFAULT_SOURCE_LANG,
  targetLang = DEFAULT_TARGET_LANG,
  onNotify,
}: ExportModalProps) {
  const [selected, setSelected] = useState<ExtendedExportOption>('pdf');
  const [mode, setMode] = useState<ExportContentMode>('original');
  const [previousNonAltMode, setPreviousNonAltMode] = useState<Exclude<ExportContentMode, 'alternating'>>('original');
  const [includeFallbackForMissing, setIncludeFallbackForMissing] = useState(true);
  const [includePageNumbers, setIncludePageNumbers] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [exportDoneLabel, setExportDoneLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Professional PDF Engine State
  const [pdfMode, setPdfMode] = useState<PdfExportMode>('ocr_text');
  const [pdfPageSize, setPdfPageSize] = useState<PdfPageSize>('a4');
  const [pdfMargin, setPdfMargin] = useState<PdfMarginPreset>('normal');
  const [pdfQuality, setPdfQuality] = useState<PdfImageQuality>('balanced');
  const [pdfStrategy, setPdfStrategy] = useState<PdfRenderStrategy>('hybrid_searchable');
  const [pdfShowHeader, setPdfShowHeader] = useState(false);
  const [pdfHeaderText, setPdfHeaderText] = useState('');
  const [pdfShowFooter, setPdfShowFooter] = useState(false);
  const [pdfFooterText, setPdfFooterText] = useState('');
  const [pdfSelectionScope, setPdfSelectionScope] = useState<'all' | 'selected'>('all');
  const [pdfRangeInput, setPdfRangeInput] = useState('');
  const [pdfProgress, setPdfProgress] = useState<PdfProgressInfo | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isOpen && abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, [isOpen]);

  const sortedPages = useMemo(
    () => [...pages].sort((a, b) => a.order - b.order),
    [pages],
  );

  const selectedPdfPageResult = useMemo(() => {
    if (pdfSelectionScope === 'all') {
      return { ok: true, ids: undefined as string[] | undefined, count: sortedPages.length, error: undefined as string | undefined };
    }
    const parsed = parsePageRangeSelection(pdfRangeInput, sortedPages.length);
    if (!parsed.ok) {
      return { ok: false, ids: [] as string[], count: 0, error: parsed.error };
    }
    const ids = parsed.pageNumbers
      .map((num) => sortedPages[num - 1]?.id)
      .filter((id): id is string => Boolean(id));
    return { ok: true, ids, count: ids.length, error: undefined };
  }, [pdfSelectionScope, pdfRangeInput, sortedPages]);

  const stats = useMemo(() => {
    const readyPages = pages.filter((p) => p.blocks.length > 0);
    const totalBlocks = readyPages.reduce((acc, p) => acc + p.blocks.length, 0);
    const rtlBlocks = readyPages.reduce(
      (acc, p) => acc + p.blocks.filter((b) => b.dir === 'rtl').length,
      0,
    );
    const translatedPages = pages.filter((p) =>
      p.blocks.some((b) => Boolean(b.translation && b.translation.trim().length > 0)),
    );
    const sampleBlock = readyPages.flatMap((p) => p.blocks).find((b) => b.text.trim().length > 0);
    const analysis = analyzeAlternatingExport(pages);
    const precheck = buildExportPrecheckSummary(pages);
    const alternatingSpecs = buildAlternatingPages(pages, {
      bookTitle: projectTitle,
      sourceLang,
      targetLang,
      includeFallbackForMissing,
      skipEmptyPages: true,
    });
    return {
      readyPages,
      totalBlocks,
      rtlBlocks,
      translatedPages,
      sampleBlock,
      analysis,
      precheck,
      alternatingSpecs,
    };
  }, [pages, projectTitle, sourceLang, targetLang, includeFallbackForMissing]);

  if (!isOpen) return null;

  const srcMeta = getLanguageMeta(sourceLang);
  const tgtMeta = getLanguageMeta(targetLang);
  const pairLabel = buildLanguagePairLabel(sourceLang, targetLang);

  const isDocExport =
    selected === 'docx' || selected === 'epub' || selected === 'txt';
  const isPdfSelected = selected === 'pdf';
  const canExport =
    selected === 'json' || selected === 'images'
      ? pages.length > 0
      : isPdfSelected
        ? pdfMode === 'original_image' || pdfMode === 'image_and_text'
          ? pages.length > 0 && selectedPdfPageResult.ok
          : stats.readyPages.length > 0 && selectedPdfPageResult.ok
        : stats.readyPages.length > 0;

  const handleCancelExport = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  };

  const handleCloseModal = () => {
    handleCancelExport();
    setPdfProgress(null);
    onClose();
  };

  const handleExport = async () => {
    if (!canExport) {
      setError(
        isPdfSelected && !selectedPdfPageResult.ok
          ? selectedPdfPageResult.error || 'Geçerli bir sayfa aralığı girin.'
          : 'Dışa aktarılacak içerik bulunamadı. Önce sayfa ekleyin veya OCR işlemini başlatın.',
      );
      return;
    }

    const effectiveLayout: ExportPageLayout =
      mode === 'alternating'
        ? 'alternating-ar-tr'
        : mode === 'bilingual'
          ? 'bilingual-inline'
          : 'single';
    const exportOpts = { includeFallbackForMissing, sourceLang, targetLang };

    setError(null);
    setExportDoneLabel(null);
    setPdfProgress(null);
    setIsExporting(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      let doneMsg = '';
      if (selected === 'docx') {
        await exportToDocx(projectTitle, pages, mode, includePageNumbers, effectiveLayout, exportOpts);
        doneMsg = `${projectTitle}.docx indirildi.`;
      } else if (selected === 'epub') {
        await exportToEpub(projectTitle, pages, mode, includePageNumbers, effectiveLayout, exportOpts);
        doneMsg = `${projectTitle}.epub indirildi.`;
      } else if (selected === 'pdf') {
        const result = await exportToPdf(
          projectTitle,
          pages,
          pdfMode === 'alternating'
            ? 'alternating'
            : pdfMode === 'bilingual'
              ? 'bilingual'
              : pdfMode === 'translation'
                ? 'translation'
                : 'original',
          includePageNumbers,
          pdfMode === 'alternating'
            ? 'alternating-ar-tr'
            : pdfMode === 'bilingual'
              ? 'bilingual-inline'
              : 'single',
          exportOpts,
          {
            exportMode: pdfMode,
            pageSize: pdfPageSize,
            marginPreset: pdfMargin,
            imageQuality: pdfQuality,
            renderStrategy: pdfStrategy,
            selectedPageIds: selectedPdfPageResult.ids,
            headerFooter: {
              showHeader: pdfShowHeader,
              headerText: pdfHeaderText,
              showFooter: pdfShowFooter,
              footerText: pdfFooterText,
              includePageNumbers,
            },
            signal: controller.signal,
            onProgress: (info) => setPdfProgress(info),
            verifyAfterBuild: true,
          },
        );
        doneMsg = `${result.pageCount} sayfalık PDF doğrulandı ve indirildi (${formatByteSize(result.byteLength)}).`;
      } else if (selected === 'txt') {
        exportToText(projectTitle, pages, mode, includePageNumbers, effectiveLayout, exportOpts);
        doneMsg = `${projectTitle}.txt indirildi.`;
      } else if (selected === 'images') {
        const res = await exportPagesAsImages(projectTitle, pages);
        doneMsg = res.asZip
          ? `${res.count} sayfa görseli ZIP olarak indirildi.`
          : 'Sayfa görseli indirildi.';
      } else if (selected === 'json') {
        exportLibraryJson(projectTitle, pages, sourceLang, bookId);
        doneMsg = `${projectTitle}.sahife.json indirildi.`;
      }
      setExportDoneLabel(doneMsg);
      onNotify?.('success', doneMsg);
      window.setTimeout(() => {
        setExportDoneLabel(null);
        setPdfProgress(null);
        onClose();
      }, 650);
    } catch (err) {
      if (isAbortError(err)) {
        const msg = 'PDF dışa aktarma işlemi iptal edildi. Kaynak sayfalar korundu.';
        setError(msg);
        onNotify?.('info', msg);
      } else {
        const msg =
          err instanceof Error ? err.message : 'Dışa aktarma sırasında bir hata oluştu.';
        setError(msg);
        onNotify?.('error', msg);
      }
    } finally {
      abortControllerRef.current = null;
      setIsExporting(false);
    }
  };

  const jsonPreviewSnippet =
    selected === 'json'
      ? JSON.stringify(
          buildLibraryJson(projectTitle, pages.slice(0, 1), sourceLang, bookId),
          null,
          2,
        ).slice(0, 420)
      : '';

  const options: Array<{
    id: ExtendedExportOption;
    label: string;
    sub: string;
    icon: typeof FileText;
  }> = [
    { id: 'pdf', label: 'PDF', sub: 'Baskı ve RTL uyumlu A4', icon: FileType },
    { id: 'docx', label: 'DOCX', sub: 'Düzenlenebilir Word', icon: FileText },
    { id: 'epub', label: 'EPUB', sub: 'E-Kitap (RTL/LTR)', icon: BookOpen },
    { id: 'txt', label: 'Metin', sub: 'Düz UTF-8 (.txt)', icon: FileText },
    { id: 'images', label: 'Görsel', sub: pages.length > 1 ? `${pages.length} sayfa (ZIP)` : 'Tek sayfa görseli', icon: ImageIcon },
    { id: 'json', label: 'JSON', sub: 'sahife-library-v1', icon: Braces },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#10243D]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={handleCloseModal}
    >
      <div
        className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Dışa Aktarma ve Sayfa Araçları
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 font-tabular">
              {projectTitle} · {stats.readyPages.length} / {pages.length} sayfa OCR hazır
            </p>
          </div>
          <button
            type="button"
            onClick={handleCloseModal}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            aria-label="Kapat"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          {/* Compact Pre-Export Summary Badge */}
          <div
            role="status"
            className={`flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 rounded-xl border text-xs font-tabular ${
              stats.precheck.hasWarnings
                ? 'bg-amber-50 border-amber-200 text-amber-900'
                : 'bg-[#F5F7F9] border-slate-200 text-slate-700'
            }`}
          >
            {stats.precheck.hasWarnings ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            )}
            <span className="font-semibold">Ön Kontrol Özeti:</span>
            <span>{stats.precheck.totalPages} sayfa</span>
            <span aria-hidden="true">·</span>
            <span>[okunamadı]: {stats.precheck.unreadableCount}</span>
            <span aria-hidden="true">·</span>
            <span>[?kelime]: {stats.precheck.uncertainCount}</span>
            <span aria-hidden="true">·</span>
            <span>{stats.precheck.untranslatedBlocks} çevrilmemiş blok</span>
            {stats.precheck.flaggedPages > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {(['low_res', 'empty_or_unreadable'] as const)
                    .filter((flag) => stats.precheck.pageQualityCounts[flag] > 0)
                    .map(
                      (flag) =>
                        `${PAGE_QUALITY_LABELS[flag]}: ${stats.precheck.pageQualityCounts[flag]}`,
                    )
                    .join(' · ')}
                </span>
              </>
            ) : (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-teal-700">Kalite uyarısı yok</span>
              </>
            )}
          </div>

          {/* 6 Export Formats */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#10243D]">
              Dışa Aktarma Biçimi
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {options.map((opt) => {
                const Icon = opt.icon;
                const active = selected === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setSelected(opt.id);
                      setError(null);
                      setExportDoneLabel(null);
                    }}
                    className={`sahife-press min-h-[76px] p-3 rounded-xl border text-left flex flex-col justify-between ${
                      active
                        ? 'border-[#087F73] bg-[#087F73]/[0.07] text-[#10243D]'
                        : 'border-slate-200 bg-white text-[#1E242B] hover:border-slate-300'
                    }`}
                  >
                    <Icon
                      className={`w-5 h-5 ${
                        active ? 'text-[#087F73]' : 'text-[#52606D]'
                      }`}
                    />
                    <div className="mt-2 min-w-0">
                      <div className="text-xs font-semibold leading-tight">
                        {opt.label}
                      </div>
                      <div className="text-[11px] text-[#52606D] mt-0.5 leading-tight">
                        {opt.sub}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Professional PDF Document Engine Panel */}
          {isPdfSelected && (
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#10243D]">
                  PDF Dışa Aktarma Modu
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'original_image' as const, title: 'Orijinal Görüntü', desc: 'Ham taranmış sayfalar' },
                    { id: 'ocr_text' as const, title: 'OCR Metni', desc: 'Asıl metin + RTL/hareke' },
                    { id: 'translation' as const, title: `${tgtMeta.label} Tercüme`, desc: `${stats.translatedPages.length} çevrilmiş sayfa` },
                    { id: 'bilingual' as const, title: 'Arapça + Türkçe', desc: 'Blok altında birlikte' },
                    { id: 'alternating' as const, title: 'Arka Arka', desc: `Önce ${srcMeta.shortLabel}, sonra ${tgtMeta.shortLabel}` },
                    { id: 'image_and_text' as const, title: 'Görüntü + Metin', desc: 'Tarama + seçilebilir metin' },
                  ].map((item) => {
                    const active = pdfMode === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setPdfMode(item.id);
                          setError(null);
                        }}
                        className={`sahife-press p-2.5 rounded-xl border text-left transition-colors ${
                          active
                            ? 'border-[#087F73] bg-[#087F73]/[0.07]'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="text-xs font-semibold text-[#10243D] leading-tight">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-[#52606D] mt-0.5 leading-tight">
                          {item.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#10243D]">Sayfa Boyutu</span>
                  <select
                    value={pdfPageSize}
                    onChange={(e) => setPdfPageSize(e.target.value as PdfPageSize)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-[#087F73]"
                  >
                    <option value="a4">A4 (210 × 297 mm)</option>
                    <option value="a5">A5 (148 × 210 mm)</option>
                    <option value="letter">Letter (216 × 279 mm)</option>
                    <option value="original">Özgün Sayfa Boyutu</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#10243D]">Kenar Boşluğu</span>
                  <select
                    value={pdfMargin}
                    onChange={(e) => setPdfMargin(e.target.value as PdfMarginPreset)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-[#087F73]"
                  >
                    <option value="narrow">Dar (10 mm)</option>
                    <option value="normal">Normal (18 mm)</option>
                    <option value="wide">Geniş (26 mm)</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#10243D]">Görüntü Kalitesi / Boyut</span>
                  <select
                    value={pdfQuality}
                    onChange={(e) => setPdfQuality(e.target.value as PdfImageQuality)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-[#087F73]"
                  >
                    <option value="high">Yüksek (arşiv / baskı)</option>
                    <option value="balanced">Dengeli (önerilen)</option>
                    <option value="compact">Kompakt (küçük dosya)</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#10243D]">PDF Metin Motoru</span>
                  <select
                    value={pdfStrategy}
                    onChange={(e) => setPdfStrategy(e.target.value as PdfRenderStrategy)}
                    className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-[#087F73]"
                  >
                    <option value="hybrid_searchable">Karma (Seçilebilir + Tam Hareke)</option>
                    <option value="vector_text">Metin Tabanlı (Gömülü Font)</option>
                    <option value="image_only">Görsel PDF (Hızlı / Kompakt)</option>
                  </select>
                </label>
              </div>

              {/* Selected Pages Range */}
              <div className="p-3 rounded-xl border border-slate-200 bg-[#F4F6F8]/60 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#10243D]">Sayfa Seçimi</span>
                  <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setPdfSelectionScope('all')}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                        pdfSelectionScope === 'all'
                          ? 'bg-[#10243D] text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Tümü ({sortedPages.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPdfSelectionScope('selected');
                        if (!pdfRangeInput.trim() && sortedPages.length > 0) {
                          setPdfRangeInput(
                            sortedPages.length === 1 ? '1' : `1-${Math.min(3, sortedPages.length)}`,
                          );
                        }
                      }}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                        pdfSelectionScope === 'selected'
                          ? 'bg-[#10243D] text-white'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Seçilen Sayfalar
                    </button>
                  </div>
                </div>
                {pdfSelectionScope === 'selected' && (
                  <div className="space-y-1">
                    <input
                      type="text"
                      value={pdfRangeInput}
                      onChange={(e) => setPdfRangeInput(e.target.value)}
                      placeholder={`Örnek: 1-${Math.min(3, sortedPages.length || 1)}, ${Math.min(5, sortedPages.length || 1)}`}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-tabular text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-[#087F73]"
                    />
                    {selectedPdfPageResult.ok ? (
                      <p className="text-[11px] text-[#087F73] font-tabular">
                        {selectedPdfPageResult.count} sayfa seçildi.
                      </p>
                    ) : (
                      <p className="text-[11px] text-red-700">
                        {selectedPdfPageResult.error}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Header, Footer & Page Numbers */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includePageNumbers}
                      onChange={(e) => setIncludePageNumbers(e.target.checked)}
                      className="w-4 h-4 accent-[#087F73] rounded"
                    />
                    <span>Sayfa numaraları</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfShowHeader}
                      onChange={(e) => setPdfShowHeader(e.target.checked)}
                      className="w-4 h-4 accent-[#087F73] rounded"
                    />
                    <span>Üstbilgi</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={pdfShowFooter}
                      onChange={(e) => setPdfShowFooter(e.target.checked)}
                      className="w-4 h-4 accent-[#087F73] rounded"
                    />
                    <span>Altbilgi</span>
                  </label>
                </div>

                {(pdfShowHeader || pdfShowFooter) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {pdfShowHeader && (
                      <input
                        type="text"
                        value={pdfHeaderText}
                        onChange={(e) => setPdfHeaderText(e.target.value)}
                        placeholder={`Üstbilgi (boşsa: ${projectTitle})`}
                        className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-[#087F73]"
                      />
                    )}
                    {pdfShowFooter && (
                      <input
                        type="text"
                        value={pdfFooterText}
                        onChange={(e) => setPdfFooterText(e.target.value)}
                        placeholder="Altbilgi metni (isteğe bağlı)"
                        className="min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-[#087F73]"
                      />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Document Content Mode (DOCX / EPUB / TXT) */}
          {isDocExport && (
            <div className="space-y-2.5">
              {/* Single-row Kaynak -> Hedef Alternating Switch */}
              <label className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border border-teal-200 bg-teal-50/50 cursor-pointer">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#0F2540]">
                    Arka Arka ({pairLabel})
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Her kaynak için önce {srcMeta.label} ({srcMeta.dir.toUpperCase()}), ardından {tgtMeta.label} ({tgtMeta.dir.toUpperCase()}) sayfası üretir
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={mode === 'alternating'}
                  onChange={(e) => {
                    if (e.target.checked) {
                      if (mode !== 'alternating') setPreviousNonAltMode(mode);
                      setMode('alternating');
                    } else {
                      setMode(previousNonAltMode);
                    }
                  }}
                  className="w-5 h-5 accent-teal-700 rounded shrink-0"
                />
              </label>

              {mode !== 'alternating' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    {
                      id: 'original' as const,
                      title: 'Asıl Metin',
                      desc: 'Birebir OCR ve RTL düzeni',
                    },
                    {
                      id: 'translation' as const,
                      title: `${tgtMeta.label} Çeviri`,
                      desc: `${stats.translatedPages.length} sayfa çevrildi`,
                    },
                    {
                      id: 'bilingual' as const,
                      title: 'İki Dilli (Alt Alta)',
                      desc: 'Blok altında çeviri',
                    },
                  ].map((item) => {
                    const active = mode === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setMode(item.id);
                          setPreviousNonAltMode(item.id);
                        }}
                        className={`p-3 rounded-xl border text-left transition-colors ${
                          active
                            ? 'border-teal-700 bg-teal-50/70'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {item.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

                  {mode === 'alternating' && (
                    <div className="pt-1 space-y-2.5">
                      {stats.analysis.hasAnyMissing && (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2">
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                            <div className="space-y-0.5">
                              <div className="font-semibold">
                                {stats.analysis.pagesWithMissingTranslations.length} sayfada toplam{' '}
                                {stats.analysis.missingBlocks} blokta Türkçe tercüme eksik
                              </div>
                              <div className="text-[11px] text-amber-800">
                                Eksik sayfalar:{' '}
                                {stats.analysis.pagesWithMissingTranslations
                                  .slice(0, 8)
                                  .map((r) => `Sayfa ${r.sourcePageNumber} (${r.missingBlocks}/${r.totalBlocks})`)
                                  .join(', ')}
                                {stats.analysis.pagesWithMissingTranslations.length > 8 ? '…' : ''}
                              </div>
                              <div className="text-[11px] text-amber-800">
                                [?kelime] ve [okunamadı] işaretleri ile eksik bloklar sessizce silinmez.
                              </div>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setMode('original')}
                              className="min-h-[34px] px-3 rounded-lg bg-white border border-amber-300 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition-colors"
                            >
                              Asıl Metne Dön
                            </button>
                          </div>
                        </div>
                      )}

                      <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 cursor-pointer">
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            Eksik bloklarda asıl metni koru
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Açıkken çevirisi olmayan bloklar [Tercümesi eksik] etiketiyle korunur; kapalıyken boş çeviri sayfası üretilmez.
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={includeFallbackForMissing}
                          onChange={(e) => setIncludeFallbackForMissing(e.target.checked)}
                          className="w-5 h-5 accent-teal-700 rounded shrink-0"
                        />
                      </label>
                    </div>
                  )}

                  <label className="mt-2 flex items-center justify-between gap-3 p-3.5 rounded-xl border border-slate-200 cursor-pointer">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Sayfa numaralarını ekle
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Kaynak sayfa geçişlerini belgede gösterir
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={includePageNumbers}
                      onChange={(e) => setIncludePageNumbers(e.target.checked)}
                      className="w-5 h-5 accent-teal-700 rounded"
                    />
                  </label>
                </div>
              )}

              {/* Live Preview Summary Panel */}
              <div className="rounded-xl border border-slate-200 bg-[#F5F7F9] p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800">
                    Dışa Aktarma Önizlemesi
                  </span>
                  <span className="text-slate-500 font-tabular">
                    {stats.readyPages.length} sayfa · {stats.totalBlocks} blok
                    {stats.rtlBlocks > 0 ? ` · ${stats.rtlBlocks} RTL` : ''}
                  </span>
                </div>

                {selected === 'json' ? (
                  <pre className="text-[11px] leading-relaxed font-tabular text-slate-700 bg-white border border-slate-200 rounded-lg p-3 overflow-x-auto max-h-40">
                    {jsonPreviewSnippet}
                    {pages.length > 0 ? '\n...' : ''}
                  </pre>
                ) : isDocExport && mode === 'alternating' ? (
                  stats.alternatingSpecs.length > 0 ? (
                    <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-48 overflow-y-auto">
                      {stats.alternatingSpecs.slice(0, 8).map((spec) => (
                        <div
                          key={`${spec.sourcePageId}-${spec.role}`}
                          className="flex items-start justify-between gap-3 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800 truncate">
                              <span className="font-tabular text-slate-400 mr-1.5">
                                {spec.pageNumber}.
                              </span>
                              {spec.title}
                            </div>
                            {spec.role === 'translation' && (
                              <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                                {spec.referenceLabel}
                                {spec.sectionHeading ? ` · ${spec.sectionHeading}` : ''}
                                {spec.missingTranslationCount > 0
                                  ? ` · ${spec.missingTranslationCount} blok tercümesiz`
                                  : ''}
                              </div>
                            )}
                          </div>
                          <span className="text-[11px] font-semibold uppercase text-teal-700 shrink-0">
                            {spec.dir}
                          </span>
                        </div>
                      ))}
                      {stats.alternatingSpecs.length > 8 && (
                        <div className="px-3 py-2 text-[11px] text-slate-500">
                          + {stats.alternatingSpecs.length - 8} sayfa daha (toplam{' '}
                          {stats.alternatingSpecs.length} sayfa)
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">
                      Önizleme için önce sayfalarda OCR işlemini tamamlayın.
                    </p>
                  )
                ) : stats.sampleBlock ? (
                  <div
                    dir={stats.sampleBlock.dir}
                    className={`bg-white border border-slate-200 rounded-lg p-3 text-slate-800 max-h-32 overflow-y-auto ${
                      stats.sampleBlock.dir === 'rtl'
                        ? 'font-arabic text-right text-base leading-loose'
                        : 'font-book-serif text-sm leading-relaxed'
                    }`}
                  >
                    {mode === 'translation' && stats.sampleBlock.translation
                      ? stats.sampleBlock.translation
                      : stats.sampleBlock.text}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Önizleme için önce sayfalarda OCR işlemini tamamlayın.
                  </p>
                )}

                {selected === 'json' && (
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    <span className="font-semibold">sahife-library-v1</span> şemasında
                    harekeli asıl metin (<code className="font-tabular">text</code>),
                    harekesiz arama kopyası (<code className="font-tabular">normalizedText</code>),
                    <code className="font-tabular">footnoteMarker</code> ve{' '}
                    <code className="font-tabular">pageQuality</code> bayrakları korunur.
                  </p>
                )}
              </div>

          {isExporting && isPdfSelected && pdfProgress && (
            <div className="p-3 rounded-xl bg-[#F4F6F8] border border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#10243D]">{pdfProgress.message}</span>
                <span className="font-tabular font-semibold text-[#087F73]">
                  %{pdfProgress.percent}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className="h-full bg-[#087F73] transition-[width] duration-200"
                  style={{ width: `${pdfProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {exportDoneLabel && (
            <div className="animate-sahife-pop p-3 rounded-xl bg-[#087F73]/10 border border-[#087F73]/25 text-xs font-medium text-[#10243D] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#087F73] shrink-0" />
              <span>{exportDoneLabel}</span>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-slate-100 bg-[#F4F6F8] flex items-center justify-end gap-2.5 pb-safe shrink-0">
          {isExporting && isPdfSelected ? (
            <button
              type="button"
              onClick={handleCancelExport}
              className="sahife-press min-h-[44px] px-4 py-2 rounded-xl border border-red-200 bg-white text-xs font-semibold text-red-700 hover:bg-red-50"
            >
              İptal Et
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCloseModal}
              className="sahife-press min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#1E242B] hover:bg-slate-50"
            >
              Vazgeç
            </button>
          )}

          <button
            type="button"
            disabled={isExporting || !canExport}
            onClick={() => void handleExport()}
            className="sahife-press min-h-[44px] px-5 py-2 rounded-xl bg-[#087F73] hover:bg-[#06665C] disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-2 whitespace-nowrap"
          >
            {isExporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isPdfSelected && pdfProgress ? `%${pdfProgress.percent}` : 'Hazırlanıyor...'}</span>
              </>
            ) : exportDoneLabel ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-[#35C9B8]" />
                <span>Tamamlandı</span>
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                <span>
                  {selected === 'json'
                    ? 'JSON İndir'
                    : selected === 'txt'
                      ? 'Metin İndir (.txt)'
                      : selected === 'images'
                        ? pages.length > 1
                          ? 'Görselleri İndir (ZIP)'
                          : 'Görseli İndir'
                        : `${selected.toUpperCase()} İndir`}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
