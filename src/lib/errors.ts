export type SahifeErrorCode =
  | 'VALIDATION_ERROR'
  | 'NETWORK_ERROR'
  | 'TIMEOUT_ERROR'
  | 'ABORTED'
  | 'RATE_LIMITED'
  | 'STORAGE_ERROR'
  | 'STORAGE_BLOCKED'
  | 'CORRUPT_DATA'
  | 'CHECKSUM_MISMATCH'
  | 'IMPORT_ERROR'
  | 'OCR_ERROR'
  | 'TRANSLATION_ERROR'
  | 'PDF_ERROR'
  | 'AUTH_CONFIG_ERROR'
  | 'UNKNOWN_ERROR';

export interface SahifeErrorOptions {
  code: SahifeErrorCode;
  userMessage: string;
  retryable?: boolean;
  status?: number;
  cause?: unknown;
  details?: Record<string, unknown>;
}

/**
 * Sahife genelinde istemci, depolama, içe aktarma ve sunucu katmanları için
 * tek tip uygulama hatası. Kullanıcıya her zaman sade Türkçe mesaj taşır.
 */
export class SahifeError extends Error {
  readonly code: SahifeErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly userMessage: string;
  readonly details?: Record<string, unknown>;

  constructor(options: SahifeErrorOptions) {
    super(options.userMessage);
    this.name = 'SahifeError';
    this.code = options.code;
    this.userMessage = options.userMessage;
    this.retryable = options.retryable ?? false;
    this.status = options.status;
    this.details = options.details;
    if (options.cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = options.cause;
    }
  }
}

export function isSahifeError(err: unknown): err is SahifeError {
  return err instanceof SahifeError;
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof SahifeError && err.code === 'ABORTED') return true;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  return false;
}

/**
 * Bilinmeyen hataları merkezi `SahifeError` sözleşmesine dönüştürür.
 */
export function toSahifeError(
  err: unknown,
  fallbackCode: SahifeErrorCode = 'UNKNOWN_ERROR',
  fallbackMessage = 'Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.',
): SahifeError {
  if (err instanceof SahifeError) return err;

  if (isAbortError(err)) {
    return new SahifeError({
      code: 'ABORTED',
      userMessage: 'İşlem kullanıcı tarafından durduruldu.',
      retryable: false,
      cause: err,
    });
  }

  const rawMessage =
    err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const lower = rawMessage.toLowerCase();

  const status =
    err && typeof err === 'object' && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : undefined;

  if (status === 429 || lower.includes('429') || lower.includes('rate_limited')) {
    return new SahifeError({
      code: 'RATE_LIMITED',
      userMessage: 'İstek sınırı aşıldı. Kısa bir süre sonra tekrar deneyin.',
      retryable: true,
      status: 429,
      cause: err,
    });
  }

  if (status === 504 || lower.includes('timeout') || lower.includes('zaman aşımı')) {
    return new SahifeError({
      code: 'TIMEOUT_ERROR',
      userMessage: 'İşlem zaman aşımına uğradı. Lütfen tekrar deneyin.',
      retryable: true,
      status: 504,
      cause: err,
    });
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('econnreset')
  ) {
    return new SahifeError({
      code: 'NETWORK_ERROR',
      userMessage: 'Ağ bağlantısı kesildi. İnternet bağlantınızı kontrol edip tekrar deneyin.',
      retryable: true,
      cause: err,
    });
  }

  return new SahifeError({
    code: fallbackCode,
    userMessage: rawMessage.trim() || fallbackMessage,
    retryable: status !== undefined && status >= 500,
    status,
    cause: err,
  });
}

export function getUserFacingErrorMessage(
  err: unknown,
  fallbackMessage = 'İşlem tamamlanamadı. Lütfen tekrar deneyin.',
): string {
  return toSahifeError(err, 'UNKNOWN_ERROR', fallbackMessage).userMessage;
}
