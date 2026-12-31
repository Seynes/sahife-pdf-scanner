import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Crop,
  FileText,
  Flashlight,
  Grid3X3,
  ImagePlus,
  Loader2,
  RefreshCw,
  ScanLine,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import {
  averageQuadDelta,
  blobToCanvas,
  detectDocumentOnSmallCanvas,
  fingerprintDifference,
  loadOpenCv,
  warpAndEnhanceFullRes,
} from '../lib/documentScanner';
import { processImageBlob } from '../lib/imageUtils';
import {
  applyVisualPresetToBlob,
  VISUAL_FILTER_LABELS,
  type VisualFilterPreset,
} from '../lib/visualFilters';
import type { QuadPoints } from '../types';
import { BlobImage } from './BlobImage';
import { CornerAdjustModal } from './CornerAdjustModal';

export interface CameraCapturePayload {
  imageBlob: Blob;
  ocrImageBlob?: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
  rawImageBlob?: Blob;
  corners?: QuadPoints;
  filterApplied?: boolean;
  replacePageId?: string;
}

interface CameraModalProps {
  isOpen: boolean;
  mode: 'continuous' | 'retake';
  retakePageNumber?: number;
  onClose: () => void;
  onCapture: (data: CameraCapturePayload) => Promise<string | void> | string | void;
  onImportPdf?: () => void;
}

function lerpQuad(prev: QuadPoints, next: QuadPoints, t: number): QuadPoints {
  return [
    { x: prev[0].x + (next[0].x - prev[0].x) * t, y: prev[0].y + (next[0].y - prev[0].y) * t },
    { x: prev[1].x + (next[1].x - prev[1].x) * t, y: prev[1].y + (next[1].y - prev[1].y) * t },
    { x: prev[2].x + (next[2].x - prev[2].x) * t, y: prev[2].y + (next[2].y - prev[2].y) * t },
    { x: prev[3].x + (next[3].x - prev[3].x) * t, y: prev[3].y + (next[3].y - prev[3].y) * t },
  ];
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Kare dışa aktarılamadı.'))),
      'image/jpeg',
      quality,
    );
  });
}

export function CameraModal({
  isOpen,
  mode,
  retakePageNumber,
  onClose,
  onCapture,
  onImportPdf,
}: CameraModalProps) {
  const viewfinderRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const smallCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(true);
  const [cvReady, setCvReady] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [autoCapture, setAutoCapture] = useState(true);
  const [askCornersAfterSnap, setAskCornersAfterSnap] = useState(false);
  const [filterPreset, setFilterPreset] = useState<VisualFilterPreset>('color');
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(0);
  const [showToneControls, setShowToneControls] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [flashActive, setFlashActive] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [sessionCount, setSessionCount] = useState(0);
  const [lastThumb, setLastThumb] = useState<Blob | null>(null);
  const [sessionThumbs, setSessionThumbs] = useState<Blob[]>([]);

  const [lockProgress, setLockProgress] = useState(0);
  const [statusHint, setStatusHint] = useState<string>('Belge kenarları aranıyor...');
  const [samePageLocked, setSamePageLocked] = useState(false);

  // Corner Adjustment Modal state (after snap or when tapping last shot)
  const [adjustState, setAdjustState] = useState<{
    open: boolean;
    rawBlob: Blob | null;
    corners: QuadPoints | null;
    replacePageId?: string;
  }>({ open: false, rawBlob: null, corners: null });

  const lastShotRef = useRef<{
    pageId?: string;
    rawBlob: Blob;
    corners: QuadPoints | null;
  } | null>(null);

  // Live detection refs
  const latestCornersRef = useRef<QuadPoints | null>(null);
  const smoothedCornersRef = useRef<QuadPoints | null>(null);
  const prevStableCornersRef = useRef<QuadPoints | null>(null);
  const stableSinceRef = useRef<number | null>(null);
  const samePageLockRef = useRef<{
    locked: boolean;
    fingerprint: Uint8Array | null;
    changedFrames: number;
    noQuadFrames: number;
  }>({
    locked: false,
    fingerprint: null,
    changedFrames: 0,
    noQuadFrames: 0,
  });

  const autoCaptureRef = useRef(autoCapture);
  autoCaptureRef.current = autoCapture;
  const filterPresetRef = useRef(filterPreset);
  filterPresetRef.current = filterPreset;
  const brightnessRef = useRef(brightness);
  brightnessRef.current = brightness;
  const contrastRef = useRef(contrast);
  contrastRef.current = contrast;
  const isCapturingRef = useRef(isCapturing);
  isCapturingRef.current = isCapturing;
  const adjustOpenRef = useRef(adjustState.open);
  adjustOpenRef.current = adjustState.open;

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(async () => {
    setIsStarting(true);
    setCameraError(null);
    stopStream();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        'Bu tarayıcı canlı kamera akışını desteklemiyor. Aşağıdan fotoğraf çekebilir veya seçebilirsiniz.',
      );
      setIsStarting(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 2160 },
          height: { ideal: 2880 },
        },
        audio: false,
      });

      streamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
        const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
        setTorchSupported(Boolean(caps.torch));
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setIsStarting(false);
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Kamera izni reddedildi. Tarayıcı ayarlarından izin verin veya sistem kamerasını kullanın.'
          : 'Arka kamera başlatılamadı. Sistem kamerası veya dosya seçici ile devam edebilirsiniz.';
      setCameraError(msg);
      setIsStarting(false);
    }
  }, [stopStream]);

  // Load OpenCV lazily when camera opens
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    loadOpenCv()
      .then(() => {
        if (!cancelled) setCvReady(true);
      })
      .catch(() => {
        // Fallback: manual capture still works even if OpenCV fails
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      setSessionCount(0);
      setLastThumb(null);
      setSessionThumbs([]);
      setShowToneControls(false);
      setLockProgress(0);
      setSamePageLocked(false);
      lastShotRef.current = null;
      samePageLockRef.current = {
        locked: false,
        fingerprint: null,
        changedFrames: 0,
        noQuadFrames: 0,
      };
      setAdjustState({ open: false, rawBlob: null, corners: null });
      return;
    }
    void startCamera();
    return () => {
      stopStream();
    };
  }, [isOpen, startCamera, stopStream]);

  const performFullResCapture = useCallback(
    async (detectedCorners: QuadPoints | null, currentFingerprint: Uint8Array | null) => {
      const video = videoRef.current;
      if (!video || isCapturingRef.current || video.videoWidth === 0 || video.videoHeight === 0) {
        return;
      }

      isCapturingRef.current = true;
      setIsCapturing(true);
      setFlashActive(true);
      setTimeout(() => setFlashActive(false), 160);

      // Engage same-page lock immediately so auto-capture won't fire again on the same page
      if (currentFingerprint) {
        samePageLockRef.current = {
          locked: true,
          fingerprint: new Uint8Array(currentFingerprint),
          changedFrames: 0,
          noQuadFrames: 0,
        };
        setSamePageLocked(true);
      }
      stableSinceRef.current = null;
      setLockProgress(0);

      try {
        // Full-resolution capture from live video frame
        const rawCanvas = document.createElement('canvas');
        rawCanvas.width = video.videoWidth;
        rawCanvas.height = video.videoHeight;
        const ctx = rawCanvas.getContext('2d');
        if (!ctx) throw new Error('Kare yakalanamadı.');
        ctx.drawImage(video, 0, 0, rawCanvas.width, rawCanvas.height);

        const rawBlob = await canvasToJpegBlob(rawCanvas, 0.92);

        if (askCornersAfterSnap) {
          setAdjustState({
            open: true,
            rawBlob,
            corners: detectedCorners,
          });
          return;
        }

        // Always preserves unfiltered full-res color ocrImageBlob; visual filter & tone are display-only
        const processed = await warpAndEnhanceFullRes(rawCanvas, detectedCorners, {
          enhanceText: false,
        });

        const activePreset = filterPresetRef.current;
        const activeBrightness = brightnessRef.current;
        const activeContrast = contrastRef.current;
        const hasDisplayFilter =
          activePreset !== 'color' || activeBrightness !== 0 || activeContrast !== 0;

        const displayResult = hasDisplayFilter
          ? await applyVisualPresetToBlob(processed.ocrImageBlob, {
              preset: activePreset,
              brightness: activeBrightness,
              contrast: activeContrast,
            })
          : {
              imageBlob: processed.imageBlob,
              thumbnailBlob: processed.thumbnailBlob,
              width: processed.width,
              height: processed.height,
              filterApplied: false,
            };

        setLastThumb(displayResult.thumbnailBlob);
        setSessionThumbs((prev) => [...prev.slice(-5), displayResult.thumbnailBlob]);
        setSessionCount((c) => c + 1);

        const savedId = await onCapture({
          imageBlob: displayResult.imageBlob,
          ocrImageBlob: processed.ocrImageBlob,
          thumbnailBlob: displayResult.thumbnailBlob,
          width: displayResult.width,
          height: displayResult.height,
          filterApplied: displayResult.filterApplied,
          rawImageBlob: rawBlob,
          corners: detectedCorners ?? undefined,
        });

        lastShotRef.current = {
          pageId: typeof savedId === 'string' ? savedId : undefined,
          rawBlob,
          corners: detectedCorners,
        };

        if (mode === 'retake') {
          onClose();
        }
      } finally {
        isCapturingRef.current = false;
        setIsCapturing(false);
      }
    },
    [askCornersAfterSnap, mode, onCapture, onClose],
  );

  // Live OpenCV downscaled edge detection loop
  useEffect(() => {
    if (!isOpen || isStarting || cameraError || !cvReady) return;

    let rafId = 0;
    let lastTick = 0;
    let cancelled = false;
    let latestFingerprint: Uint8Array | null = null;

    if (!smallCanvasRef.current) {
      smallCanvasRef.current = document.createElement('canvas');
    }

    const drawOverlay = (
      corners: QuadPoints | null,
      isSteady: boolean,
      progress: number,
      lockedSamePage: boolean,
    ) => {
      const overlay = overlayCanvasRef.current;
      const box = viewfinderRef.current;
      const video = videoRef.current;
      if (!overlay || !box || !video || !video.videoWidth || !video.videoHeight) return;

      const bw = box.clientWidth;
      const bh = box.clientHeight;
      if (overlay.width !== bw || overlay.height !== bh) {
        overlay.width = bw;
        overlay.height = bh;
      }

      const ctx = overlay.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, bw, bh);

      if (!corners) return;

      // Exact displayed video rectangle (matches object-contain)
      const vidRatio = video.videoWidth / video.videoHeight;
      const boxRatio = bw / bh;
      let drawW = bw;
      let drawH = bh;
      let offX = 0;
      let offY = 0;

      if (vidRatio > boxRatio) {
        drawW = bw;
        drawH = bw / vidRatio;
        offY = (bh - drawH) / 2;
      } else {
        drawH = bh;
        drawW = bh * vidRatio;
        offX = (bw - drawW) / 2;
      }

      const pts = corners.map((p) => ({
        x: offX + p.x * drawW,
        y: offY + p.y * drawH,
      }));

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.closePath();

      const strokeColor = lockedSamePage
        ? '#94A3B8'
        : isSteady && progress > 0.1
          ? '#22C55E'
          : '#3B82F6';
      const fillColor = lockedSamePage
        ? 'rgba(148, 163, 184, 0.08)'
        : isSteady && progress > 0.1
          ? 'rgba(34, 197, 94, 0.16)'
          : 'rgba(59, 130, 246, 0.12)';

      ctx.fillStyle = fillColor;
      ctx.fill();

      ctx.lineWidth = isSteady ? 3.5 : 2.5;
      ctx.strokeStyle = strokeColor;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Corner handles visual indicator
      for (const pt of pts) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
      }
      ctx.restore();
    };

    const tick = async (now: number) => {
      if (cancelled) return;
      rafId = requestAnimationFrame((t) => void tick(t));

      if (now - lastTick < 90) return;
      lastTick = now;

      const video = videoRef.current;
      if (
        !video ||
        video.readyState < 2 ||
        video.videoWidth === 0 ||
        isCapturingRef.current ||
        adjustOpenRef.current
      ) {
        return;
      }

      // Downscale frame for fast non-blocking OpenCV detection
      const maxDetSide = 360;
      const scale = Math.min(1, maxDetSide / Math.max(video.videoWidth, video.videoHeight));
      const smallW = Math.max(48, Math.round(video.videoWidth * scale));
      const smallH = Math.max(48, Math.round(video.videoHeight * scale));
      const smallCanvas = smallCanvasRef.current!;
      if (smallCanvas.width !== smallW || smallCanvas.height !== smallH) {
        smallCanvas.width = smallW;
        smallCanvas.height = smallH;
      }
      const sctx = smallCanvas.getContext('2d', { willReadFrequently: true });
      if (!sctx) return;
      sctx.drawImage(video, 0, 0, smallW, smallH);

      const cv = await loadOpenCv();
      if (cancelled) return;

      const det = detectDocumentOnSmallCanvas(cv, smallCanvas);
      latestFingerprint = det.fingerprint;
      latestCornersRef.current = det.corners;

      if (det.corners) {
        smoothedCornersRef.current = smoothedCornersRef.current
          ? lerpQuad(smoothedCornersRef.current, det.corners, 0.42)
          : det.corners;
      } else {
        smoothedCornersRef.current = null;
      }

      // Check same-page lock release condition
      const lockState = samePageLockRef.current;
      if (lockState.locked && lockState.fingerprint) {
        if (!det.corners) {
          lockState.noQuadFrames += 1;
        } else {
          lockState.noQuadFrames = 0;
        }
        const fpDiff = fingerprintDifference(det.fingerprint, lockState.fingerprint);
        if (fpDiff > 15) {
          lockState.changedFrames += 1;
        } else {
          lockState.changedFrames = 0;
        }

        if (lockState.noQuadFrames >= 4 || lockState.changedFrames >= 2) {
          lockState.locked = false;
          lockState.fingerprint = null;
          lockState.changedFrames = 0;
          lockState.noQuadFrames = 0;
          setSamePageLocked(false);
        } else {
          stableSinceRef.current = null;
          setLockProgress(0);
          setStatusHint('Çekildi · Yeni sayfaya geçin');
          drawOverlay(smoothedCornersRef.current, false, 0, true);
          return;
        }
      }

      // Auto-capture stability + sharpness tracking (~1 second)
      const isSharp = det.sharpness >= 12;
      if (det.corners && autoCaptureRef.current) {
        const prev = prevStableCornersRef.current;
        const delta = prev ? averageQuadDelta(det.corners, prev) : 0;

        if (prev && delta < 0.025 && isSharp) {
          if (stableSinceRef.current === null) {
            stableSinceRef.current = now;
          }
          const elapsed = now - stableSinceRef.current;
          const progress = Math.min(1, elapsed / 950);
          setLockProgress(progress);
          setStatusHint(progress >= 0.85 ? 'Çekiliyor...' : 'Sabit tutun...');

          drawOverlay(smoothedCornersRef.current, true, progress, false);

          if (elapsed >= 950) {
            const snapQuad = det.corners;
            prevStableCornersRef.current = null;
            void performFullResCapture(snapQuad, latestFingerprint);
            return;
          }
        } else {
          prevStableCornersRef.current = det.corners;
          stableSinceRef.current = now;
          setLockProgress(0);
          setStatusHint(isSharp ? 'Sayfa algılandı · Sabit tutun' : 'Netleşmesi bekleniyor...');
          drawOverlay(smoothedCornersRef.current, false, 0, false);
        }
      } else if (det.corners) {
        prevStableCornersRef.current = det.corners;
        stableSinceRef.current = null;
        setLockProgress(0);
        setStatusHint('Sayfa kenarları algılandı');
        drawOverlay(smoothedCornersRef.current, false, 0, false);
      } else {
        prevStableCornersRef.current = null;
        stableSinceRef.current = null;
        setLockProgress(0);
        setStatusHint('Kenar bulunamadı · Elle çekebilirsiniz');
        drawOverlay(null, false, 0, false);
      }
    };

    rafId = requestAnimationFrame((t) => void tick(t));
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [isOpen, isStarting, cameraError, cvReady, performFullResCapture]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      // Torch constraint not supported
    }
  };

  const handleManualSnap = () => {
    if (isCapturing || isStarting || cameraError) return;
    const video = videoRef.current;
    let fp: Uint8Array | null = null;
    if (smallCanvasRef.current && video && video.videoWidth > 0) {
      const sctx = smallCanvasRef.current.getContext('2d', { willReadFrequently: true });
      if (sctx) {
        const w = 16;
        const h = 16;
        const tmp = document.createElement('canvas');
        tmp.width = w;
        tmp.height = h;
        const tctx = tmp.getContext('2d');
        if (tctx) {
          tctx.drawImage(video, 0, 0, w, h);
          const data = tctx.getImageData(0, 0, w, h).data;
          fp = new Uint8Array(w * h);
          for (let i = 0; i < w * h; i++) {
            fp[i] = Math.round(
              data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114,
            );
          }
        }
      }
    }
    void performFullResCapture(latestCornersRef.current, fp);
  };

  const handleFallbackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    setIsCapturing(true);
    try {
      for (const file of files) {
        const rawProcessed = await processImageBlob(file);
        const canvas = await blobToCanvas(rawProcessed.imageBlob);
        let detectedCorners: QuadPoints | null = null;
        try {
          const cv = await loadOpenCv();
          const scale = Math.min(1, 360 / Math.max(canvas.width, canvas.height));
          const small = document.createElement('canvas');
          small.width = Math.max(32, Math.round(canvas.width * scale));
          small.height = Math.max(32, Math.round(canvas.height * scale));
          const sctx = small.getContext('2d');
          if (sctx) sctx.drawImage(canvas, 0, 0, small.width, small.height);
          detectedCorners = detectDocumentOnSmallCanvas(cv, small).corners;
        } catch {
          detectedCorners = null;
        }
        const enhanced = await warpAndEnhanceFullRes(canvas, detectedCorners, {
          enhanceText: false,
        });
        const hasDisplayFilter =
          filterPresetRef.current !== 'color' ||
          brightnessRef.current !== 0 ||
          contrastRef.current !== 0;
        const displayResult = hasDisplayFilter
          ? await applyVisualPresetToBlob(enhanced.ocrImageBlob, {
              preset: filterPresetRef.current,
              brightness: brightnessRef.current,
              contrast: contrastRef.current,
            })
          : enhanced;
        setLastThumb(displayResult.thumbnailBlob);
        setSessionThumbs((prev) => [...prev.slice(-5), displayResult.thumbnailBlob]);
        setSessionCount((c) => c + 1);
        const savedId = await onCapture({
          imageBlob: displayResult.imageBlob,
          ocrImageBlob: enhanced.ocrImageBlob,
          thumbnailBlob: displayResult.thumbnailBlob,
          width: displayResult.width,
          height: displayResult.height,
          filterApplied: displayResult.filterApplied,
          rawImageBlob: rawProcessed.imageBlob,
          corners: detectedCorners ?? undefined,
        });
        lastShotRef.current = {
          pageId: typeof savedId === 'string' ? savedId : undefined,
          rawBlob: rawProcessed.imageBlob,
          corners: detectedCorners,
        };
      }
      if (mode === 'retake') {
        onClose();
      }
    } finally {
      setIsCapturing(false);
    }
  };

  const handleAdjustConfirm = async (res: {
    imageBlob: Blob;
    ocrImageBlob: Blob;
    thumbnailBlob: Blob;
    width: number;
    height: number;
    rawImageBlob: Blob;
    corners: QuadPoints | undefined;
    filterApplied: boolean;
  }) => {
    const replaceId = adjustState.replacePageId;
    setAdjustState({ open: false, rawBlob: null, corners: null });
    setLastThumb(res.thumbnailBlob);
    if (!replaceId) {
      setSessionCount((c) => c + 1);
    }
    const savedId = await onCapture({
      ...res,
      replacePageId: replaceId,
    });
    lastShotRef.current = {
      pageId: replaceId ?? (typeof savedId === 'string' ? savedId : undefined),
      rawBlob: res.rawImageBlob,
      corners: res.corners ?? null,
    };
    if (mode === 'retake') {
      onClose();
    }
  };

  if (!isOpen) return null;

  const ringRadius = 32;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - lockProgress);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 text-white flex flex-col select-none">
      {/* Top Camera Controls */}
      <div className="pt-safe flex items-center justify-between px-3 sm:px-4 h-14 bg-slate-950/90 border-b border-white/10 shrink-0">
        <button
          type="button"
          onClick={onClose}
          className="min-w-[44px] min-h-[44px] flex items-center gap-1.5 text-sm font-medium text-slate-200 hover:text-white transition-colors"
          aria-label="Kamerayı kapat"
        >
          <X className="w-5 h-5" />
          <span className="hidden sm:inline">Kapat</span>
        </button>

        <div className="text-center min-w-0 px-2">
          <div className="text-sm font-semibold tracking-tight text-white truncate">
            {mode === 'retake'
              ? `Sayfa ${retakePageNumber ?? ''} Yeniden Çek`
              : 'Belge Tarama Kamerası'}
          </div>
          <div className="text-[11px] text-slate-300 font-tabular truncate">
            {sessionCount > 0 ? `${sessionCount} sayfa · ` : ''}
            {cvReady ? statusHint : 'Kenar algılama hazırlanıyor...'}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {torchSupported && (
            <button
              type="button"
              onClick={toggleTorch}
              className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors ${
                torchOn ? 'bg-amber-500/20 text-amber-300' : 'text-slate-300 hover:text-white'
              }`}
              aria-label="Flaş aç/kapat"
            >
              <Flashlight className="w-5 h-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl transition-colors ${
              showGrid ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
            }`}
            aria-label="Hizalama ızgarasını aç/kapat"
          >
            <Grid3X3 className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Mode Toggles Bar */}
      {!cameraError && (
        <div className="bg-[#10243D] border-b border-white/10 px-3 py-2 space-y-2 shrink-0">
          <div className="flex items-center justify-center gap-2 overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setAutoCapture((v) => !v);
                stableSinceRef.current = null;
                setLockProgress(0);
              }}
              className={`min-h-[36px] px-3 py-1 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                autoCapture
                  ? 'border-[#35C9B8]/70 bg-[#087F73]/35 text-white'
                  : 'border-white/15 bg-white/5 text-slate-200'
              }`}
            >
              <ScanLine className="w-3.5 h-3.5" />
              <span>Oto Çekim: {autoCapture ? 'Açık' : 'Kapalı'}</span>
            </button>

            <button
              type="button"
              onClick={() => setAskCornersAfterSnap((v) => !v)}
              className={`min-h-[36px] px-3 py-1 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                askCornersAfterSnap
                  ? 'border-[#35C9B8]/70 bg-[#087F73]/35 text-white'
                  : 'border-white/15 bg-white/5 text-slate-200'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{askCornersAfterSnap ? 'Köşe Onayı' : 'Hızlı Kayıt'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowToneControls((v) => !v)}
              className={`min-h-[36px] px-3 py-1 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                showToneControls || filterPreset !== 'color' || brightness !== 0 || contrast !== 0
                  ? 'border-[#35C9B8]/70 bg-[#087F73]/35 text-white'
                  : 'border-white/15 bg-white/5 text-slate-200'
              }`}
              title="Görsel filtre, parlaklık ve kontrast ayarları (OCR'a her zaman filtresiz renkli görüntü gider)"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{VISUAL_FILTER_LABELS[filterPreset]}</span>
            </button>
          </div>

          {showToneControls && (
            <div className="max-w-xl mx-auto pt-2 border-t border-white/10 space-y-2.5">
              <div className="grid grid-cols-4 gap-1.5">
                {(['color', 'enhance', 'grayscale', 'bw'] as VisualFilterPreset[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setFilterPreset(p)}
                    className={`min-h-[34px] px-2 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      filterPreset === p
                        ? 'bg-[#087F73] text-white'
                        : 'bg-white/10 text-slate-200 hover:bg-white/15'
                    }`}
                  >
                    {p === 'color'
                      ? 'Renkli'
                      : p === 'enhance'
                        ? 'Belge Net'
                        : p === 'grayscale'
                          ? 'Gri'
                          : 'Siyah-Beyaz'}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3 text-[11px] text-slate-200">
                <label className="space-y-1">
                  <div className="flex justify-between font-tabular">
                    <span>Parlaklık</span>
                    <span>{brightness > 0 ? `+${brightness}` : brightness}</span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={5}
                    value={brightness}
                    onChange={(e) => setBrightness(Number(e.target.value))}
                    className="w-full accent-[#35C9B8]"
                  />
                </label>
                <label className="space-y-1">
                  <div className="flex justify-between font-tabular">
                    <span>Kontrast</span>
                    <span>{contrast > 0 ? `+${contrast}` : contrast}</span>
                  </div>
                  <input
                    type="range"
                    min={-50}
                    max={50}
                    step={5}
                    value={contrast}
                    onChange={(e) => setContrast(Number(e.target.value))}
                    className="w-full accent-[#35C9B8]"
                  />
                </label>
              </div>
              <p className="text-[11px] text-slate-300 text-center">
                Seçilen filtre yalnızca önizlemeye uygulanır; OCR her zaman filtresiz renkli fotoğrafı kullanır.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Viewfinder */}
      <div
        ref={viewfinderRef}
        className="relative flex-1 bg-black overflow-hidden flex items-center justify-center"
      >
        {!cameraError ? (
          <>
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-contain"
            />
            <canvas
              ref={overlayCanvasRef}
              className="pointer-events-none absolute inset-0 w-full h-full"
            />
            {isStarting && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#10243D]/85 gap-3">
                <RefreshCw className="w-7 h-7 animate-spin text-[#35C9B8]" />
                <p className="text-sm text-slate-200">Arka kamera başlatılıyor...</p>
              </div>
            )}
            {showGrid && !isStarting && (
              <div className="pointer-events-none absolute inset-4 border border-white/25 rounded-lg">
                <div className="absolute inset-x-0 top-1/3 border-t border-white/20" />
                <div className="absolute inset-x-0 top-2/3 border-t border-white/20" />
                <div className="absolute inset-y-0 left-1/3 border-l border-white/20" />
                <div className="absolute inset-y-0 left-2/3 border-l border-white/20" />
              </div>
            )}
            {flashActive && (
              <div className="pointer-events-none absolute inset-0 bg-white/75 transition-opacity duration-150" />
            )}
            {isCapturing && !adjustState.open && (
              <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-xl bg-[#10243D]/90 border border-white/15 text-xs font-medium text-white flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#35C9B8]" />
                <span>Sayfa düzeltiliyor...</span>
              </div>
            )}
            {samePageLocked && autoCapture && !isCapturing && (
              <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-xl bg-[#10243D]/90 border border-[#35C9B8]/40 text-xs font-medium text-[#35C9B8] whitespace-nowrap">
                Sayfa çekildi · Yeni sayfaya geçin
              </div>
            )}
          </>
        ) : (
          <div className="max-w-sm mx-auto px-6 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-[#10243D] border border-white/10 flex items-center justify-center mx-auto">
              <Camera className="w-7 h-7 text-[#35C9B8]" />
            </div>
            <p className="text-sm text-slate-200 leading-relaxed">{cameraError}</p>
            <div className="flex flex-col gap-2.5 justify-center">
              <button
                type="button"
                onClick={() => void startCamera()}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-medium text-white transition-colors"
              >
                Kamerayı Tekrar Dene
              </button>
              <button
                type="button"
                onClick={() => fallbackInputRef.current?.click()}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#087F73] hover:bg-[#06665C] text-sm font-semibold text-white transition-colors"
              >
                Sistem Kamerası / Görsel Seç
              </button>
              {onImportPdf && (
                <button
                  type="button"
                  onClick={onImportPdf}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-white/20 bg-white/5 hover:bg-white/10 text-sm font-medium text-white flex items-center justify-center gap-2 transition-colors"
                >
                  <FileText className="w-4 h-4 text-[#35C9B8]" />
                  <span>PDF İçe Aktar</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Captured Session Preview Strip */}
      {sessionThumbs.length > 0 && !cameraError && (
        <div className="bg-slate-950/95 border-t border-white/10 px-4 py-2 flex items-center gap-2 overflow-x-auto shrink-0">
          <span className="text-[11px] text-slate-400 whitespace-nowrap shrink-0 font-tabular">
            Tarama Önizleme ({sessionCount})
          </span>
          {sessionThumbs.map((thumb, idx) => (
            <div
              key={idx}
              className="w-8 h-10 rounded overflow-hidden border border-white/20 shrink-0 bg-slate-900"
            >
              <BlobImage
                blob={thumb}
                alt={`Çekilen ${idx + 1}`}
                className="w-full h-full object-cover"
              />
            </div>
          ))}
        </div>
      )}

      {/* Bottom Thumb-Zone Controls */}
      <div className="pb-safe bg-slate-950/95 border-t border-white/10 px-5 py-4 flex items-center justify-between gap-4 shrink-0">
        {/* Left: Last shot thumbnail (tap to adjust corners!) or system camera fallback */}
        <div className="w-28 flex items-center justify-start">
          {lastThumb && lastShotRef.current ? (
            <button
              type="button"
              onClick={() => {
                if (!lastShotRef.current) return;
                setAdjustState({
                  open: true,
                  rawBlob: lastShotRef.current.rawBlob,
                  corners: lastShotRef.current.corners,
                  replacePageId: lastShotRef.current.pageId,
                });
              }}
              className="flex items-center gap-2 text-left group min-h-[44px]"
              title="Son çekilen sayfanın köşelerini düzelt"
            >
              <div className="relative w-11 h-14 rounded-lg overflow-hidden border border-white/30 bg-slate-900 shrink-0">
                <BlobImage
                  blob={lastThumb}
                  alt="Son çekilen sayfa"
                  className="w-full h-full object-cover"
                />
                <span className="absolute bottom-0.5 right-0.5 bg-slate-950/85 text-[10px] font-tabular px-1 rounded text-white">
                  {sessionCount}
                </span>
              </div>
              <span className="text-[11px] font-medium text-[#35C9B8] group-hover:text-teal-200 leading-tight flex items-center gap-1">
                <Crop className="w-3.5 h-3.5 shrink-0" />
                <span>Köşe Düzelt</span>
              </span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fallbackInputRef.current?.click()}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 transition-colors"
                title="Cihaz kamerası veya galeriden seç"
                aria-label="Cihaz kamerası veya galeriden seç"
              >
                <ImagePlus className="w-5 h-5" />
              </button>
              {onImportPdf && (
                <button
                  type="button"
                  onClick={onImportPdf}
                  className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/15 text-[#35C9B8] transition-colors"
                  title="PDF dosyası içe aktar"
                  aria-label="PDF dosyası içe aktar"
                >
                  <FileText className="w-5 h-5" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Center: Primary Shutter Trigger with Auto-Capture Stability Ring */}
        <div className="relative w-[76px] h-[76px] flex items-center justify-center shrink-0">
          {lockProgress > 0 && (
            <svg
              className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
              viewBox="0 0 76 76"
            >
              <circle
                cx="38"
                cy="38"
                r={ringRadius}
                fill="none"
                stroke="#35C9B8"
                strokeWidth="4"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                strokeLinecap="round"
              />
            </svg>
          )}
          <button
            type="button"
            disabled={Boolean(cameraError) || isStarting || isCapturing}
            onClick={handleManualSnap}
            aria-label="Sayfa çek"
            className="w-[68px] h-[68px] rounded-full border-4 border-white flex items-center justify-center active:scale-95 transition-transform disabled:opacity-40"
          >
            <span className="w-[52px] h-[52px] rounded-full bg-white block" />
          </button>
        </div>

        {/* Right: Done button */}
        <div className="w-28 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#087F73] hover:bg-[#06665C] text-sm font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Check className="w-4 h-4" />
            <span>Bitti</span>
          </button>
        </div>
      </div>

      <input
        ref={fallbackInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        multiple={mode === 'continuous'}
        onChange={(e) => void handleFallbackFile(e)}
        className="hidden"
      />

      <CornerAdjustModal
        isOpen={adjustState.open}
        rawBlob={adjustState.rawBlob}
        initialCorners={adjustState.corners}
        initialFilterEnabled={filterPreset === 'enhance'}
        onCancel={() => setAdjustState({ open: false, rawBlob: null, corners: null })}
        onConfirm={handleAdjustConfirm}
      />
    </div>
  );
}
