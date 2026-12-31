import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  CheckSquare,
  Clock,
  Eye,
  FileUp,
  Languages,
  Loader2,
  Play,
  RotateCw,
  Square,
  Trash2,
} from 'lucide-react';
import { getPageQualityFlags, PAGE_QUALITY_LABELS } from '../lib/pageQuality';
import {
  computeVirtualWindow,
  getDevicePerformanceProfile,
} from '../lib/perfUtils';
import type { BookPage } from '../types';
import { BlobImage } from './BlobImage';

interface PageGridProps {
  pages: BookPage[];
  onOpenCamera: () => void;
  onOpenFileUpload: () => void;
  onSelectPage: (pageId: string) => void;
  onMovePage: (fromIndex: number, toIndex: number) => void;
  onRotatePage: (pageId: string) => void;
  onRetakePage: (pageId: string) => void;
  onDeletePage: (pageId: string) => void;
  onBulkDeletePages?: (pageIds: string[]) => void;
  onBulkOcrPages?: (pageIds: string[]) => void;
  onRetryPageOcr: (pageId: string) => void;
  onTranslatePage: (pageId: string) => void;
}

function getLanguageLabel(lang?: BookPage['detectedLanguage']): string | null {
  if (lang === 'tr') return 'Türkçe';
  if (lang === 'ar') return 'Arapça';
  if (lang === 'mixed') return 'Türkçe · Arapça';
  return null;
}

function getGridColumnCount(width: number): number {
  if (width >= 1280) return 5;
  if (width >= 1024) return 4;
  if (width >= 768) return 3;
  if (width >= 640) return 2;
  return 1;
}

const VIRTUALIZE_THRESHOLD = 60;
const ESTIMATED_CARD_ROW_HEIGHT = 430;

function PageGridInner({
  pages,
  onOpenCamera,
  onOpenFileUpload,
  onSelectPage,
  onMovePage,
  onRotatePage,
  onRetakePage,
  onDeletePage,
  onBulkDeletePages,
  onBulkOcrPages,
  onRetryPageOcr,
  onTranslatePage,
}: PageGridProps) {
  const [displayMode, setDisplayMode] = useState<'grid' | 'stream'>('grid');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'done' | 'pending' | 'error' | 'warnings'
  >('all');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [visibleCount, setVisibleCount] = useState(40);
  const gridContainerRef = useRef<HTMLDivElement | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024,
  );
  const [scrollState, setScrollState] = useState({ scrollTop: 0, viewportHeight: 900 });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId: number | null = null;
    const updateScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const containerTop = gridContainerRef.current
          ? gridContainerRef.current.getBoundingClientRect().top + window.scrollY
          : 0;
        setViewportWidth(window.innerWidth);
        setScrollState({
          scrollTop: Math.max(0, window.scrollY - containerTop),
          viewportHeight: window.innerHeight || 900,
        });
      });
    };
    updateScroll();
    window.addEventListener('scroll', updateScroll, { passive: true });
    window.addEventListener('resize', updateScroll, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', updateScroll);
      window.removeEventListener('resize', updateScroll);
    };
  }, [displayMode, statusFilter]);

  const enrichedPages = useMemo(
    () =>
      pages.map((page, originalIndex) => {
        const qualityFlags = getPageQualityFlags(page);
        const hasUnreadable = page.blocks.some((b) =>
          b.text.includes('[okunamadı]'),
        );
        const hasUncertain = page.blocks.some((b) =>
          /\[\?[^\]]+\]/.test(b.text),
        );
        const hasWarning =
          qualityFlags.length > 0 || hasUnreadable || hasUncertain;
        return {
          page,
          originalIndex,
          qualityFlags,
          hasUnreadable,
          hasUncertain,
          hasWarning,
        };
      }),
    [pages],
  );

  const visiblePages = useMemo(() => {
    return enrichedPages.filter(({ page, hasWarning }) => {
      if (statusFilter === 'done') return page.status === 'done';
      if (statusFilter === 'pending')
        return (
          page.status === 'idle' ||
          page.status === 'queued' ||
          page.status === 'processing'
        );
      if (statusFilter === 'error') return page.status === 'error';
      if (statusFilter === 'warnings') return hasWarning;
      return true;
    });
  }, [enrichedPages, statusFilter]);

  const warningCount = useMemo(
    () => enrichedPages.filter((e) => e.hasWarning).length,
    [enrichedPages],
  );

  const shouldVirtualizeGrid =
    displayMode === 'grid' && visiblePages.length > VIRTUALIZE_THRESHOLD;
  const gridColumns = getGridColumnCount(viewportWidth);
  const overscanRows = getDevicePerformanceProfile({ viewportWidth }).virtualOverscanRows;

  const virtualWindow = useMemo(() => {
    if (!shouldVirtualizeGrid) return null;
    return computeVirtualWindow({
      totalItems: visiblePages.length,
      scrollTop: scrollState.scrollTop,
      viewportHeight: scrollState.viewportHeight,
      rowHeight: ESTIMATED_CARD_ROW_HEIGHT,
      columns: gridColumns,
      overscanRows,
    });
  }, [shouldVirtualizeGrid, visiblePages.length, scrollState, gridColumns, overscanRows]);

  const displayedPages = useMemo(() => {
    if (virtualWindow) {
      return visiblePages.slice(virtualWindow.startIndex, virtualWindow.endIndex);
    }
    return visiblePages.slice(0, visibleCount);
  }, [visiblePages, visibleCount, virtualWindow]);
  const remainingPages = virtualWindow
    ? 0
    : Math.max(0, visiblePages.length - displayedPages.length);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  if (pages.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-10 text-center max-w-2xl mx-auto mt-4">
        <div className="w-14 h-14 rounded-2xl bg-teal-50 text-[#087F73] flex items-center justify-center mx-auto">
          <Camera className="w-7 h-7" />
        </div>
        <h2 className="mt-4 text-xl font-semibold text-slate-900 text-balance">
          Kitap sayfalarını taramaya başlayın
        </h2>
        <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
          Arka kamerayla art arda sayfa çekin ya da galeriden toplu fotoğraf ve PDF yükleyin.
          Türkçe ve harekeli Arapça metinler yapıları korunarak çözümlenir.
        </p>

        <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
          <button
            type="button"
            onClick={onOpenCamera}
            className="min-h-[48px] px-5 py-3 rounded-xl bg-[#087F73] hover:bg-[#06665C] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Camera className="w-4 h-4" />
            <span>Kamerayla Tara</span>
          </button>
          <button
            type="button"
            onClick={onOpenFileUpload}
            className="min-h-[48px] px-5 py-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <FileUp className="w-4 h-4 text-[#087F73]" />
            <span>Fotoğraf / PDF Yükle</span>
          </button>
        </div>

        <div className="mt-8 pt-6 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4 text-left">
          <div>
            <div className="text-xs font-semibold text-[#10243D]">Paralel OCR</div>
            <p className="text-xs text-slate-500 mt-1">
              Aynı anda 4 sayfaya kadar hızlı işleme ve canlı sonuç akışı.
            </p>
          </div>
          <div>
            <div className="text-xs font-semibold text-[#10243D]">Birebir Yapı</div>
            <p className="text-xs text-slate-500 mt-1">
              Başlık, paragraf, haşiye, satır arası not, dipnot ve RTL Arapça desteği.
            </p>
          </div>
          <div>
            <div className="text-xs font-semibold text-[#10243D]">Cihazda Kayıt</div>
            <p className="text-xs text-slate-500 mt-1">
              Sayfalar otomatik saklanır; PDF, DOCX, EPUB, JSON ve Dewarp desteklenir.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar: Filter + Sub-view Switcher + Batch Selection */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/60 rounded-xl self-start">
          {[
            { id: 'all' as const, label: `Tümü (${pages.length})` },
            { id: 'done' as const, label: 'Okundu' },
            { id: 'pending' as const, label: 'Bekleyen' },
            { id: 'error' as const, label: 'Hatalı' },
            { id: 'warnings' as const, label: `Uyarı (${warningCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[34px] px-2.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap font-tabular ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(onBulkDeletePages || onBulkOcrPages) && (
            <button
              type="button"
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedIds([]);
              }}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                selectMode
                  ? 'border-[#087F73] bg-teal-50 text-teal-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>{selectMode ? 'Seçimi Kapat' : 'Toplu İşlem'}</span>
            </button>
          )}

          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-xl shrink-0">
            <button
              type="button"
              onClick={() => setDisplayMode('grid')}
              className={`min-h-[34px] px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                displayMode === 'grid'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Sayfa Kartları
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('stream')}
              className={`min-h-[34px] px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                displayMode === 'stream'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Canlı Metin Akışı
            </button>
          </div>
        </div>
      </div>

      {/* Batch Action Bar */}
      {selectMode && (
        <div className="bg-[#10243D] text-white rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 text-xs font-medium font-tabular">
            <span>{selectedIds.length} sayfa seçildi</span>
            <button
              type="button"
              onClick={() =>
                setSelectedIds(
                  selectedIds.length === visiblePages.length
                    ? []
                    : visiblePages.map((v) => v.page.id),
                )
              }
              className="underline text-teal-300 hover:text-teal-200"
            >
              {selectedIds.length === visiblePages.length
                ? 'Tümünü Kaldır'
                : 'Tümünü Seç'}
            </button>
          </div>
          <div className="flex items-center gap-2">
            {onBulkOcrPages && (
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  onBulkOcrPages(selectedIds);
                  setSelectedIds([]);
                  setSelectMode(false);
                }}
                className="min-h-[36px] px-3 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Seçilileri Oku</span>
              </button>
            )}
            {onBulkDeletePages && (
              <button
                type="button"
                disabled={selectedIds.length === 0}
                onClick={() => {
                  onBulkDeletePages(selectedIds);
                  setSelectedIds([]);
                  setSelectMode(false);
                }}
                className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Sil</span>
              </button>
            )}
          </div>
        </div>
      )}

      {visiblePages.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 text-center">
          <p className="text-sm text-slate-600">Bu filtrede sayfa bulunamadı.</p>
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className="mt-3 min-h-[38px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Tüm Sayfaları Göster
          </button>
        </div>
      ) : displayMode === 'grid' ? (
        <div className="space-y-4" ref={gridContainerRef}>
          {virtualWindow && virtualWindow.topSpacerPx > 0 && (
            <div style={{ height: virtualWindow.topSpacerPx }} aria-hidden="true" />
          )}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {displayedPages.map(
            ({
              page,
              originalIndex: index,
              qualityFlags,
              hasUnreadable,
              hasUncertain,
            }) => {
              const langLabel = getLanguageLabel(page.detectedLanguage);
              const firstBlock = page.blocks[0];
              const hasTranslation = page.blocks.some((b) =>
                Boolean(b.translation),
              );
              const isDragging = dragIndex === index;
              const isDragTarget =
                dragOverIndex === index && dragIndex !== index;
              const isSelected = selectedIds.includes(page.id);

              return (
                <article
                  key={page.id}
                  draggable={!selectMode}
                  onDragStart={() => setDragIndex(index)}
                  onDragOver={(e) => {
                    if (selectMode) return;
                    e.preventDefault();
                    setDragOverIndex(index);
                  }}
                  onDragLeave={() => {
                    if (dragOverIndex === index) setDragOverIndex(null);
                  }}
                  onDrop={(e) => {
                    if (selectMode) return;
                    e.preventDefault();
                    if (dragIndex !== null && dragIndex !== index) {
                      onMovePage(dragIndex, index);
                    }
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  className={`bg-white border rounded-2xl overflow-hidden flex flex-col transition-all [content-visibility:auto] ${
                    isSelected
                      ? 'border-[#087F73] ring-2 ring-teal-700/20'
                      : isDragTarget
                        ? 'border-teal-600 ring-2 ring-teal-600/20'
                        : 'border-slate-200 hover:border-slate-300'
                  } ${isDragging ? 'opacity-50' : ''}`}
                >
                  {/* Thumbnail Click Area -> Side-by-Side Editor */}
                  <button
                    type="button"
                    onClick={() =>
                      selectMode ? toggleSelect(page.id) : onSelectPage(page.id)
                    }
                    className="relative aspect-[3/4] w-full bg-[#EEF2F5] overflow-hidden group text-left"
                    aria-label={`Sayfa ${index + 1} düzenleyicide aç`}
                  >
                    <BlobImage
                      blob={page.thumbnailBlob}
                      alt={`Sayfa ${index + 1}`}
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                    />
                    <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#10243D]/80 via-[#10243D]/30 to-transparent pointer-events-none" />
                    <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-white">
                      <span className="text-xs font-semibold font-tabular">
                        Sayfa {index + 1}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-white/95">
                        {selectMode ? (
                          isSelected ? (
                            <CheckSquare className="w-4 h-4 text-teal-300" />
                          ) : (
                            <Square className="w-4 h-4 text-white/80" />
                          )
                        ) : (
                          <>
                            <Eye className="w-3.5 h-3.5" />
                            Düzenle
                          </>
                        )}
                      </span>
                    </div>
                  </button>

                  {/* Status & Metadata (Clean Unboxed Text) */}
                  <div className="p-3 space-y-2 flex-1 flex flex-col justify-between">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        {page.status === 'idle' && (
                          <span className="inline-flex items-center gap-1 text-slate-500">
                            <Clock className="w-3.5 h-3.5" />
                            Bekliyor
                          </span>
                        )}
                        {page.status === 'queued' && (
                          <span className="inline-flex items-center gap-1 text-[#10243D] font-medium">
                            <Clock className="w-3.5 h-3.5" />
                            Sırada
                          </span>
                        )}
                        {page.status === 'processing' && (
                          <span className="inline-flex items-center gap-1 text-[#087F73] font-medium">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Okunuyor...
                          </span>
                        )}
                        {page.status === 'done' && (
                          <span className="inline-flex items-center gap-1 text-[#087F73] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Okundu
                          </span>
                        )}
                        {page.status === 'error' && (
                          <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Hata
                          </span>
                        )}

                        {langLabel && (
                          <span className="text-[11px] text-slate-500 truncate">
                            {langLabel}
                          </span>
                        )}
                      </div>

                      {/* Quality flags from pageQuality.ts */}
                      {qualityFlags.length > 0 && (
                        <div className="text-[11px] text-amber-800 flex items-center gap-1.5 flex-wrap">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          <span>
                            {qualityFlags
                              .map((f) => PAGE_QUALITY_LABELS[f])
                              .join(' · ')}
                          </span>
                        </div>
                      )}

                      {/* Live OCR Preview Snippet */}
                      {page.status === 'done' && firstBlock && (
                        <div
                          dir={firstBlock.dir}
                          className={`text-xs text-slate-700 line-clamp-3 leading-relaxed border-t border-slate-100 pt-2 ${
                            firstBlock.dir === 'rtl'
                              ? 'font-arabic text-right'
                              : 'font-book-serif'
                          }`}
                        >
                          {firstBlock.text}
                        </div>
                      )}

                      {page.status === 'done' && page.blocks.length === 0 && (
                        <div className="text-xs text-slate-400 border-t border-slate-100 pt-2">
                          Sayfada metin bulunamadı.
                        </div>
                      )}

                      {page.status === 'error' && (
                        <div className="border-t border-slate-100 pt-2 space-y-1.5">
                          <p className="text-[11px] text-red-700 line-clamp-2">
                            {page.error}
                          </p>
                          <button
                            type="button"
                            onClick={() => onRetryPageOcr(page.id)}
                            className="w-full min-h-[36px] px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold transition-colors"
                          >
                            Tekrar Dene
                          </button>
                        </div>
                      )}

                      {(hasUnreadable ||
                        hasUncertain ||
                        hasTranslation ||
                        page.filterApplied) && (
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                          {page.filterApplied && (
                            <span className="text-slate-600">Filtreli görünüm</span>
                          )}
                          {hasUnreadable && (
                            <span className="text-amber-700 font-medium">
                              [okunamadı]
                            </span>
                          )}
                          {hasUncertain && (
                            <span className="text-[#10243D] font-medium">
                              [?şüpheli]
                            </span>
                          )}
                          {hasTranslation && (
                            <span className="text-[#087F73] font-medium">
                              Çeviri hazır
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Page Actions Toolbar (Accessible Touch Targets) */}
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-1">
                      <div className="flex items-center">
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={() => onMovePage(index, index - 1)}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-[#10243D] hover:bg-[#F4F6F8] disabled:opacity-25 transition-colors"
                          title="Önceki sıraya taşı"
                          aria-label={`Sayfa ${index + 1} geri taşı`}
                        >
                          <ArrowLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={index === pages.length - 1}
                          onClick={() => onMovePage(index, index + 1)}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-[#10243D] hover:bg-[#F4F6F8] disabled:opacity-25 transition-colors"
                          title="Sonraki sıraya taşı"
                          aria-label={`Sayfa ${index + 1} ileri taşı`}
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex items-center">
                        <button
                          type="button"
                          onClick={() => onRotatePage(page.id)}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-[#10243D] hover:bg-[#F4F6F8] transition-colors"
                          title="90° döndür"
                          aria-label={`Sayfa ${index + 1} döndür`}
                        >
                          <RotateCw className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRetakePage(page.id)}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-[#087F73] hover:bg-[#087F73]/10 transition-colors"
                          title="Yeniden çek"
                          aria-label={`Sayfa ${index + 1} yeniden çek`}
                        >
                          <Camera className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePage(page.id)}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-red-600 hover:bg-red-50 transition-colors"
                          title="Sayfayı sil"
                          aria-label={`Sayfa ${index + 1} sil`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            },
          )}
        </div>
        {virtualWindow && virtualWindow.bottomSpacerPx > 0 && (
          <div style={{ height: virtualWindow.bottomSpacerPx }} aria-hidden="true" />
        )}
        {remainingPages > 0 && (
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setVisibleCount((c) => c + 40)}
              className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-xs font-semibold text-[#10243D] font-tabular"
            >
              Daha Fazla Göster ({remainingPages} kaldı)
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount(visiblePages.length)}
              className="min-h-[42px] px-4 rounded-xl text-xs font-semibold text-[#087F73] hover:bg-[#087F73]/10"
            >
              Tümünü Göster
            </button>
          </div>
        )}
        </div>
      ) : (
        /* Live Text Stream View */
        <div className="space-y-4">
          {displayedPages.map(({ page, originalIndex: index, qualityFlags }) => {
            const bodyBlocks = page.blocks.filter((b) => b.type !== 'footnote');
            const footnotes = page.blocks.filter((b) => b.type === 'footnote');

            return (
              <section
                key={page.id}
                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onSelectPage(page.id)}
                      className="w-11 h-14 rounded-lg overflow-hidden border border-slate-200 shrink-0"
                    >
                      <BlobImage
                        blob={page.thumbnailBlob}
                        alt={`Sayfa ${index + 1}`}
                        className="w-full h-full object-cover"
                      />
                    </button>
                    <div>
                      <div className="text-sm font-semibold text-slate-900 font-tabular">
                        Sayfa {index + 1}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {page.status === 'processing'
                          ? 'Çözümleniyor...'
                          : page.status === 'queued'
                            ? 'Sırada bekliyor'
                            : page.status === 'error'
                              ? 'Hata oluştu'
                              : page.status === 'done'
                                ? `${page.blocks.length} blok`
                                : 'OCR bekleniyor'}
                        {getLanguageLabel(page.detectedLanguage) &&
                          ` · ${getLanguageLabel(page.detectedLanguage)}`}
                        {qualityFlags.length > 0 &&
                          ` · ${qualityFlags.map((f) => PAGE_QUALITY_LABELS[f]).join(', ')}`}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {page.status === 'done' && page.blocks.length > 0 && (
                      <button
                        type="button"
                        disabled={page.translating}
                        onClick={() => onTranslatePage(page.id)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 transition-colors disabled:opacity-50"
                      >
                        {page.translating ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#087F73]" />
                        ) : (
                          <Languages className="w-3.5 h-3.5 text-[#087F73]" />
                        )}
                        <span>Türkçeye Çevir</span>
                      </button>
                    )}
                    {page.status === 'error' && (
                      <button
                        type="button"
                        onClick={() => onRetryPageOcr(page.id)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-xs font-semibold text-red-700 transition-colors"
                      >
                        Tekrar Dene
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onSelectPage(page.id)}
                      className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#10243D] hover:bg-[#163459] text-xs font-semibold text-white transition-colors"
                    >
                      Yan Yana Düzenle
                    </button>
                  </div>
                </div>

                {page.status === 'processing' && (
                  <div className="flex items-center gap-2 text-sm text-[#087F73] py-3">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Sayfa OCR ile okunuyor...</span>
                  </div>
                )}

                {page.status === 'error' && (
                  <p className="text-xs text-red-700">{page.error}</p>
                )}

                {page.status === 'done' && (
                  <div className="space-y-3">
                    {bodyBlocks.map((blk) => {
                      const locMap: Record<string, string> = {
                        main: 'Ana Metin',
                        top_margin: 'Üst Kenar',
                        bottom_margin: 'Alt Kenar',
                        right_margin: 'Sağ Kenar',
                        left_margin: 'Sol Kenar',
                        interlinear: 'Satır Arası',
                      };
                      const isNote =
                        blk.type === 'hasiye' || blk.type === 'interlinear';
                      return (
                        <div
                          key={blk.id}
                          className={`space-y-1.5 ${
                            isNote
                              ? 'bg-[#F4F6F8] border border-slate-200 rounded-xl p-3'
                              : ''
                          }`}
                        >
                          {isNote && (
                            <div className="text-[11px] font-medium text-slate-500">
                              {blk.type === 'hasiye'
                                ? 'Haşiye'
                                : 'Satır Arası Not'}
                              {blk.location && locMap[blk.location]
                                ? ` · ${locMap[blk.location]}`
                                : ''}
                            </div>
                          )}
                          <div
                            dir={blk.dir}
                            className={`${
                              blk.dir === 'rtl'
                                ? 'font-arabic text-right text-lg'
                                : 'font-book-serif text-[15px]'
                            } ${
                              blk.type === 'heading'
                                ? 'text-xl font-bold text-[#10243D]'
                                : blk.type === 'subheading'
                                  ? 'text-base font-semibold text-slate-900'
                                  : isNote
                                    ? 'text-slate-700 text-sm leading-relaxed'
                                    : 'text-slate-800 leading-relaxed'
                            }`}
                          >
                            {blk.text}
                          </div>
                          {blk.translation && blk.translation !== blk.text && (
                            <div
                              dir="ltr"
                              className="text-sm text-slate-600 bg-[#F4F6F8] border border-slate-200/70 rounded-xl px-3.5 py-2.5 font-book-serif"
                            >
                              {blk.translation}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {footnotes.length > 0 && (
                      <div className="pt-3 mt-4 border-t border-slate-200 space-y-2">
                        {footnotes.map((fn) => (
                          <div key={fn.id} className="space-y-1">
                            <div
                              dir={fn.dir}
                              className={`text-xs text-slate-600 ${
                                fn.dir === 'rtl'
                                  ? 'font-arabic text-right text-sm'
                                  : 'font-book-serif'
                              }`}
                            >
                              {fn.footnoteMarker ? `[${fn.footnoteMarker}] ` : ''}
                              {fn.text}
                            </div>
                            {fn.translation && fn.translation !== fn.text && (
                              <div
                                dir="ltr"
                                className="text-xs text-slate-500 italic pl-2"
                              >
                                {fn.footnoteMarker
                                  ? `[${fn.footnoteMarker}] `
                                  : ''}
                                {fn.translation}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}
          {remainingPages > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + 40)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-xs font-semibold text-[#10243D] font-tabular"
              >
                Daha Fazla Göster ({remainingPages} kaldı)
              </button>
              <button
                type="button"
                onClick={() => setVisibleCount(visiblePages.length)}
                className="min-h-[42px] px-4 rounded-xl text-xs font-semibold text-[#087F73] hover:bg-[#087F73]/10"
              >
                Tümünü Göster
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export const PageGrid = memo(PageGridInner);
