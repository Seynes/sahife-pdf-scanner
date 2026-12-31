import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Crop,
  Languages,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Trash2,
  Waves,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  getLanguageMeta,
  type SupportedLanguage,
} from '../lib/languages';
import {
  analyzeBlockOcrQuality,
  analyzePageOcrQuality,
} from '../lib/ocrQualityAnalyzer';
import { getPageQualityFlags, PAGE_QUALITY_LABELS } from '../lib/pageQuality';
import type { VisualFilterOptions, VisualFilterPreset } from '../lib/visualFilters';
import type {
  BlockLocation,
  BlockType,
  BookPage,
  OcrBlock,
  TextDirection,
} from '../types';
import { BlobImage } from './BlobImage';
import { DewarpPanel } from './DewarpPanel';
import { MedreseWorkshopPanel } from './MedreseWorkshopPanel';

interface SideBySideEditorProps {
  pages: BookPage[];
  activePageId: string | null;
  onSelectPage: (pageId: string) => void;
  onBackToGrid: () => void;
  onUpdateBlocks: (pageId: string, blocks: OcrBlock[]) => void;
  onUpdatePage?: (pageId: string, patch: Partial<BookPage>) => void;
  onRotatePage: (pageId: string) => void;
  onMovePage?: (fromIndex: number, toIndex: number) => void;
  onDeletePage?: (pageId: string) => void;
  onAddPages?: () => void;
  onRetakePage: (pageId: string) => void;
  onAdjustCorners?: (pageId: string) => void;
  onApplyVisualFilter?: (pageId: string, options: VisualFilterOptions) => Promise<void> | void;
  onApplyDewarpToPage?: (
    pageId: string,
    result: { blob: Blob; width: number; height: number; applyToOcr: boolean },
  ) => Promise<void> | void;
  onRunOcrForPage: (pageId: string) => void;
  onTranslatePage: (pageId: string) => void;
  sourceLang?: SupportedLanguage;
  targetLang?: SupportedLanguage;
  otaTranscription?: boolean;
  onToggleOtaTranscription?: (enabled: boolean) => void;
  onNotify?: (tone: 'success' | 'error' | 'info', text: string) => void;
}

const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  heading: 'Ana Başlık',
  subheading: 'Alt Başlık',
  paragraph: 'Paragraf',
  footnote: 'Dipnot',
  hasiye: 'Haşiye',
  interlinear: 'Satır Arası Not',
};

const LOCATION_LABELS: Record<BlockLocation, string> = {
  main: 'Ana Metin',
  top_margin: 'Üst Kenar',
  bottom_margin: 'Alt Kenar',
  right_margin: 'Sağ Kenar',
  left_margin: 'Sol Kenar',
  interlinear: 'Satır Arası',
};

export function SideBySideEditor({
  pages,
  activePageId,
  onSelectPage,
  onBackToGrid,
  onUpdateBlocks,
  onUpdatePage,
  onRotatePage,
  onMovePage,
  onDeletePage,
  onAddPages,
  onRetakePage,
  onAdjustCorners,
  onApplyVisualFilter,
  onApplyDewarpToPage,
  onRunOcrForPage,
  onTranslatePage,
  sourceLang = DEFAULT_SOURCE_LANG,
  targetLang = DEFAULT_TARGET_LANG,
  otaTranscription = true,
  onToggleOtaTranscription,
  onNotify,
}: SideBySideEditorProps) {
  const srcMeta = getLanguageMeta(sourceLang);
  const tgtMeta = getLanguageMeta(targetLang);
  const [zoom, setZoom] = useState(1);
  const [mobilePane, setMobilePane] = useState<'split' | 'photo' | 'text'>('split');
  const [textViewMode, setTextViewMode] = useState<'original' | 'translation' | 'both'>('both');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Single "Gelişmiş" Drawer (Dewarp + Görsel Filtre + Kalite Uyarıları)
  const [showAdvancedDrawer, setShowAdvancedDrawer] = useState(false);
  const [filterPreset, setFilterPreset] = useState<VisualFilterPreset>('color');
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(0);
  const [isApplyingFilter, setIsApplyingFilter] = useState(false);

  // Inline Dewarp Modal
  const [dewarpOpen, setDewarpOpen] = useState(false);

  const currentIndex = pages.findIndex((p) => p.id === activePageId);
  const page = currentIndex >= 0 ? pages[currentIndex] : pages[0];

  useEffect(() => {
    setZoom(1);
    setFilterPreset(page?.filterApplied ? 'enhance' : 'color');
    setBrightness(0);
    setContrast(0);
  }, [page?.id]);

  if (!page) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
        <p className="text-sm text-slate-600">Düzenlenecek sayfa bulunamadı.</p>
        <button
          type="button"
          onClick={onBackToGrid}
          className="mt-4 min-h-[44px] px-4 py-2 rounded-xl bg-[#087F73] text-white text-sm font-semibold"
        >
          Sayfalara Dön
        </button>
      </div>
    );
  }

  const pageIdx = pages.findIndex((p) => p.id === page.id);
  const pageNumber = pageIdx + 1;
  const hasPrev = pageNumber > 1;
  const hasNext = pageNumber < pages.length;

  // 100+ sayfalık kitaplarda yan panelde yalnızca aktif sayfa çevresini DOM'da tut
  const THUMB_WINDOW_RADIUS = 10;
  const useThumbWindow = pages.length > 25;
  const windowStart = useThumbWindow
    ? Math.max(0, pageIdx - THUMB_WINDOW_RADIUS)
    : 0;
  const windowEnd = useThumbWindow
    ? Math.min(pages.length, pageIdx + THUMB_WINDOW_RADIUS + 1)
    : pages.length;
  const visibleSidebarPages = pages.slice(windowStart, windowEnd);

  const hasTranslations = page.blocks.some((b) =>
    Boolean(b.translation && b.translation.trim()),
  );
  const unreadableCount = page.blocks.reduce(
    (acc, b) => acc + (b.text.match(/\[okunamadı\]/g)?.length ?? 0),
    0,
  );
  const uncertainCount = page.blocks.reduce(
    (acc, b) => acc + (b.text.match(/\[\?[^\]]+\]/g)?.length ?? 0),
    0,
  );
  const qualityFlags = getPageQualityFlags(page);
  const pageQualityReport = analyzePageOcrQuality(page.blocks);
  const warningCount = unreadableCount + uncertainCount + qualityFlags.length;

  const copyText = async (text: string, key: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify?.('success', label);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
    } catch {
      onNotify?.('error', 'Panoya kopyalanamadı.');
    }
  };

  const handleCopyAll = () => {
    const joined = page.blocks
      .map((b) =>
        textViewMode === 'translation' && b.translation ? b.translation : b.text,
      )
      .filter(Boolean)
      .join('\n\n');
    if (!joined) return;
    void copyText(joined, 'all', `Sayfa ${pageNumber} metni kopyalandı.`);
  };

  const applyFilter = async (
    nextPreset: VisualFilterPreset,
    nextBrightness: number,
    nextContrast: number,
  ) => {
    if (!onApplyVisualFilter) return;
    setIsApplyingFilter(true);
    try {
      await onApplyVisualFilter(page.id, {
        preset: nextPreset,
        brightness: nextBrightness,
        contrast: nextContrast,
      });
    } finally {
      setIsApplyingFilter(false);
    }
  };

  const updateSingleBlock = (blockId: string, patch: Partial<OcrBlock>) => {
    const next = page.blocks.map((b) => {
      if (b.id !== blockId) return b;
      const isEditingText =
        'text' in patch && patch.text !== undefined && patch.text !== b.text;
      return {
        ...b,
        ...patch,
        ...(isEditingText && b.originalOcrText === undefined
          ? { originalOcrText: b.text }
          : {}),
      };
    });
    onUpdateBlocks(page.id, next);
  };

  const moveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= page.blocks.length) return;
    const copy = [...page.blocks];
    const [removed] = copy.splice(index, 1);
    copy.splice(target, 0, removed);
    onUpdateBlocks(page.id, copy);
  };

  const deleteBlock = (blockId: string) => {
    onUpdateBlocks(
      page.id,
      page.blocks.filter((b) => b.id !== blockId),
    );
  };

  const addBlock = () => {
    const newBlock: OcrBlock = {
      id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      type: 'paragraph',
      location: 'main',
      dir: page.detectedLanguage === 'ar' ? 'rtl' : 'ltr',
      text: '',
    };
    onUpdateBlocks(page.id, [...page.blocks, newBlock]);
  };

  return (
    <div className="space-y-3 pb-6 lg:pb-0">
      {/* Editor Top Navigation Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToGrid}
            className="min-h-[40px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Sayfalar</span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={() => hasPrev && onSelectPage(pages[pageNumber - 2].id)}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-50 disabled:opacity-35 transition-colors"
              aria-label="Önceki sayfa"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-semibold text-[#10243D] font-tabular whitespace-nowrap">
              {pageNumber} / {pages.length}
            </span>
            <button
              type="button"
              disabled={!hasNext}
              onClick={() => hasNext && onSelectPage(pages[pageNumber].id)}
              className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-xl border border-slate-200 hover:bg-slate-50 disabled:opacity-35 transition-colors"
              aria-label="Sonraki sayfa"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile Split Switch */}
        <div className="flex lg:hidden items-center gap-1 p-1 bg-slate-200/60 rounded-xl">
          {[
            { id: 'split' as const, label: 'Yan Yana' },
            { id: 'photo' as const, label: 'Görsel' },
            { id: 'text' as const, label: 'Metin' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobilePane(tab.id)}
              className={`min-h-[32px] px-2.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                mobilePane === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* OCR, Copy & Translation Actions */}
        <div className="flex items-center gap-2 flex-wrap">
          {page.blocks.length > 0 && (
            <button
              type="button"
              onClick={handleCopyAll}
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              {copiedKey === 'all' ? (
                <Check className="w-3.5 h-3.5 text-[#087F73]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>Kopyala</span>
            </button>
          )}

          <button
            type="button"
            disabled={page.status === 'processing'}
            onClick={() => onRunOcrForPage(page.id)}
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#10243D] hover:bg-[#163459] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            {page.status === 'processing' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-300" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 text-teal-300" />
            )}
            <span>{page.blocks.length > 0 ? 'Yeniden Oku' : 'Sayfayı Oku'}</span>
          </button>

          <button
            type="button"
            disabled={page.translating || page.status === 'processing'}
            onClick={() => onTranslatePage(page.id)}
            title={
              page.blocks.length === 0
                ? 'Metin yok: önce OCR çalıştırılıp ardından çevrilir'
                : undefined
            }
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#087F73] hover:bg-[#06665C] disabled:opacity-45 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            {page.translating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Languages className="w-3.5 h-3.5" />
            )}
            <span>{targetLang === 'tr' ? 'Türkçeye Çevir' : `${tgtMeta.shortLabel} Çevir`}</span>
          </button>
        </div>
      </div>

      {/* Main Workspace: Desktop 3-Column (Thumb Sidebar + Photo + OCR Editor) */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        {/* Desktop Page Thumbnails Sidebar */}
        <aside className="hidden lg:flex flex-col w-28 shrink-0 bg-white border border-slate-200 rounded-2xl p-2.5 gap-2 lg:sticky lg:top-16 max-h-[calc(100vh-120px)] overflow-y-auto">
          <div className="flex items-center justify-between px-1 pb-1 border-b border-slate-100">
            <span className="text-[11px] font-semibold text-slate-600 font-tabular">
              {pages.length} Sayfa
            </span>
            {onAddPages && (
              <button
                type="button"
                onClick={onAddPages}
                title="Sayfa ekle"
                aria-label="Sayfa ekle"
                className="w-6 h-6 flex items-center justify-center rounded-md hover:bg-teal-50 text-[#087F73]"
              >
                <Plus className="w-4 h-4" />
              </button>
            )}
          </div>

          {useThumbWindow && windowStart > 0 && (
            <button
              type="button"
              onClick={() => onSelectPage(pages[Math.max(0, windowStart - 1)].id)}
              className="w-full py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-semibold text-slate-700 font-tabular"
            >
              ↑ 1–{windowStart}
            </button>
          )}

          {visibleSidebarPages.map((item, offset) => {
            const idx = windowStart + offset;
            const active = item.id === page.id;
            return (
              <div key={item.id} className="space-y-1">
                <button
                  type="button"
                  onClick={() => onSelectPage(item.id)}
                  className={`relative w-full aspect-[3/4] rounded-lg overflow-hidden border-2 transition-colors ${
                    active ? 'border-[#087F73] ring-2 ring-teal-700/15' : 'border-transparent hover:border-slate-300'
                  }`}
                >
                  <BlobImage
                    blob={item.thumbnailBlob}
                    alt={`Sayfa ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
                  <span
                    className={`absolute bottom-1 left-1 px-1.5 py-0.5 rounded text-[10px] font-tabular font-semibold ${
                      active ? 'bg-[#087F73] text-white' : 'bg-[#10243D]/80 text-white'
                    }`}
                  >
                    {idx + 1}
                  </span>
                </button>
                {active && (onMovePage || onDeletePage) && (
                  <div className="flex items-center justify-center gap-0.5">
                    {onMovePage && (
                      <>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMovePage(idx, idx - 1)}
                          aria-label="Yukarı taşı"
                          className="w-7 h-7 flex items-center justify-center rounded hover:bg-slate-100 text-slate-600 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === pages.length - 1}
                          onClick={() => onMovePage(idx, idx + 1)}
                          aria-label="Aşağı taşı"
                          className="w-7 h-7 flex items-center justify-center rounded hover:bg-slate-100 text-slate-600 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    {onDeletePage && (
                      <button
                        type="button"
                        onClick={() => onDeletePage(item.id)}
                        aria-label="Sayfayı sil"
                        className="w-7 h-7 flex items-center justify-center rounded hover:bg-red-50 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {useThumbWindow && windowEnd < pages.length && (
            <button
              type="button"
              onClick={() => onSelectPage(pages[windowEnd].id)}
              className="w-full py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-semibold text-slate-700 font-tabular"
            >
              ↓ {windowEnd + 1}–{pages.length}
            </button>
          )}
        </aside>

        {/* Center + Right Split */}
        <div className="flex-1 min-w-0 w-full grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          {/* LEFT PANE: Original / Filtered Scanned Photo Viewer */}
          <div
            className={`bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col lg:sticky lg:top-16 ${
              mobilePane === 'text' ? 'hidden lg:flex' : 'flex'
            } ${mobilePane === 'split' ? 'h-[42vh] lg:h-[calc(100vh-145px)]' : 'h-[70vh] lg:h-[calc(100vh-145px)]'}`}
          >
            {/* Photo Toolbar */}
            <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between gap-2 bg-[#F5F7F9] shrink-0 overflow-x-auto">
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-slate-200/70 text-slate-700"
                  aria-label="Uzaklaştır"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="min-h-[34px] px-1.5 rounded-lg hover:bg-slate-200/70 text-xs font-tabular text-slate-700"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-slate-200/70 text-slate-700"
                  aria-label="Yakınlaştır"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onRotatePage(page.id)}
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-slate-200/70 text-slate-700"
                  title="90° döndür"
                  aria-label="Sayfayı döndür"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
                {onAdjustCorners && (
                  <button
                    type="button"
                    onClick={() => onAdjustCorners(page.id)}
                    className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-slate-200/70 text-slate-700"
                    title="Köşeleri düzelt ve kırp"
                    aria-label="Köşeleri düzelt"
                  >
                    <Crop className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowAdvancedDrawer((v) => !v)}
                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    showAdvancedDrawer || page.filterApplied
                      ? 'bg-teal-50 text-teal-800 border border-teal-200'
                      : 'hover:bg-slate-200/70 text-slate-700'
                  }`}
                  title="Gelişmiş: Kalite uyarıları, Dewarp ve görsel filtreler"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Gelişmiş</span>
                  {warningCount > 0 && (
                    <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-100 text-amber-900 text-[10px] font-bold font-tabular flex items-center justify-center">
                      {warningCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onRetakePage(page.id)}
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-teal-50 text-[#087F73]"
                  title="Yeniden çek"
                  aria-label="Sayfayı yeniden çek"
                >
                  <Camera className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Single Collapsible "Gelişmiş" Drawer: Quality + Dewarp + Display Filters */}
            {showAdvancedDrawer && (
              <div className="px-3.5 py-3 border-b border-slate-200 bg-white space-y-3 shrink-0">
                {/* 1. Grounded Quality Summary */}
                <div
                  className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
                    warningCount > 0
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-teal-50/70 border-teal-200 text-teal-900'
                  }`}
                >
                  {warningCount > 0 ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-[#087F73] mt-0.5" />
                  )}
                  <span className="leading-snug">
                    {warningCount === 0
                      ? 'Belirsiz veya okunamayan işaret tespit edilmedi.'
                      : [
                          unreadableCount > 0 ? `${unreadableCount} [okunamadı]` : '',
                          uncertainCount > 0 ? `${uncertainCount} [?şüpheli]` : '',
                          ...qualityFlags.map((f) => PAGE_QUALITY_LABELS[f]),
                        ]
                          .filter(Boolean)
                          .join(' · ') + ' — fotoğraftan doğrulayabilirsiniz.'}
                  </span>
                </div>

                {/* 2. Dewarp Action */}
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-[#F5F7F9]">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#10243D]">
                      Dewarp (Şerit Kavis Düzeltme)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Kenar kesmesiz, çift yönlü · OCR kopyasını varsayılan olarak değiştirmez
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDewarpOpen(true)}
                    className="min-h-[34px] px-3 rounded-lg bg-[#10243D] hover:bg-[#163459] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Waves className="w-3.5 h-3.5 text-teal-300" />
                    <span>Aç</span>
                  </button>
                </div>

                {/* 2b. Transcription & Script Fine-Tuning (collapsed inside Gelişmiş drawer) */}
                {onToggleOtaTranscription && (
                  <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-[#F5F7F9] cursor-pointer">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#10243D]">
                        Osmanlıca (OTA) transkripsiyon + çeviri
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Aktif çift: {srcMeta.shortLabel} → {tgtMeta.shortLabel}. Açıkken asıla sadık transkripsiyon korunarak çeviri yapılır.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={otaTranscription}
                      onChange={(e) => onToggleOtaTranscription(e.target.checked)}
                      className="w-4 h-4 accent-[#087F73] rounded shrink-0"
                    />
                  </label>
                )}

                {/* 2c. Classic Medrese Study Workshop (Kırık Mana, Terkip, Toplu Mana, Soru-Cevap) */}
                <MedreseWorkshopPanel
                  page={page}
                  onUpdateBlock={updateSingleBlock}
                  onUpdatePage={onUpdatePage}
                  onNotify={onNotify}
                />

                {/* 3. Display-only Visual Filters */}
                {onApplyVisualFilter && (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-4 gap-1.5">
                      {(
                        [
                          { id: 'color', label: 'Renkli' },
                          { id: 'enhance', label: 'Belge Net' },
                          { id: 'grayscale', label: 'Gri' },
                          { id: 'bw', label: 'Siyah-Beyaz' },
                        ] as Array<{ id: VisualFilterPreset; label: string }>
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isApplyingFilter}
                          onClick={() => {
                            setFilterPreset(opt.id);
                            void applyFilter(opt.id, brightness, contrast);
                          }}
                          className={`min-h-[34px] px-2 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                            filterPreset === opt.id
                              ? 'bg-[#10243D] text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-[11px] text-slate-600">
                      <label className="space-y-1">
                        <div className="flex justify-between font-tabular">
                          <span>Parlaklık</span>
                          <span className="font-semibold text-slate-900">
                            {brightness > 0 ? `+${brightness}` : brightness}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-50}
                          max={50}
                          step={5}
                          value={brightness}
                          onChange={(e) => setBrightness(Number(e.target.value))}
                          onMouseUp={() => void applyFilter(filterPreset, brightness, contrast)}
                          onTouchEnd={() => void applyFilter(filterPreset, brightness, contrast)}
                          className="w-full accent-[#087F73]"
                        />
                      </label>
                      <label className="space-y-1">
                        <div className="flex justify-between font-tabular">
                          <span>Kontrast</span>
                          <span className="font-semibold text-slate-900">
                            {contrast > 0 ? `+${contrast}` : contrast}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-50}
                          max={50}
                          step={5}
                          value={contrast}
                          onChange={(e) => setContrast(Number(e.target.value))}
                          onMouseUp={() => void applyFilter(filterPreset, brightness, contrast)}
                          onTouchEnd={() => void applyFilter(filterPreset, brightness, contrast)}
                          className="w-full accent-[#087F73]"
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>OCR her zaman filtresiz renkli kopyayı kullanır.</span>
                      <button
                        type="button"
                        disabled={isApplyingFilter}
                        onClick={() => void applyFilter(filterPreset, brightness, contrast)}
                        className="text-[#087F73] font-semibold hover:underline whitespace-nowrap"
                      >
                        {isApplyingFilter ? 'Uygulanıyor...' : 'Uygula'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex-1 overflow-auto bg-[#E8EDF1] p-3 flex items-start justify-center">
              <div
                style={{
                  width: `${zoom * 100}%`,
                  maxWidth: zoom === 1 ? '100%' : 'none',
                }}
                className="transition-[width] duration-150 shrink-0"
              >
                <BlobImage
                  blob={page.imageBlob}
                  alt={`Sayfa ${pageNumber} taraması`}
                  observeVisibility={false}
                  className="w-full h-auto rounded-lg shadow-sm border border-slate-200 bg-white"
                />
              </div>
            </div>
          </div>

          {/* RIGHT PANE: Structured OCR & Translation Editor */}
          <div
            className={`bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4 ${
              mobilePane === 'photo' ? 'hidden lg:block' : 'block'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-semibold text-[#10243D]">Çözümlenen Metin</h3>
                <p className="text-xs text-slate-500 font-tabular">
                  {page.blocks.length} yapısal blok · otomatik kaydedilir
                </p>
                {page.blocks.length > 0 && (
                  <p className="text-[11px] text-slate-500 font-tabular mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span
                      className={
                        pageQualityReport.confidence === 'high'
                          ? 'text-[#087F73] font-medium'
                          : pageQualityReport.confidence === 'medium'
                            ? 'text-amber-700 font-medium'
                            : 'text-red-700 font-medium'
                      }
                    >
                      Güven: %{pageQualityReport.score}
                    </span>
                    {pageQualityReport.totalDiacritics > 0 && (
                      <span>Hareke: {pageQualityReport.totalDiacritics}</span>
                    )}
                    {pageQualityReport.totalSuspects > 0 && (
                      <span className="text-amber-700">
                        Şüpheli: {pageQualityReport.totalSuspects}
                      </span>
                    )}
                    {pageQualityReport.mixedScriptLineCount > 0 && (
                      <span>Karma satır: {pageQualityReport.mixedScriptLineCount}</span>
                    )}
                    {pageQualityReport.editedBlockCount > 0 && (
                      <span className="text-[#10243D]">
                        Düzenlenen: {pageQualityReport.editedBlockCount}
                      </span>
                    )}
                  </p>
                )}
              </div>

              {hasTranslations && (
                <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-xl">
                  {[
                    { id: 'original' as const, label: 'Asıl' },
                    { id: 'translation' as const, label: 'Çeviri' },
                    { id: 'both' as const, label: 'İki Dilli' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setTextViewMode(m.id)}
                      className={`min-h-[32px] px-2.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                        textViewMode === m.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Quality warnings are consolidated inside the "Gelişmiş" drawer above */}

            {page.status === 'error' && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{page.error || 'OCR işlemi başarısız oldu.'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onRunOcrForPage(page.id)}
                  className="min-h-[36px] px-3 rounded-lg bg-red-700 text-white font-semibold shrink-0"
                >
                  Tekrar Dene
                </button>
              </div>
            )}

            {page.translationError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                {page.translationError}
              </div>
            )}

            {page.status === 'processing' && (
              <div className="py-10 text-center space-y-2">
                <Loader2 className="w-6 h-6 animate-spin text-[#087F73] mx-auto" />
                <p className="text-sm text-slate-600">Sayfa okunuyor...</p>
              </div>
            )}

            {page.blocks.length === 0 && page.status !== 'processing' && (
              <div className="py-8 text-center space-y-3 border border-dashed border-slate-200 rounded-xl">
                <p className="text-sm text-slate-600">
                  {page.status === 'done'
                    ? 'Bu sayfadan metin çıkarılmadı. Elle blok ekleyebilirsiniz.'
                    : 'Bu sayfa henüz okunmadı.'}
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRunOcrForPage(page.id)}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#087F73] text-white text-xs font-semibold"
                  >
                    Sayfayı Oku (OCR)
                  </button>
                  <button
                    type="button"
                    onClick={addBlock}
                    className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold"
                  >
                    + Blok Ekle
                  </button>
                </div>
              </div>
            )}

            {/* Editable Blocks List */}
            <div className="space-y-4">
              {page.blocks.map((blk, idx) => {
                const showOriginal =
                  !hasTranslations ||
                  textViewMode === 'original' ||
                  textViewMode === 'both';
                const showTranslation =
                  hasTranslations &&
                  (textViewMode === 'translation' || textViewMode === 'both');
                const blockReport = analyzeBlockOcrQuality(blk);
                const suspectSummary =
                  blockReport.suspects.length > 0
                    ? blockReport.suspects
                        .slice(0, 3)
                        .map((s) =>
                          s.kind === 'orphan_diacritic'
                            ? 'Askıda hareke'
                            : s.kind === 'replacement_char'
                              ? 'Bozuk karakter'
                              : s.value,
                        )
                        .join(', ')
                    : '';

                return (
                  <div
                    key={blk.id}
                    className={`border rounded-xl p-3 space-y-2.5 transition-colors ${
                      blk.type === 'footnote'
                        ? 'border-slate-200 bg-[#F5F7F9]'
                        : blk.type === 'hasiye'
                          ? 'border-amber-200/80 bg-amber-50/30'
                          : blk.type === 'interlinear'
                            ? 'border-teal-200/80 bg-teal-50/25'
                            : 'border-slate-200 bg-white'
                    }`}
                  >
                    {/* Block Metadata Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <select
                          value={blk.type}
                          onChange={(e) => {
                            const nextType = e.target.value as BlockType;
                            updateSingleBlock(blk.id, {
                              type: nextType,
                              location:
                                nextType === 'interlinear'
                                  ? 'interlinear'
                                  : blk.location,
                            });
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800"
                          aria-label="Blok türü"
                        >
                          {(Object.keys(BLOCK_TYPE_LABELS) as BlockType[]).map((t) => (
                            <option key={t} value={t}>
                              {BLOCK_TYPE_LABELS[t]}
                            </option>
                          ))}
                        </select>

                        <select
                          value={blk.location ?? 'main'}
                          onChange={(e) =>
                            updateSingleBlock(blk.id, {
                              location: e.target.value as BlockLocation,
                            })
                          }
                          className="min-h-[34px] px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700"
                          aria-label="Konum"
                        >
                          {(Object.keys(LOCATION_LABELS) as BlockLocation[]).map(
                            (loc) => (
                              <option key={loc} value={loc}>
                                {LOCATION_LABELS[loc]}
                              </option>
                            ),
                          )}
                        </select>

                        <button
                          type="button"
                          onClick={() =>
                            updateSingleBlock(blk.id, {
                              dir: (blk.dir === 'rtl' ? 'ltr' : 'rtl') as TextDirection,
                            })
                          }
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-tabular font-medium text-slate-700"
                          title="Yazı yönünü değiştir"
                        >
                          {blk.dir === 'rtl' ? 'RTL' : 'LTR'}
                        </button>

                        {(blk.type === 'footnote' || blk.type === 'hasiye') && (
                          <input
                            type="text"
                            value={blk.footnoteMarker ?? ''}
                            onChange={(e) =>
                              updateSingleBlock(blk.id, {
                                footnoteMarker: e.target.value,
                              })
                            }
                            placeholder="No"
                            className="w-12 min-h-[34px] px-2 rounded-lg border border-slate-200 bg-white text-xs text-center font-tabular"
                            aria-label="Not işareti"
                          />
                        )}
                      </div>

                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(blk.text, blk.id, 'Blok metni kopyalandı.')
                          }
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:text-[#087F73] hover:bg-teal-50"
                          title="Bloğu kopyala"
                          aria-label="Bloğu kopyala"
                        >
                          {copiedKey === blk.id ? (
                            <Check className="w-3.5 h-3.5 text-[#087F73]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveBlock(idx, -1)}
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                          aria-label="Yukarı taşı"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === page.blocks.length - 1}
                          onClick={() => moveBlock(idx, 1)}
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                          aria-label="Aşağı taşı"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteBlock(blk.id)}
                          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                          aria-label="Bloğu sil"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Original Verbatim OCR Textarea */}
                    {showOriginal && (
                      <div>
                        {(showTranslation || blockReport.hasUserEdit) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                            <div className="text-[11px] font-medium text-slate-500">
                              {showTranslation
                                ? 'Asıl Metin'
                                : 'Kullanıcı düzeltmesi (ham OCR korundu)'}
                            </div>
                            {blockReport.hasUserEdit &&
                              blk.originalOcrText !== undefined && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSingleBlock(blk.id, {
                                      text: blk.originalOcrText,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#087F73] hover:text-[#06655B] transition-colors"
                                  title="Ham OCR çıktısına geri dön"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Orijinal OCR&apos;a Dön</span>
                                </button>
                              )}
                          </div>
                        )}
                        {(blockReport.suspects.length > 0 ||
                          blockReport.mixedScriptLineCount > 0) && (
                          <div className="mb-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px]">
                            {blockReport.suspects.length > 0 && (
                              <span className="inline-flex items-center gap-1 text-amber-800">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>
                                  {blockReport.suspects.length} şüpheli ({suspectSummary}
                                  {blockReport.suspects.length > 3 ? '…' : ''})
                                </span>
                              </span>
                            )}
                            {blockReport.mixedScriptLineCount > 0 && (
                              <span className="text-slate-500">
                                {blockReport.mixedScriptLineCount} karma AR/Latin satır
                              </span>
                            )}
                          </div>
                        )}
                        <textarea
                          dir={blk.dir}
                          rows={Math.max(2, Math.min(10, Math.ceil(blk.text.length / 55)))}
                          value={blk.text}
                          onChange={(e) =>
                            updateSingleBlock(blk.id, { text: e.target.value })
                          }
                          className={`w-full rounded-xl border border-slate-200 px-3 py-2.5 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-[#087F73] resize-y [unicode-bidi:plaintext] ${
                            blk.dir === 'rtl'
                              ? 'font-arabic text-right text-lg leading-loose'
                              : blk.type === 'heading'
                                ? 'font-book-serif text-lg font-bold'
                                : blk.type === 'subheading'
                                  ? 'font-book-serif text-base font-semibold'
                                  : blk.type === 'footnote' ||
                                      blk.type === 'hasiye' ||
                                      blk.type === 'interlinear'
                                    ? 'font-book-serif text-xs leading-relaxed'
                                    : 'font-book-serif text-[15px] leading-relaxed'
                          }`}
                        />
                      </div>
                    )}

                    {/* Separate Turkish Translation Textarea */}
                    {showTranslation && (
                      <div>
                        <div className="text-[11px] font-medium text-teal-800 mb-1">
                          Türkçe Çeviri
                        </div>
                        <textarea
                          dir="ltr"
                          rows={Math.max(
                            2,
                            Math.min(
                              10,
                              Math.ceil((blk.translation?.length ?? 40) / 55),
                            ),
                          )}
                          value={blk.translation ?? ''}
                          placeholder="Türkçe çeviri ekleyin veya 'Türkçeye Çevir' düğmesini kullanın..."
                          onChange={(e) =>
                            updateSingleBlock(blk.id, {
                              translation: e.target.value,
                            })
                          }
                          className="w-full rounded-xl border border-teal-200 bg-teal-50/30 px-3 py-2.5 text-sm text-slate-800 font-book-serif leading-relaxed focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-[#087F73] resize-y"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {page.blocks.length > 0 && (
              <button
                type="button"
                onClick={addBlock}
                className="w-full min-h-[44px] rounded-xl border border-dashed border-slate-300 hover:border-slate-400 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Yeni Metin Bloğu Ekle</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Inline Dewarp Modal */}
      {dewarpOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#10243D]/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setDewarpOpen(false)}
        >
          <div
            className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 shrink-0">
              <h3 className="text-sm font-semibold text-[#10243D]">
                Dewarp (Şerit Kavis Düzeltme)
              </h3>
              <button
                type="button"
                onClick={() => setDewarpOpen(false)}
                aria-label="Kapat"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto">
              <DewarpPanel
                pages={pages}
                initialPageId={page.id}
                onApplyToPage={async (pid, res) => {
                  await onApplyDewarpToPage?.(pid, res);
                  setDewarpOpen(false);
                }}
                onNotify={onNotify}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
