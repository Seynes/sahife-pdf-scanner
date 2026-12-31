import type { BookPage, DetectedLanguage, OcrBlock, OcrMode } from '../types';
import type { SupportedLanguage } from './languages';

export interface OcrProviderRequest {
  imageBlob: Blob;
  ocrMode: OcrMode;
  sourceLang: SupportedLanguage;
  targetLang: SupportedLanguage;
  otaTranscription: boolean;
  pageNumber?: number;
  signal?: AbortSignal;
}

export interface OcrProviderResponse {
  detectedLanguage: DetectedLanguage;
  blocks: OcrBlock[];
  providerId: string;
}

/**
 * Gelecekte farklı bulut veya cihaz içi OCR motorlarının (ör. Tesseract,
 * Google ML Kit, özel API) arayüz ve kuyruk kodunu değiştirmeden
 * eklenebilmesi için soyut sağlayıcı sözleşmesi.
 */
export interface OcrEngineProvider {
  readonly id: string;
  readonly label: string;
  readonly supportsManuscriptRegions: boolean;
  recognizePage(request: OcrProviderRequest): Promise<OcrProviderResponse>;
}

export interface PdfRenderPageOutput {
  pageNumber: number;
  imageBlob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
}

export interface PdfRenderOptions {
  signal?: AbortSignal;
  onProgress?: (current: number, total: number) => void;
  onPageError?: (pageNumber: number, errorMessage: string) => void;
}

/**
 * Gelecekte alternatif PDF ayrıştırma veya sunucu taraflı PDF servislerinin
 * eklenebilmesi için soyut sağlayıcı sözleşmesi.
 */
export interface PdfRendererProvider {
  readonly id: string;
  readonly label: string;
  renderToImages(
    file: File,
    options?: PdfRenderOptions,
  ): Promise<{ pages: PdfRenderPageOutput[]; totalPages: number }>;
}

const ocrProviders = new Map<string, OcrEngineProvider>();
let activeOcrProviderId: string | null = null;

const pdfProviders = new Map<string, PdfRendererProvider>();
let activePdfProviderId: string | null = null;

export function registerOcrProvider(
  provider: OcrEngineProvider,
  setAsActive = false,
): void {
  ocrProviders.set(provider.id, provider);
  if (setAsActive || !activeOcrProviderId) {
    activeOcrProviderId = provider.id;
  }
}

export function getActiveOcrProvider(): OcrEngineProvider | null {
  if (!activeOcrProviderId) return null;
  return ocrProviders.get(activeOcrProviderId) ?? null;
}

export function listOcrProviders(): OcrEngineProvider[] {
  return [...ocrProviders.values()];
}

export function registerPdfProvider(
  provider: PdfRendererProvider,
  setAsActive = false,
): void {
  pdfProviders.set(provider.id, provider);
  if (setAsActive || !activePdfProviderId) {
    activePdfProviderId = provider.id;
  }
}

export function getActivePdfProvider(): PdfRendererProvider | null {
  if (!activePdfProviderId) return null;
  return pdfProviders.get(activePdfProviderId) ?? null;
}

export function listPdfProviders(): PdfRendererProvider[] {
  return [...pdfProviders.values()];
}

/** Test izolasyonu için kayıt defterlerini sıfırlar. */
export function resetProviderRegistries(): void {
  ocrProviders.clear();
  activeOcrProviderId = null;
  pdfProviders.clear();
  activePdfProviderId = null;
}

export function toOcrProviderRequest(
  page: BookPage,
  options: Omit<OcrProviderRequest, 'imageBlob'>,
): OcrProviderRequest {
  return {
    ...options,
    imageBlob: page.ocrImageBlob ?? page.rawImageBlob ?? page.imageBlob,
  };
}
