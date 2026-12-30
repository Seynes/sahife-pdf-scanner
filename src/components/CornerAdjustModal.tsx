import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Maximize2, RotateCcw, Sparkles, Waves, X } from 'lucide-react';
import { dewarpHorizontalBands } from '../lib/dewarpStrip';
import {
  blobToCanvas,
  clamp01,
  detectDocumentOnSmallCanvas,
  getDefaultInsetQuad,
  loadOpenCv,
  warpAndEnhanceFullRes,
} from '../lib/documentScanner';
import type { Point2D, QuadPoints } from '../types';

interface CornerAdjustModalProps {
  isOpen: boolean;
  rawBlob: Blob | null;
  initialCorners: QuadPoints | null;
  initialFilterEnabled?: boolean;
  onCancel: () => void;
  onConfirm: (result: {
    imageBlob: Blob;
    ocrImageBlob: Blob;
    thumbnailBlob: Blob;
    width: number;
    height: number;
    rawImageBlob: Blob;
    corners: QuadPoints | undefined;
    filterApplied: boolean;
  }) => Promise<void> | void;
}

export function CornerAdjustModal({
  isOpen,
  rawBlob,
  initialCorners,
  initialFilterEnabled = false,
  onCancel,
  onConfirm,
}: CornerAdjustModalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [imageUrl, setImageUrl] = useState<string>('');
  const [corners, setCorners] = useState<QuadPoints>(
    initialCorners ?? getDefaultInsetQuad(),
  );
  const [enhanceText, setEnhanceText] = useState(initialFilterEnabled);
  const [curvePx, setCurvePx] = useState(0);
  const [skipCrop, setSkipCrop] = useState(false);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const [isReDetecting, setIsReDetecting] = useState(false);
  const [imgBox, setImgBox] = useState<{ left: number; top: number; width: number; height: number }>({
    left: 0,
    top: 0,
    width: 1,
    height: 1,
  });

  useEffect(() => {
    if (!isOpen || !rawBlob) {
      setImageUrl('');
      return;
    }
    const url = URL.createObjectURL(rawBlob);
    setImageUrl(url);
    setCorners(initialCorners ?? getDefaultInsetQuad());
    setEnhanceText(initialFilterEnabled);
    setCurvePx(0);
    setSkipCrop(false);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [isOpen, rawBlob, initialCorners, initialFilterEnabled]);

  const measureImageBox = () => {
    const container = containerRef.current;
    const img = imgRef.current;
    if (!container || !img || !img.naturalWidth || !img.naturalHeight) return;

    const cw = container.clientWidth;
    const ch = container.clientHeight;
    const natRatio = img.naturalWidth / img.naturalHeight;
    const boxRatio = cw / ch;

    let width = cw;
    let height = ch;
    let left = 0;
    let top = 0;

    if (natRatio > boxRatio) {
      width = cw;
      height = cw / natRatio;
      top = (ch - height) / 2;
    } else {
      height = ch;
      width = ch * natRatio;
      left = (cw - width) / 2;
    }

    setImgBox({ left, top, width, height });
  };

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener('resize', measureImageBox);
    return () => window.removeEventListener('resize', measureImageBox);
  }, [isOpen]);

  const updateLoupe = (normPt: Point2D) => {
    const loupe = loupeCanvasRef.current;
    const img = imgRef.current;
    if (!loupe || !img || !img.naturalWidth) return;
    const ctx = loupe.getContext('2d');
    if (!ctx) return;

    const size = loupe.width;
    const srcX = normPt.x * img.naturalWidth;
    const srcY = normPt.y * img.naturalHeight;
    const sampleRadius = Math.min(img.naturalWidth, img.naturalHeight) * 0.08;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(
      img,
      srcX - sampleRadius,
      srcY - sampleRadius,
      sampleRadius * 2,
      sampleRadius * 2,
      0,
      0,
      size,
      size,
    );

    // Crosshair
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(size / 2 - 12, size / 2);
    ctx.lineTo(size / 2 + 12, size / 2);
    ctx.moveTo(size / 2, size / 2 - 12);
    ctx.lineTo(size / 2, size / 2 + 12);
    ctx.stroke();
  };

  const clientToNormalized = (clientX: number, clientY: number): Point2D => {
    const container = containerRef.current;
    if (!container) return { x: 0.5, y: 0.5 };
    const rect = container.getBoundingClientRect();
    const relX = clientX - rect.left - imgBox.left;
    const relY = clientY - rect.top - imgBox.top;
    return {
      x: clamp01(relX / Math.max(1, imgBox.width)),
      y: clamp01(relY / Math.max(1, imgBox.height)),
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingIdx === null) return;
    e.preventDefault();
    const norm = clientToNormalized(e.clientX, e.clientY);
    setSkipCrop(false);
    setCorners((prev) => {
      const next = [...prev] as QuadPoints;
      next[draggingIdx] = norm;
      return next;
    });
    updateLoupe(norm);
  };

  const handleAutoDetect = async () => {
    if (!rawBlob || isReDetecting) return;
    setIsReDetecting(true);
    try {
      const canvas = await blobToCanvas(rawBlob);
      const scale = Math.min(1, 360 / Math.max(canvas.width, canvas.height));
      const small = document.createElement('canvas');
      small.width = Math.max(32, Math.round(canvas.width * scale));
      small.height = Math.max(32, Math.round(canvas.height * scale));
      const ctx = small.getContext('2d');
      if (ctx) ctx.drawImage(canvas, 0, 0, small.width, small.height);

      const cv = await loadOpenCv();
      const detected = detectDocumentOnSmallCanvas(cv, small);
      setSkipCrop(false);
      setCorners(detected.corners ?? getDefaultInsetQuad());
    } finally {
      setIsReDetecting(false);
    }
  };

  const handleFullFrameToggle = () => {
    setSkipCrop((prev) => {
      const next = !prev;
      if (next) {
        setCorners([
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
          { x: 0, y: 1 },
        ]);
      } else {
        setCorners(initialCorners ?? getDefaultInsetQuad());
      }
      return next;
    });
  };

  const handleConfirm = async () => {
    if (!rawBlob || isApplying) return;
    setIsApplying(true);
    try {
      const rawCanvas = await blobToCanvas(rawBlob);
      const activeCorners = skipCrop ? null : corners;
      const warped = await warpAndEnhanceFullRes(rawCanvas, activeCorners, {
        enhanceText,
      });

      if (curvePx !== 0) {
        const baseCanvas = await blobToCanvas(warped.imageBlob);
        const bctx = baseCanvas.getContext('2d');
        if (bctx) {
          const dewarpedCanvas = dewarpHorizontalBands(
            bctx,
            baseCanvas.width,
            baseCanvas.height,
            curvePx,
            24,
          );
          const dewarpedBlob = await new Promise<Blob>((resolve, reject) => {
            dewarpedCanvas.toBlob(
              (b) => (b ? resolve(b) : reject(new Error('Kavis düzeltme başarısız oldu.'))),
              'image/jpeg',
              0.92,
            );
          });
          await onConfirm({
            ...warped,
            imageBlob: dewarpedBlob,
            width: dewarpedCanvas.width,
            height: dewarpedCanvas.height,
            rawImageBlob: rawBlob,
            corners: activeCorners ?? undefined,
          });
          return;
        }
      }

      await onConfirm({
        ...warped,
        rawImageBlob: rawBlob,
        corners: activeCorners ?? undefined,
      });
    } finally {
      setIsApplying(false);
    }
  };

  if (!isOpen || !rawBlob) return null;

  const polygonPoints = corners
    .map(
      (p) =>
        `${imgBox.left + p.x * imgBox.width},${imgBox.top + p.y * imgBox.height}`,
    )
    .join(' ');

  const activePoint = draggingIdx !== null ? corners[draggingIdx] : null;
  const loupeOnRight = activePoint ? activePoint.x < 0.5 : true;

  return (
    <div className="fixed inset-0 z-[60] bg-slate-950 text-white flex flex-col select-none">
      {/* Header */}
      <div className="pt-safe h-14 px-4 flex items-center justify-between border-b border-white/10 bg-slate-950 shrink-0">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] px-2 flex items-center gap-1.5 text-sm font-medium text-slate-300 hover:text-white"
        >
          <X className="w-5 h-5" />
          <span>İptal</span>
        </button>

        <div className="text-sm font-semibold text-white">Köşeleri Ayarla</div>

        <button
          type="button"
          disabled={isReDetecting}
          onClick={() => void handleAutoDetect()}
          className="min-h-[44px] px-3 flex items-center gap-1.5 text-xs font-semibold text-blue-400 hover:text-blue-300 disabled:opacity-50"
        >
          {isReDetecting ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <RotateCcw className="w-4 h-4" />
          )}
          <span>Otomatik Bul</span>
        </button>
      </div>

      {/* Interactive Image + Draggable SVG Quad Area */}
      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onPointerUp={() => setDraggingIdx(null)}
        onPointerCancel={() => setDraggingIdx(null)}
        className="relative flex-1 bg-black overflow-hidden touch-none flex items-center justify-center"
      >
        {imageUrl && (
          <img
            ref={imgRef}
            src={imageUrl}
            alt="Köşe düzeltme önizlemesi"
            onLoad={measureImageBox}
            draggable={false}
            className="w-full h-full object-contain pointer-events-none"
          />
        )}

        {/* SVG Mask + Edges */}
        <svg className="absolute inset-0 w-full h-full pointer-events-none">
          <defs>
            <mask id="sahife-crop-mask">
              <rect x="0" y="0" width="100%" height="100%" fill="white" />
              <polygon points={polygonPoints} fill="black" />
            </mask>
          </defs>
          <rect
            x="0"
            y="0"
            width="100%"
            height="100%"
            fill="rgba(2, 6, 23, 0.55)"
            mask="url(#sahife-crop-mask)"
          />
          <polygon
            points={polygonPoints}
            fill="none"
            stroke="#3B82F6"
            strokeWidth="2.5"
            strokeLinejoin="round"
          />
        </svg>

        {/* 4 Draggable Touch Handles */}
        {corners.map((p, idx) => {
          const leftPx = imgBox.left + p.x * imgBox.width;
          const topPx = imgBox.top + p.y * imgBox.height;
          const isDragging = draggingIdx === idx;
          return (
            <button
              key={idx}
              type="button"
              aria-label={`Köşe ${idx + 1}`}
              onPointerDown={(e) => {
                e.preventDefault();
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setDraggingIdx(idx);
                updateLoupe(p);
              }}
              style={{
                left: `${leftPx}px`,
                top: `${topPx}px`,
                transform: 'translate(-50%, -50%)',
              }}
              className="absolute w-12 h-12 flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
            >
              <span
                className={`w-6 h-6 rounded-full border-2 border-white shadow-md transition-transform ${
                  isDragging ? 'scale-125 bg-blue-500' : 'bg-blue-600/90'
                }`}
              />
            </button>
          );
        })}

        {/* Magnifier Loupe while dragging */}
        {draggingIdx !== null && (
          <div
            className={`absolute top-4 ${
              loupeOnRight ? 'right-4' : 'left-4'
            } w-28 h-28 rounded-full overflow-hidden border-2 border-white shadow-2xl pointer-events-none bg-slate-900`}
          >
            <canvas
              ref={loupeCanvasRef}
              width={112}
              height={112}
              className="w-full h-full"
            />
          </div>
        )}
      </div>

      {/* Bottom Adjustment Controls */}
      <div className="pb-safe bg-[#0F2540] border-t border-white/10 px-4 py-3.5 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleFullFrameToggle}
            className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors ${
              skipCrop
                ? 'border-teal-400 bg-teal-500/20 text-teal-100'
                : 'border-white/15 bg-white/5 text-slate-200'
            }`}
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>{skipCrop ? 'Tam Kare Seçili' : 'Kırpmasız (Tam Kare)'}</span>
          </button>

          <button
            type="button"
            onClick={() => setEnhanceText((v) => !v)}
            className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors ${
              enhanceText
                ? 'border-teal-400 bg-teal-500/20 text-teal-100'
                : 'border-white/15 bg-white/5 text-slate-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Görünüm Filtresi: {enhanceText ? 'Açık' : 'Kapalı'}</span>
          </button>
        </div>

        <label className="block space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-200">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Waves className="w-3.5 h-3.5 text-teal-300" />
              Kitap Kavisi (Dewarp)
            </span>
            <span className="font-tabular text-teal-200">
              {curvePx === 0 ? 'Kapalı (0 px)' : `${curvePx > 0 ? '+' : ''}${curvePx} px`}
            </span>
          </div>
          <input
            type="range"
            min={-40}
            max={40}
            step={2}
            value={curvePx}
            onChange={(e) => setCurvePx(Number(e.target.value))}
            className="w-full accent-teal-400"
          />
        </label>

        <button
          type="button"
          disabled={isApplying}
          onClick={() => void handleConfirm()}
          className="w-full min-h-[48px] rounded-xl bg-teal-600 hover:bg-teal-500 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
        >
          {isApplying ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Perspektif Düzeltiliyor...</span>
            </>
          ) : (
            <>
              <Check className="w-4 h-4" />
              <span>Onayla ve Sayfayı Kaydet</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
