import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { processCanvasToPageBlobs } from './imageUtils';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPdfPage {
  imageBlob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
}

export interface PdfRasterBudget {
  maxDim: number;
  maxScale: number;
  minScale: number;
}

export interface PdfImportOptions {
  /** Her sayfa işlendiğinde çağrılır; `skipCollect: true` ile bellek birikmesi önlenir. */
  onPageRendered?: (
    page: RenderedPdfPage,
    pageNum: number,
    totalPages: number,
  ) => Promise<void> | void;
  /** Tek bir sayfa bozuk/OOM olduğunda çağrılır; kalan sayfalar işlenmeye devam eder. */
  onPageError?: (pageNum: number, message: string, totalPages: number) => void;
  /** `true` ise sayfalar dönüş dizisinde tutulmaz; 100+ sayfalık PDF'lerde RAM sabit kalır. */
  skipCollect?: boolean;
}

const TEN_MB = 10 * 1024 * 1024;
const TWENTY_MB = 20 * 1024 * 1024;

function hasPdfHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.byteLength - 4, 1020);
  for (let i = 0; i <= limit; i++) {
    if (
      bytes[i] === 0x25 &&
      bytes[i + 1] === 0x50 &&
      bytes[i + 2] === 0x44 &&
      bytes[i + 3] === 0x46 &&
      bytes[i + 4] === 0x2d
    ) {
      return true;
    }
  }
  return false;
}

function toTurkishPdfError(err: unknown): string {
  const maybe = err as { name?: string; message?: string };
  const name = typeof maybe?.name === 'string' ? maybe.name : '';
  const raw = typeof maybe?.message === 'string' ? maybe.message : '';
  if (name === 'PasswordException' || /password/i.test(raw)) {
    return 'Şifre korumalı PDF açılamıyor.';
  }
  if (name === 'InvalidPDFException' || /invalid pdf|corrupt/i.test(raw)) {
    return 'Geçersiz veya bozuk PDF dosyası.';
  }
  if (
    name === 'NotReadableError' ||
    name === 'SecurityError' ||
    /could not be read|permission|not readable/i.test(raw)
  ) {
    return 'Dosya okunamadı; Android seçiciden dosyayı yerel indirip yeniden seçin.';
  }
  if (/out of memory|allocation|memory/i.test(raw)) {
    return 'Cihaz belleği yetersiz kaldı.';
  }
  return raw.trim() || 'PDF sayfası işlenemedi.';
}

/**
 * Cihaz belleği, viewport genişliği ve dosya boyutuna göre PDF rasterizasyon bütçesi seçer.
 * 10-20 MB+ taramalı medrese PDF'lerinde canvas belleğini düşürürken OCR netliğini korur.
 */
export function getAdaptivePdfRasterBudget(hint?: {
  deviceMemory?: number;
  viewportWidth?: number;
  fileSizeBytes?: number;
}): PdfRasterBudget {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number })
      : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;
  const deviceMemory = hint?.deviceMemory ?? nav?.deviceMemory ?? 8;
  const viewportWidth = hint?.viewportWidth ?? win?.innerWidth ?? 1280;
  const fileSizeBytes = hint?.fileSizeBytes ?? 0;
  const isConstrainedDevice = deviceMemory <= 4 || viewportWidth < 768;

  if (fileSizeBytes >= TWENTY_MB && isConstrainedDevice) {
    return { maxDim: 1200, maxScale: 1.6, minScale: 1.0 };
  }
  if (isConstrainedDevice || fileSizeBytes >= TEN_MB) {
    return { maxDim: 1400, maxScale: 1.8, minScale: 1.2 };
  }
  return { maxDim: 1800, maxScale: 2.4, minScale: 1.4 };
}

export async function renderPdfToPageImages(
  file: File,
  onProgress?: (current: number, total: number) => void,
  signal?: AbortSignal,
  options: PdfImportOptions = {},
): Promise<RenderedPdfPage[]> {
  if (file.size === 0) {
    throw new Error('PDF dosyası boş (0 bayt).');
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (readErr) {
    throw new Error(toTurkishPdfError(readErr));
  }

  if (buffer.byteLength === 0) {
    throw new Error('PDF dosyası boş (0 bayt).');
  }
  if (!hasPdfHeader(new Uint8Array(buffer, 0, Math.min(1024, buffer.byteLength)))) {
    throw new Error('Geçersiz veya bozuk PDF dosyası (%PDF- başlığı bulunamadı).');
  }

  const loadingTask = pdfjsLib.getDocument({
    data: buffer,
    stopAtErrors: false,
  });
  let pdf: Awaited<typeof loadingTask.promise> | null = null;
  const results: RenderedPdfPage[] = [];
  const failedPages: Array<{ pageNum: number; message: string }> = [];
  let renderedCount = 0;
  const budget = getAdaptivePdfRasterBudget({ fileSizeBytes: buffer.byteLength });

  try {
    try {
      pdf = await loadingTask.promise;
    } catch (loadErr) {
      throw new Error(toTurkishPdfError(loadErr));
    }

    const totalPages = pdf.numPages;
    if (totalPages === 0) {
      throw new Error('PDF dosyası boş (0 sayfa).');
    }

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      if (signal?.aborted) {
        throw new DOMException('PDF içe aktarma iptal edildi.', 'AbortError');
      }

      let page: pdfjsLib.PDFPageProxy | null = null;
      const canvas = document.createElement('canvas');
      let renderTask: pdfjsLib.RenderTask | null = null;
      const onAbort = () => {
        try {
          renderTask?.cancel();
        } catch {
          // ignore cancel error on completed task
        }
      };

      try {
        page = await pdf.getPage(pageNum);
        const baseViewport = page.getViewport({ scale: 1 });
        const maxDim = Math.max(baseViewport.width, baseViewport.height);
        const scale = Math.min(
          budget.maxScale,
          Math.max(budget.minScale, budget.maxDim / maxDim),
        );
        const viewport = page.getViewport({ scale });

        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas bağlamı oluşturulamadı.');

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        });
        signal?.addEventListener('abort', onAbort, { once: true });
        await renderTask.promise;

        if (signal?.aborted) {
          throw new DOMException('PDF içe aktarma iptal edildi.', 'AbortError');
        }

        const processed = await processCanvasToPageBlobs(canvas);
        if (options.onPageRendered) {
          await options.onPageRendered(processed, pageNum, totalPages);
        }
        if (!options.skipCollect) {
          results.push(processed);
        }
        renderedCount++;
        onProgress?.(pageNum, totalPages);
      } catch (pageErr) {
        if (
          signal?.aborted ||
          (pageErr instanceof DOMException && pageErr.name === 'AbortError')
        ) {
          throw new DOMException('PDF içe aktarma iptal edildi.', 'AbortError');
        }
        const message = `Sayfa ${pageNum}: ${toTurkishPdfError(pageErr)}`;
        failedPages.push({ pageNum, message });
        options.onPageError?.(pageNum, message, totalPages);
        onProgress?.(pageNum, totalPages);
      } finally {
        signal?.removeEventListener('abort', onAbort);
        canvas.width = 0;
        canvas.height = 0;
        page?.cleanup();
      }

      // 100+ sayfalık PDF'lerde mobil GC ve arayüz akıcılığı için nefes aralığı
      if (pageNum < totalPages) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }

    if (renderedCount === 0 && failedPages.length > 0) {
      throw new Error(
        `PDF sayfaları işlenemedi. İlk hata — ${failedPages[0].message}`,
      );
    }

    return results;
  } finally {
    if (pdf) {
      await pdf.cleanup().catch(() => {});
    }
    await loadingTask.destroy().catch(() => {});
  }
}
