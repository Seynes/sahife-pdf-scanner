import { useEffect, useRef, useState } from 'react';
import { Check, Download, Loader2, RotateCcw, Waves } from 'lucide-react';
import { dewarpBlobHorizontalBands, dewarpHorizontalBands } from '../lib/dewarpStrip';
import { blobToCanvas } from '../lib/documentScanner';
import type { BookPage } from '../types';

interface DewarpPanelProps {
  pages: BookPage[];
  initialPageId?: string | null;
  onApplyToPage?: (
    pageId: string,
    result: { blob: Blob; width: number; height: number; applyToOcr: boolean },
  ) => Promise<void> | void;
  onNotify?: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function DewarpPanel({
  pages,
  initialPageId,
  onApplyToPage,
  onNotify,
}: DewarpPanelProps) {
  const [selectedPageId, setSelectedPageId] = useState<string>(
    initialPageId && pages.some((p) => p.id === initialPageId)
      ? initialPageId
      : (pages[0]?.id ?? ''),
  );
  const [maxCurvePx, setMaxCurvePx] = useState<number>(18);
  const [bands, setBands] = useState<number>(24);
  const [applyToOcr, setApplyToOcr] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewInfo, setPreviewInfo] = useState<{ w: number; h: number } | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceSmallRef = useRef<HTMLCanvasElement | null>(null);

  const selectedPage =
    pages.find((p) => p.id === selectedPageId) ?? pages[0] ?? null;

  // Keep selected page valid if list changes
  useEffect(() => {
    if (pages.length > 0 && !pages.some((p) => p.id === selectedPageId)) {
      setSelectedPageId(pages[0].id);
    }
  }, [pages, selectedPageId]);

  // Decode a lightweight preview copy once per page change
  useEffect(() => {
    let cancelled = false;
    if (!selectedPage) {
      sourceSmallRef.current = null;
      setPreviewInfo(null);
      return;
    }

    async function loadSmall() {
      setIsPreviewLoading(true);
      try {
        const srcBlob =
          selectedPage!.ocrImageBlob ??
          selectedPage!.rawImageBlob ??
          selectedPage!.imageBlob;
        const full = await blobToCanvas(srcBlob);
        if (cancelled) return;
        const maxSide = 720;
        const scale = Math.min(1, maxSide / Math.max(full.width, full.height));
        const small = document.createElement('canvas');
        small.width = Math.max(32, Math.round(full.width * scale));
        small.height = Math.max(32, Math.round(full.height * scale));
        const sctx = small.getContext('2d');
        if (sctx) sctx.drawImage(full, 0, 0, small.width, small.height);
        sourceSmallRef.current = small;
        setPreviewInfo({ w: full.width, h: full.height });
      } catch {
        if (!cancelled) sourceSmallRef.current = null;
      } finally {
        if (!cancelled) setIsPreviewLoading(false);
      }
    }

    void loadSmall();
    return () => {
      cancelled = true;
    };
  }, [selectedPage]);

  // Live strip-dewarp preview rendering
  useEffect(() => {
    const srcSmall = sourceSmallRef.current;
    const dst = previewCanvasRef.current;
    if (!srcSmall || !dst || !previewInfo) return;
    const sctx = srcSmall.getContext('2d');
    if (!sctx) return;

    const scale = srcSmall.width / Math.max(1, previewInfo.w);
    const scaledCurve = Math.round(maxCurvePx * scale);
    const dewarped = dewarpHorizontalBands(
      sctx,
      srcSmall.width,
      srcSmall.height,
      scaledCurve,
      bands,
    );

    dst.width = dewarped.width;
    dst.height = dewarped.height;
    const dctx = dst.getContext('2d');
    if (dctx) {
      dctx.clearRect(0, 0, dst.width, dst.height);
      dctx.drawImage(dewarped, 0, 0);
    }
  }, [bands, maxCurvePx, previewInfo, isPreviewLoading]);

  if (!selectedPage) {
    return (
      <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 text-sm text-slate-600">
        Kavis düzeltmek için önce en az bir sayfa tarayın veya yükleyin.
      </div>
    );
  }

  const handleDownload = async () => {
    setIsProcessing(true);
    try {
      const srcBlob =
        selectedPage.ocrImageBlob ??
        selectedPage.rawImageBlob ??
        selectedPage.imageBlob;
      const result = await dewarpBlobHorizontalBands(srcBlob, maxCurvePx, bands);
      const pageIdx = pages.findIndex((p) => p.id === selectedPage.id) + 1;
      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sayfa_${String(pageIdx).padStart(3, '0')}_dewarp.jpg`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      onNotify?.('success', `Sayfa ${pageIdx} dewarp görseli indirildi.`);
    } catch (err) {
      onNotify?.(
        'error',
        err instanceof Error ? err.message : 'Dewarp işlemi başarısız oldu.',
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const handleApply = async () => {
    if (!onApplyToPage) return;
    setIsProcessing(true);
    try {
      const srcBlob =
        selectedPage.ocrImageBlob ??
        selectedPage.rawImageBlob ??
        selectedPage.imageBlob;
      const result = await dewarpBlobHorizontalBands(srcBlob, maxCurvePx, bands);
      await onApplyToPage(selectedPage.id, {
        ...result,
        applyToOcr,
      });
      onNotify?.(
        'success',
        'Kavis düzeltmesi sayfaya uygulandı.',
      );
    } catch (err) {
      onNotify?.(
        'error',
        err instanceof Error ? err.message : 'Sayfaya uygulanamadı.',
      );
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <label
            htmlFor="dewarp-page-select"
            className="block text-xs font-semibold text-slate-700 mb-1"
          >
            Hedef Sayfa
          </label>
          <select
            id="dewarp-page-select"
            value={selectedPage.id}
            onChange={(e) => setSelectedPageId(e.target.value)}
            className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-900"
          >
            {pages.map((p, idx) => (
              <option key={p.id} value={p.id}>
                Sayfa {idx + 1} ({p.width}×{p.height})
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => {
            setMaxCurvePx(0);
            setBands(24);
          }}
          className="min-h-[40px] px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 transition-colors self-end"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Sıfırla</span>
        </button>
      </div>

      {/* Live Preview Canvas */}
      <div className="rounded-xl border border-slate-200 bg-[#F5F7F9] p-3 flex items-center justify-center min-h-[220px] max-h-[340px] overflow-auto">
        {isPreviewLoading ? (
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
            <span>Önizleme hazırlanıyor...</span>
          </div>
        ) : (
          <canvas
            ref={previewCanvasRef}
            className="max-w-full max-h-[300px] h-auto rounded-lg shadow-xs bg-white border border-slate-200"
          />
        )}
      </div>

      {/* Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              <Waves className="w-3.5 h-3.5 text-teal-700" />
              Kavis Kaydırma (px)
            </span>
            <span className="font-tabular text-slate-900 font-semibold">
              {maxCurvePx > 0 ? `+${maxCurvePx}` : maxCurvePx} px
            </span>
          </div>
          <input
            type="range"
            min={-40}
            max={40}
            step={1}
            value={maxCurvePx}
            onChange={(e) => setMaxCurvePx(Number(e.target.value))}
            className="w-full accent-teal-700"
          />
          <div className="flex justify-between text-[11px] text-slate-500">
            <span>Sol sayfa (-40)</span>
            <span>Düz (0)</span>
            <span>Sağ sayfa (+40)</span>
          </div>
        </label>

        <label className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-700">
            <span>Yatay Şerit Sayısı</span>
            <span className="font-tabular text-slate-900 font-semibold">
              {bands} şerit
            </span>
          </div>
          <input
            type="range"
            min={8}
            max={48}
            step={2}
            value={bands}
            onChange={(e) => setBands(Number(e.target.value))}
            className="w-full accent-teal-700"
          />
          <div className="flex justify-between text-[11px] text-slate-500">
            <span>Daha sert (8)</span>
            <span>Daha yumuşak (48)</span>
          </div>
        </label>
      </div>

      {onApplyToPage && (
        <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50/70 cursor-pointer">
          <input
            type="checkbox"
            checked={applyToOcr}
            onChange={(e) => setApplyToOcr(e.target.checked)}
            className="mt-0.5 w-4 h-4 accent-teal-700 rounded"
          />
          <div className="text-xs text-slate-700 leading-relaxed">
            <span className="font-semibold text-slate-900">
              OCR kopyasına da uygula
            </span>{' '}
            (Kapalıysa orijinal filtresiz OCR görüntüsü korunur; yalnızca önizleme güncellenir.)
          </div>
        </label>
      )}

      {/* Real Actions */}
      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
        <button
          type="button"
          disabled={isProcessing || maxCurvePx === 0}
          onClick={() => void handleDownload()}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-45 text-xs font-semibold text-slate-800 flex items-center gap-1.5 transition-colors whitespace-nowrap"
        >
          {isProcessing ? (
            <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
          ) : (
            <Download className="w-4 h-4 text-slate-600" />
          )}
          <span>Düzeltilmiş Görseli İndir</span>
        </button>

        {onApplyToPage && (
          <button
            type="button"
            disabled={isProcessing || maxCurvePx === 0}
            onClick={() => void handleApply()}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            {isProcessing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>Sayfaya Uygula</span>
          </button>
        )}
      </div>
    </div>
  );
}
