import type { BookPage, OcrMode } from '../types';

export interface DevicePerformanceHint {
  deviceMemory?: number;
  hardwareConcurrency?: number;
  viewportWidth?: number;
}

export interface DevicePerformanceProfile {
  tier: 'low' | 'balanced' | 'high';
  maxImageSide: number;
  maxThumbSide: number;
  pdfFlushBatch: number;
  blobCacheMaxEntries: number;
  ocrConcurrency: number;
  virtualOverscanRows: number;
}

export function getDevicePerformanceProfile(
  hint?: DevicePerformanceHint,
): DevicePerformanceProfile {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number })
      : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;
  const deviceMemory = hint?.deviceMemory ?? nav?.deviceMemory ?? 8;
  const hardwareConcurrency = hint?.hardwareConcurrency ?? nav?.hardwareConcurrency ?? 8;
  const viewportWidth = hint?.viewportWidth ?? win?.innerWidth ?? 1280;

  if (deviceMemory <= 2 || hardwareConcurrency <= 2) {
    return {
      tier: 'low',
      maxImageSide: 2200,
      maxThumbSide: 320,
      pdfFlushBatch: 4,
      blobCacheMaxEntries: 48,
      ocrConcurrency: 1,
      virtualOverscanRows: 1,
    };
  }

  if (deviceMemory <= 4 || hardwareConcurrency <= 4 || viewportWidth < 768) {
    return {
      tier: 'balanced',
      maxImageSide: 2800,
      maxThumbSide: 360,
      pdfFlushBatch: 6,
      blobCacheMaxEntries: 80,
      ocrConcurrency: 2,
      virtualOverscanRows: 2,
    };
  }

  return {
    tier: 'high',
    maxImageSide: 3200,
    maxThumbSide: 380,
    pdfFlushBatch: 10,
    blobCacheMaxEntries: 140,
    ocrConcurrency: 4,
    virtualOverscanRows: 2,
  };
}

/**
 * 100 / 500 / 1000+ sayfalık kitaplarda tek geçişli O(n) özet çıkarır.
 * Array kopyalama (`sort`) ve çoklu `.filter` ara dizileri üretmez.
 */
export function summarizePagesFast(pageList: ReadonlyArray<BookPage>): {
  pageCount: number;
  doneCount: number;
  errorCount: number;
  firstThumbnail?: Blob;
} {
  let doneCount = 0;
  let errorCount = 0;
  let minOrder = Number.POSITIVE_INFINITY;
  let firstThumbnail: Blob | undefined;

  for (let i = 0; i < pageList.length; i += 1) {
    const p = pageList[i];
    if (p.status === 'done') doneCount += 1;
    else if (p.status === 'error') errorCount += 1;
    if (p.order < minOrder) {
      minOrder = p.order;
      firstThumbnail = p.thumbnailBlob;
    }
  }

  return {
    pageCount: pageList.length,
    doneCount,
    errorCount,
    firstThumbnail,
  };
}

export interface VirtualWindowInput {
  totalItems: number;
  scrollTop: number;
  viewportHeight: number;
  rowHeight: number;
  columns: number;
  overscanRows?: number;
}

export interface VirtualWindowResult {
  startIndex: number;
  endIndex: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  renderedCount: number;
  totalRows: number;
}

/**
 * Izgara görünümünde yalnızca görünür satırları ve taşma (overscan) payını
 * DOM'da tutan saf sanal pencere hesaplayıcısı.
 */
export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindowResult {
  const { totalItems, scrollTop, viewportHeight, rowHeight, columns, overscanRows = 2 } = input;
  if (totalItems <= 0 || columns <= 0 || rowHeight <= 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      renderedCount: 0,
      totalRows: 0,
    };
  }

  const totalRows = Math.ceil(totalItems / columns);
  const safeScroll = Math.max(0, scrollTop);
  const safeViewport = Math.max(rowHeight, viewportHeight);
  const firstVisibleRow = Math.floor(safeScroll / rowHeight);
  const lastVisibleRow = Math.ceil((safeScroll + safeViewport) / rowHeight) - 1;

  const startRow = Math.max(0, firstVisibleRow - overscanRows);
  const endRow = Math.min(totalRows - 1, lastVisibleRow + overscanRows);

  const startIndex = startRow * columns;
  const endIndex = Math.min(totalItems, (endRow + 1) * columns);
  const topSpacerPx = startRow * rowHeight;
  const bottomSpacerPx = Math.max(0, (totalRows - 1 - endRow) * rowHeight);

  return {
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
    renderedCount: Math.max(0, endIndex - startIndex),
    totalRows,
  };
}

interface CacheEntry {
  url: string;
  refs: number;
  lastUsed: number;
}

/**
 * Sınırlı boyutlu LRU `ObjectURL` önbelleği. Hızlı kaydırmada aynı görsel için
 * tekrar tekrar `URL.createObjectURL` / `decode` maliyetini önler, bellek tavanını aşmaz.
 */
export class BlobUrlLruCache {
  private readonly map = new Map<Blob, CacheEntry>();
  private readonly revokeFn: (url: string) => void;
  private readonly createFn: (blob: Blob) => string;
  private maxEntries: number;
  private clock = 0;
  hits = 0;
  misses = 0;
  evictions = 0;

  constructor(
    maxEntries = 80,
    createFn: (blob: Blob) => string = (b) => URL.createObjectURL(b),
    revokeFn: (url: string) => void = (u) => URL.revokeObjectURL(u),
  ) {
    this.maxEntries = Math.max(4, maxEntries);
    this.createFn = createFn;
    this.revokeFn = revokeFn;
  }

  setMaxEntries(next: number): void {
    this.maxEntries = Math.max(4, next);
    this.evictIfNeeded();
  }

  acquire(blob: Blob): string {
    this.clock += 1;
    const existing = this.map.get(blob);
    if (existing) {
      this.hits += 1;
      existing.refs += 1;
      existing.lastUsed = this.clock;
      // LRU sırasını güncelle
      this.map.delete(blob);
      this.map.set(blob, existing);
      return existing.url;
    }

    this.misses += 1;
    const url = this.createFn(blob);
    this.map.set(blob, { url, refs: 1, lastUsed: this.clock });
    this.evictIfNeeded();
    return url;
  }

  release(blob: Blob): void {
    const entry = this.map.get(blob);
    if (!entry) return;
    entry.refs = Math.max(0, entry.refs - 1);
    this.evictIfNeeded();
  }

  get size(): number {
    return this.map.size;
  }

  clearAll(): void {
    for (const entry of this.map.values()) {
      this.revokeFn(entry.url);
    }
    this.map.clear();
  }

  private evictIfNeeded(): void {
    if (this.map.size <= this.maxEntries) return;
    for (const [blob, entry] of this.map) {
      if (this.map.size <= this.maxEntries) break;
      if (entry.refs === 0) {
        this.map.delete(blob);
        this.revokeFn(entry.url);
        this.evictions += 1;
      }
    }
  }
}

export interface OcrQueueCheckpoint {
  projectId: string;
  ocrMode: OcrMode;
  remainingPageIds: string[];
  totalCount: number;
  completedCount: number;
  updatedAt: number;
}

const OCR_CHECKPOINT_KEY = 'sahife_ocr_checkpoint_v1';

interface SimpleStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getSafeLocalStorage(override?: SimpleStorageLike): SimpleStorageLike | null {
  if (override) return override;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // gizli sekme / kota kısıtı
  }
  return null;
}

export function saveOcrCheckpoint(
  checkpoint: OcrQueueCheckpoint,
  storage?: SimpleStorageLike,
): boolean {
  const store = getSafeLocalStorage(storage);
  if (!store) return false;
  try {
    store.setItem(OCR_CHECKPOINT_KEY, JSON.stringify(checkpoint));
    return true;
  } catch {
    // Düşük depolama veya QuotaExceededError durumunda sessizce atla
    return false;
  }
}

export function loadOcrCheckpoint(
  projectId?: string,
  storage?: SimpleStorageLike,
): OcrQueueCheckpoint | null {
  const store = getSafeLocalStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(OCR_CHECKPOINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OcrQueueCheckpoint>;
    if (
      typeof parsed.projectId !== 'string' ||
      !Array.isArray(parsed.remainingPageIds) ||
      parsed.remainingPageIds.length === 0
    ) {
      return null;
    }
    if (projectId && parsed.projectId !== projectId) return null;
    return {
      projectId: parsed.projectId,
      ocrMode: parsed.ocrMode === 'manuscript' ? 'manuscript' : 'standard',
      remainingPageIds: parsed.remainingPageIds.filter((id): id is string => typeof id === 'string'),
      totalCount: typeof parsed.totalCount === 'number' ? parsed.totalCount : parsed.remainingPageIds.length,
      completedCount: typeof parsed.completedCount === 'number' ? parsed.completedCount : 0,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearOcrCheckpoint(storage?: SimpleStorageLike): void {
  const store = getSafeLocalStorage(storage);
  if (!store) return;
  try {
    store.removeItem(OCR_CHECKPOINT_KEY);
  } catch {
    // ignore
  }
}
