import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Braces,
  Download,
  FileText,
  FileType,
  Loader2,
  Waves,
  X,
} from 'lucide-react';
import {
  analyzeAlternatingExport,
  buildAlternatingPages,
  type ExportPageLayout,
} from '../lib/bilingualPages';
import { exportToDocx, exportToEpub, exportToPdf } from '../lib/exporters';
import { buildLibraryJson, exportLibraryJson } from '../lib/libraryExport';
import type { BookPage, ExportContentMode, ExportFormat } from '../types';
import { DewarpPanel } from './DewarpPanel';

type ExtendedExportOption = ExportFormat | 'json' | 'dewarp';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectTitle: string;
  pages: BookPage[];
  activePageId?: string | null;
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
  pages,
  activePageId,
  onApplyDewarpToPage,
  onNotify,
}: ExportModalProps) {
  const [selected, setSelected] = useState<ExtendedExportOption>('pdf');
  const [mode, setMode] = useState<ExportContentMode>('original');
  const [includeFallbackForMissing, setIncludeFallbackForMissing] = useState(true);
  const [includePageNumbers, setIncludePageNumbers] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    const alternatingSpecs = buildAlternatingPages(pages, {
      bookTitle: projectTitle,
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
      alternatingSpecs,
    };
  }, [pages, projectTitle, includeFallbackForMissing]);

  if (!isOpen) return null;

  const isDocExport = selected === 'pdf' || selected === 'docx' || selected === 'epub';
  const canExport =
    selected === 'dewarp'
      ? pages.length > 0
      : selected === 'json'
        ? pages.length > 0
        : stats.readyPages.length > 0;

  const handleExport = async () => {
    if (selected === 'dewarp') return;
    if (!canExport) {
      setError('Dışa aktarılacak çözümlenmiş sayfa bulunamadı. Önce OCR işlemini başlatın.');
      return;
    }

    const effectiveLayout: ExportPageLayout =
      mode === 'alternating'
        ? 'alternating-ar-tr'
        : mode === 'bilingual'
          ? 'bilingual-inline'
          : 'single';
    const exportOpts = { includeFallbackForMissing };

    setError(null);
    setIsExporting(true);
    try {
      if (selected === 'docx') {
        await exportToDocx(projectTitle, pages, mode, includePageNumbers, effectiveLayout, exportOpts);
        onNotify?.('success', `${projectTitle}.docx indirildi.`);
      } else if (selected === 'epub') {
        await exportToEpub(projectTitle, pages, mode, includePageNumbers, effectiveLayout, exportOpts);
        onNotify?.('success', `${projectTitle}.epub indirildi.`);
      } else if (selected === 'pdf') {
        await exportToPdf(projectTitle, pages, mode, includePageNumbers, effectiveLayout, exportOpts);
        onNotify?.('success', `${projectTitle}.pdf indirildi.`);
      } else if (selected === 'json') {
        exportLibraryJson(projectTitle, pages);
        onNotify?.('success', `${projectTitle}.sahife.json indirildi.`);
      }
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Dışa aktarma sırasında bir hata oluştu.';
      setError(msg);
      onNotify?.('error', msg);
    } finally {
      setIsExporting(false);
    }
  };

  const jsonPreviewSnippet =
    selected === 'json'
      ? JSON.stringify(buildLibraryJson(projectTitle, pages.slice(0, 1)), null, 2).slice(
          0,
          420,
        )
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
    { id: 'json', label: 'JSON (Kütüphane)', sub: 'Arama & arşiv şeması', icon: Braces },
    { id: 'dewarp', label: 'Dewarp (Şerit)', sub: 'Sayfa kavis düzeltme', icon: Waves },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F2540]/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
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
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            aria-label="Kapat"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          {/* 5 Export / Utility Options */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Biçim veya Araç Seçin
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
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
                    }}
                    className={`min-h-[82px] p-3 rounded-xl border text-left transition-colors flex flex-col justify-between ${
                      active
                        ? 'border-teal-700 bg-teal-50/70 text-[#0F2540]'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <Icon
                      className={`w-5 h-5 ${
                        active ? 'text-teal-700' : 'text-slate-400'
                      }`}
                    />
                    <div className="mt-2 min-w-0">
                      <div className="text-xs font-semibold leading-tight">
                        {opt.label}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 leading-tight">
                        {opt.sub}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dewarp Real Interactive Panel */}
          {selected === 'dewarp' ? (
            <DewarpPanel
              pages={pages}
              initialPageId={activePageId}
              onApplyToPage={onApplyDewarpToPage}
              onNotify={onNotify}
            />
          ) : (
            <>
              {/* Document Content Mode (PDF / DOCX / EPUB) */}
              {isDocExport && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Metin İçeriği
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {[
                      {
                        id: 'original' as const,
                        title: 'Asıl Metin',
                        desc: 'Birebir OCR ve RTL düzeni',
                      },
                      {
                        id: 'translation' as const,
                        title: 'Türkçe Çeviri',
                        desc: `${stats.translatedPages.length} sayfa çevrildi`,
                      },
                      {
                        id: 'bilingual' as const,
                        title: 'İki Dilli (Alt Alta)',
                        desc: 'Blok altında çeviri',
                      },
                      {
                        id: 'alternating' as const,
                        title: 'Alternatif AR / TR',
                        desc: `Sıralı sayfalar (${stats.alternatingSpecs.length} sf.)`,
                      },
                    ].map((item) => {
                      const active = mode === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setMode(item.id)}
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
                    harekesiz arama kopyası (<code className="font-tabular">normalizedText</code>),
                    konum bilgileri ve ayrı Türkçe çeviri alanları yer alır.
                  </p>
                )}
              </div>
            </>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2.5 pb-safe shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            {selected === 'dewarp' ? 'Kapat' : 'Vazgeç'}
          </button>

          {selected !== 'dewarp' && (
            <button
              type="button"
              disabled={isExporting || !canExport}
              onClick={() => void handleExport()}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              {isExporting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Hazırlanıyor...</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>
                    {selected === 'json'
                      ? 'JSON İndir'
                      : `${selected.toUpperCase()} İndir`}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
