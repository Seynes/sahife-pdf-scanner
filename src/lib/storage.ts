import type { BookPage, BookProject } from '../types';
import { SahifeError } from './errors';

const DB_NAME = 'sahife_db_v1';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_PAGES = 'pages';
const ACTIVE_PROJECT_KEY = 'sahife_active_project_id';

type MigrationFn = (db: IDBDatabase, tx: IDBTransaction | null) => void;

/**
 * İleride şema sürümü artırıldığında (v2, v3...) veri kaybı olmadan sırayla
 * çalışacak idempotent migration haritası. Mevcut v1 depoları korunur.
 */
const MIGRATIONS: Record<number, MigrationFn> = {
  1: (db) => {
    if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
      db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
    }
    if (!db.objectStoreNames.contains(STORE_PAGES)) {
      const pageStore = db.createObjectStore(STORE_PAGES, { keyPath: 'id' });
      pageStore.createIndex('by_project', 'projectId', { unique: false });
    }
  },
};

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (cachedDbPromise) {
    return cachedDbPromise;
  }

  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      cachedDbPromise = null;
      reject(
        new SahifeError({
          code: 'STORAGE_ERROR',
          userMessage: 'Bu tarayıcı yerel veritabanını (IndexedDB) desteklemiyor.',
        }),
      );
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = request.result;
      const oldVersion = event.oldVersion || 0;
      const tx = request.transaction;
      for (let v = oldVersion + 1; v <= DB_VERSION; v += 1) {
        MIGRATIONS[v]?.(db, tx);
      }
    };

    request.onblocked = () => {
      reject(
        new SahifeError({
          code: 'STORAGE_BLOCKED',
          userMessage:
            'Yerel veritabanı başka bir sekmede açık olduğu için güncellenemedi. Diğer sekmeleri kapatıp tekrar deneyin.',
          retryable: true,
        }),
      );
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      db.onclose = () => {
        cachedDbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      cachedDbPromise = null;
      reject(
        new SahifeError({
          code: 'STORAGE_ERROR',
          userMessage: 'Yerel veritabanı açılamadı.',
          cause: request.error,
        }),
      );
    };
  });

  return cachedDbPromise;
}

/** Test ve bakım için açık IndexedDB bağlantısını güvenli şekilde kapatır. */
export async function closeDatabase(): Promise<void> {
  if (!cachedDbPromise) return;
  try {
    const db = await cachedDbPromise;
    db.close();
  } finally {
    cachedDbPromise = null;
  }
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(
        new SahifeError({
          code: 'STORAGE_ERROR',
          userMessage: 'Yerel veritabanı okuma/yazma işlemi başarısız oldu.',
          cause: req.error,
        }),
      );
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(
        new SahifeError({
          code: 'STORAGE_ERROR',
          userMessage: 'Yerel veritabanı işlemi tamamlanamadı.',
          cause: tx.error,
        }),
      );
    tx.onabort = () =>
      reject(
        new SahifeError({
          code: 'STORAGE_ERROR',
          userMessage: 'Yerel veritabanı işlemi yarıda kesildi; değişiklikler geri alındı.',
          cause: tx.error,
        }),
      );
  });
}

function isValidProjectRecord(value: unknown): value is BookProject {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<BookProject>;
  return (
    typeof p.id === 'string' &&
    p.id.trim().length > 0 &&
    typeof p.title === 'string' &&
    typeof p.createdAt === 'number' &&
    typeof p.updatedAt === 'number'
  );
}

function isValidPageRecord(value: unknown): value is BookPage {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<BookPage>;
  return (
    typeof p.id === 'string' &&
    p.id.trim().length > 0 &&
    typeof p.projectId === 'string' &&
    p.projectId.trim().length > 0 &&
    typeof p.order === 'number' &&
    Number.isFinite(p.order) &&
    Array.isArray(p.blocks)
  );
}

export function getActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function setActiveProjectId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_PROJECT_KEY, id);
  } catch {
    // Depolama kotası veya gizli sekme kısıtı durumunda sessizce atla
  }
}

export async function listProjects(): Promise<BookProject[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const store = tx.objectStore(STORE_PROJECTS);
  const raw = await reqToPromise<unknown[]>(store.getAll());
  await txDone(tx);
  // Bozuk tek bir kayıt tüm kitaplığın açılmasını engellemesin.
  return raw.filter(isValidProjectRecord).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveProject(project: BookProject): Promise<void> {
  if (!isValidProjectRecord(project)) {
    throw new SahifeError({
      code: 'VALIDATION_ERROR',
      userMessage: 'Geçersiz kitap kaydı veritabanına yazılamadı.',
    });
  }
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROJECTS, 'readwrite');
  tx.objectStore(STORE_PROJECTS).put(project);
  await txDone(tx);
}

/**
 * Tek atomik `readwrite` işlemi içinde kitabı ve ona bağlı tüm sayfaları siler.
 * Okuma ve silme aynı transaction içinde yapıldığı için yarış durumu oluşmaz.
 */
export async function deleteProject(projectId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_PROJECTS, STORE_PAGES], 'readwrite');
  tx.objectStore(STORE_PROJECTS).delete(projectId);
  const pageIndex = tx.objectStore(STORE_PAGES).index('by_project');

  await new Promise<void>((resolve, reject) => {
    const req = pageIndex.openCursor(IDBKeyRange.only(projectId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      cursor.delete();
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  await txDone(tx);
}

export async function listPagesForProject(projectId: string): Promise<BookPage[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readonly');
  const index = tx.objectStore(STORE_PAGES).index('by_project');
  const raw = await reqToPromise<unknown[]>(index.getAll(projectId));
  await txDone(tx);
  // Beklenmeyen kapanma sonrası askıda kalmış 'processing' / 'queued' durumlarını normalize et
  return raw
    .filter(isValidPageRecord)
    .map((p) =>
      p.status === 'processing' || p.status === 'queued'
        ? { ...p, status: 'idle' as const, translating: false }
        : { ...p, translating: false },
    )
    .sort((a, b) => a.order - b.order);
}

export async function savePage(page: BookPage): Promise<void> {
  if (!isValidPageRecord(page)) {
    throw new SahifeError({
      code: 'VALIDATION_ERROR',
      userMessage: 'Geçersiz sayfa kaydı veritabanına yazılamadı.',
    });
  }
  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readwrite');
  tx.objectStore(STORE_PAGES).put(page);
  await txDone(tx);
}

export async function savePagesBatch(pages: BookPage[]): Promise<void> {
  if (pages.length === 0) return;
  for (const page of pages) {
    if (!isValidPageRecord(page)) {
      throw new SahifeError({
        code: 'VALIDATION_ERROR',
        userMessage: 'Toplu kayıtta geçersiz sayfa tespit edildi; işlem iptal edildi.',
      });
    }
  }
  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readwrite');
  const store = tx.objectStore(STORE_PAGES);
  for (const page of pages) {
    store.put(page);
  }
  await txDone(tx);
}

export async function deletePageById(pageId: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readwrite');
  tx.objectStore(STORE_PAGES).delete(pageId);
  await txDone(tx);
}

/**
 * Tek atomik `readwrite` işlemi içinde birden fazla kitabı ve bağlı tüm sayfalarını siler.
 * İşlem yarıda kesilirse IndexedDB tüm silme işlemini otomatik geri alır.
 */
export async function deleteProjectsBatch(projectIds: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(projectIds.filter((id) => id.trim().length > 0)));
  if (uniqueIds.length === 0) return;

  const db = await openDatabase();
  const tx = db.transaction([STORE_PROJECTS, STORE_PAGES], 'readwrite');
  const projectStore = tx.objectStore(STORE_PROJECTS);
  const pageIndex = tx.objectStore(STORE_PAGES).index('by_project');

  for (const projectId of uniqueIds) {
    projectStore.delete(projectId);
    await new Promise<void>((resolve, reject) => {
      const req = pageIndex.openCursor(IDBKeyRange.only(projectId));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        cursor.delete();
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  await txDone(tx);
}

/**
 * Tek atomik `readwrite` işlemi içinde birden fazla sayfayı siler ve
 * belirtilen `projectId` için kalan sayfaların sırasını tek transaction içinde günceller.
 */
export async function deletePagesBatch(
  pageIds: string[],
  reorderedRemaining: BookPage[] = [],
): Promise<void> {
  const uniqueIds = Array.from(new Set(pageIds.filter((id) => id.trim().length > 0)));
  if (uniqueIds.length === 0 && reorderedRemaining.length === 0) return;

  for (const page of reorderedRemaining) {
    if (!isValidPageRecord(page)) {
      throw new SahifeError({
        code: 'VALIDATION_ERROR',
        userMessage: 'Güncellenecek sayfa listesinde bozuk kayıt tespit edildi; silme işlemi durduruldu.',
      });
    }
  }

  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readwrite');
  const store = tx.objectStore(STORE_PAGES);

  for (const pageId of uniqueIds) {
    store.delete(pageId);
  }
  for (const page of reorderedRemaining) {
    store.put(page);
  }

  await txDone(tx);
}

/**
 * Tek atomik `readwrite` işlemi içinde tek bir sayfayı siler ve kalan sayfa sırasını günceller.
 */
export async function deletePageAndReorder(
  pageId: string,
  reorderedRemaining: BookPage[],
): Promise<void> {
  await deletePagesBatch([pageId], reorderedRemaining);
}

export async function getProjectPageCount(projectId: string): Promise<number> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readonly');
  const index = tx.objectStore(STORE_PAGES).index('by_project');
  const count = await reqToPromise<number>(index.count(projectId));
  await txDone(tx);
  return count;
}

export interface ProjectDbSummary {
  pageCount: number;
  doneCount: number;
  errorCount: number;
  firstThumbnail?: Blob;
}

/**
 * Tüm sayfa Blob'larını belleğe doldurmadan IndexedDB cursor ile proje özetini çıkarır.
 * Yalnızca en düşük `order` değerine sahip sayfanın küçük resmini tutar.
 */
export async function getProjectSummaryFromDb(
  projectId: string,
): Promise<ProjectDbSummary> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readonly');
  const index = tx.objectStore(STORE_PAGES).index('by_project');

  let pageCount = 0;
  let doneCount = 0;
  let errorCount = 0;
  let minOrder = Number.POSITIVE_INFINITY;
  let firstThumbnail: Blob | undefined;

  await new Promise<void>((resolve, reject) => {
    const req = index.openCursor(IDBKeyRange.only(projectId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve();
        return;
      }
      if (isValidPageRecord(cursor.value)) {
        const p = cursor.value;
        pageCount += 1;
        if (p.status === 'done') doneCount += 1;
        if (p.status === 'error') errorCount += 1;
        if (p.order < minOrder) {
          minOrder = p.order;
          firstThumbnail = p.thumbnailBlob;
        }
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });

  await txDone(tx);
  return { pageCount, doneCount, errorCount, firstThumbnail };
}

/**
 * Yalnızca belirtilen kimliklere (görünür pencereye) ait sayfaları IndexedDB'den okur.
 */
export async function getPagesByIds(pageIds: string[]): Promise<BookPage[]> {
  if (pageIds.length === 0) return [];
  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readonly');
  const store = tx.objectStore(STORE_PAGES);
  const results = await Promise.all(
    pageIds.map((id) => reqToPromise<unknown>(store.get(id))),
  );
  await txDone(tx);
  return results
    .filter(isValidPageRecord)
    .sort((a, b) => a.order - b.order);
}

export interface StorageBackupSnapshot {
  schema: 'sahife-storage-backup-v1';
  createdAt: string;
  dbVersion: number;
  checksum: string;
  projects: BookProject[];
  pages: BookPage[];
}

/**
 * Tarayıcı ve Node test ortamlarında deterministik bütünlük özeti (FNV-1a 32-bit hex) üretir.
 * Gerçek dosyalarda bozulma veya eksik kayıt tespitini sıfır bağımlılıkla sağlar.
 */
export function computeSnapshotChecksum(
  projects: ReadonlyArray<{ id: string; updatedAt: number; title: string }>,
  pages: ReadonlyArray<{ id: string; projectId: string; order: number; blocks: unknown[] }>,
): string {
  const canonical = JSON.stringify({
    p: [...projects]
      .map((p) => [p.id, p.title, p.updatedAt])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    g: [...pages]
      .map((g) => [g.id, g.projectId, g.order, g.blocks.length])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
  });
  let hash = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function verifySnapshotIntegrity(
  snapshot: unknown,
): { ok: true; projectCount: number; pageCount: number } | { ok: false; reason: string } {
  if (!snapshot || typeof snapshot !== 'object') {
    return { ok: false, reason: 'Yedek verisi geçerli bir nesne değil.' };
  }
  const s = snapshot as Partial<StorageBackupSnapshot>;
  if (s.schema !== 'sahife-storage-backup-v1') {
    return { ok: false, reason: 'Desteklenmeyen yedek şeması.' };
  }
  if (!Array.isArray(s.projects) || !Array.isArray(s.pages)) {
    return { ok: false, reason: 'Yedekteki kitap veya sayfa dizisi eksik.' };
  }
  if (!s.projects.every(isValidProjectRecord)) {
    return { ok: false, reason: 'Yedekte bozuk kitap kaydı tespit edildi.' };
  }
  if (!s.pages.every(isValidPageRecord)) {
    return { ok: false, reason: 'Yedekte bozuk sayfa kaydı tespit edildi.' };
  }
  const projectIds = new Set<string>();
  for (const proj of s.projects) {
    if (projectIds.has(proj.id)) {
      return { ok: false, reason: `Yedekte yinelenen kitap kimliği tespit edildi: ${proj.id}` };
    }
    projectIds.add(proj.id);
  }
  const pageIds = new Set<string>();
  for (const page of s.pages) {
    if (pageIds.has(page.id)) {
      return { ok: false, reason: `Yedekte yinelenen sayfa kimliği tespit edildi: ${page.id}` };
    }
    pageIds.add(page.id);
    if (!projectIds.has(page.projectId)) {
      return {
        ok: false,
        reason: `Yedekte bağlı kitabı bulunmayan yetim sayfa tespit edildi: ${page.id}`,
      };
    }
  }
  const expectedChecksum = computeSnapshotChecksum(s.projects, s.pages);
  if (typeof s.checksum !== 'string' || s.checksum !== expectedChecksum) {
    return { ok: false, reason: 'Yedek bütünlük doğrulaması (checksum) başarısız oldu.' };
  }
  return { ok: true, projectCount: s.projects.length, pageCount: s.pages.length };
}

export interface LibraryRawExport {
  dbVersion: number;
  projects: BookProject[];
  pages: BookPage[];
  skippedCorruptProjects: number;
  skippedCorruptPages: number;
}

/**
 * Tek tutarlı `readonly` transaction içinde tüm kitap ve sayfaları okur.
 * Bozuk kayıtları sessizce gizlemek yerine sayılarını raporlar.
 */
export async function exportAllLibraryRecords(): Promise<LibraryRawExport> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_PROJECTS, STORE_PAGES], 'readonly');
  const rawProjects = await reqToPromise<unknown[]>(tx.objectStore(STORE_PROJECTS).getAll());
  const rawPages = await reqToPromise<unknown[]>(tx.objectStore(STORE_PAGES).getAll());
  await txDone(tx);

  const projects = rawProjects.filter(isValidProjectRecord);
  const pages = rawPages.filter(isValidPageRecord);

  return {
    dbVersion: DB_VERSION,
    projects,
    pages,
    skippedCorruptProjects: rawProjects.length - projects.length,
    skippedCorruptPages: rawPages.length - pages.length,
  };
}

export interface StorageHealthReport {
  ok: boolean;
  dbVersion: number;
  projectCount: number;
  pageCount: number;
  corruptProjectRecords: number;
  corruptPageRecords: number;
  orphanPages: number;
  emptyImagePages: number;
  missingOcrImagePages: number;
  duplicateOrderProjects: number;
  estimatedImageBytes: number;
  storageUsageBytes?: number;
  storageQuotaBytes?: number;
  issues: string[];
}

/**
 * Kullanıcı verilerini değiştirmeden veya silmeden salt okunur yerel veritabanı
 * bütünlük taraması yapar.
 */
export async function inspectStorageHealth(): Promise<StorageHealthReport> {
  const raw = await exportAllLibraryRecords();
  const projectIds = new Set(raw.projects.map((p) => p.id));

  let orphanPages = 0;
  let emptyImagePages = 0;
  let missingOcrImagePages = 0;
  let estimatedImageBytes = 0;
  const orderMap = new Map<string, Set<number>>();
  const duplicateOrderProjectIds = new Set<string>();

  for (const proj of raw.projects) {
    if (proj.coverBlob instanceof Blob) {
      estimatedImageBytes += proj.coverBlob.size;
    }
  }

  for (const page of raw.pages) {
    if (!projectIds.has(page.projectId)) {
      orphanPages += 1;
    }
    if (!(page.imageBlob instanceof Blob) || page.imageBlob.size === 0) {
      emptyImagePages += 1;
    } else {
      estimatedImageBytes += page.imageBlob.size;
    }
    if (!(page.ocrImageBlob instanceof Blob) || page.ocrImageBlob.size === 0) {
      missingOcrImagePages += 1;
    } else if (page.ocrImageBlob !== page.imageBlob) {
      estimatedImageBytes += page.ocrImageBlob.size;
    }
    if (page.thumbnailBlob instanceof Blob && page.thumbnailBlob !== page.imageBlob) {
      estimatedImageBytes += page.thumbnailBlob.size;
    }
    if (page.rawImageBlob instanceof Blob) {
      estimatedImageBytes += page.rawImageBlob.size;
    }

    let seenOrders = orderMap.get(page.projectId);
    if (!seenOrders) {
      seenOrders = new Set<number>();
      orderMap.set(page.projectId, seenOrders);
    }
    if (seenOrders.has(page.order)) {
      duplicateOrderProjectIds.add(page.projectId);
    } else {
      seenOrders.add(page.order);
    }
  }

  let storageUsageBytes: number | undefined;
  let storageQuotaBytes: number | undefined;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      storageUsageBytes = typeof est.usage === 'number' ? est.usage : undefined;
      storageQuotaBytes = typeof est.quota === 'number' ? est.quota : undefined;
    }
  } catch {
    // Kota API'si desteklenmiyorsa sessizce atla
  }

  const issues: string[] = [];
  if (raw.skippedCorruptProjects > 0) {
    issues.push(`${raw.skippedCorruptProjects} bozuk kitap kaydı tespit edildi.`);
  }
  if (raw.skippedCorruptPages > 0) {
    issues.push(`${raw.skippedCorruptPages} bozuk sayfa kaydı tespit edildi.`);
  }
  if (orphanPages > 0) {
    issues.push(`${orphanPages} sayfanın bağlı olduğu kitap bulunamadı.`);
  }
  if (emptyImagePages > 0) {
    issues.push(`${emptyImagePages} sayfanın görsel verisi eksik veya boş.`);
  }
  if (missingOcrImagePages > 0) {
    issues.push(`${missingOcrImagePages} sayfada ayrı OCR görseli bulunmuyor.`);
  }
  if (duplicateOrderProjectIds.size > 0) {
    issues.push(`${duplicateOrderProjectIds.size} kitapta çakışan sayfa sıra numarası var.`);
  }

  return {
    ok:
      raw.skippedCorruptProjects === 0 &&
      raw.skippedCorruptPages === 0 &&
      orphanPages === 0 &&
      emptyImagePages === 0,
    dbVersion: raw.dbVersion,
    projectCount: raw.projects.length,
    pageCount: raw.pages.length,
    corruptProjectRecords: raw.skippedCorruptProjects,
    corruptPageRecords: raw.skippedCorruptPages,
    orphanPages,
    emptyImagePages,
    missingOcrImagePages,
    duplicateOrderProjects: duplicateOrderProjectIds.size,
    estimatedImageBytes,
    storageUsageBytes,
    storageQuotaBytes,
    issues,
  };
}

export async function exportStorageSnapshot(): Promise<StorageBackupSnapshot> {
  const { dbVersion, projects, pages } = await exportAllLibraryRecords();

  return {
    schema: 'sahife-storage-backup-v1',
    createdAt: new Date().toISOString(),
    dbVersion,
    checksum: computeSnapshotChecksum(projects, pages),
    projects,
    pages,
  };
}

/**
 * Yalnızca bütünlük doğrulamasından geçen yedeği tek atomik transaction içinde geri yükler.
 * Mevcut verileri silmez (`put` ile birleştirerek/güncelleyerek yazar); hata halinde geri alınır.
 */
export async function restoreStorageSnapshot(
  snapshot: StorageBackupSnapshot,
): Promise<{ projectCount: number; pageCount: number }> {
  const check = verifySnapshotIntegrity(snapshot);
  if (!check.ok) {
    throw new SahifeError({
      code: 'CHECKSUM_MISMATCH',
      userMessage: check.reason,
    });
  }
  const db = await openDatabase();
  const tx = db.transaction([STORE_PROJECTS, STORE_PAGES], 'readwrite');
  const projectStore = tx.objectStore(STORE_PROJECTS);
  const pageStore = tx.objectStore(STORE_PAGES);

  for (const project of snapshot.projects) {
    projectStore.put(project);
  }
  for (const page of snapshot.pages) {
    pageStore.put(page);
  }
  await txDone(tx);
  return { projectCount: check.projectCount, pageCount: check.pageCount };
}

/**
 * Doğrulanmış kitap ve sayfa kayıtlarını tek atomik transaction içinde yazar.
 * `mode: 'merge'` mevcut verileri silmeden günceller; `mode: 'replace'` işleminde
 * yazma öncesi kayıtlar başarısızlık halinde otomatik olarak geri döndürülür.
 */
export async function applyValidatedRestoreAtomic(
  projects: BookProject[],
  pages: BookPage[],
  mode: 'merge' | 'replace',
  previousSnapshot?: { projects: BookProject[]; pages: BookPage[] },
): Promise<{ projectCount: number; pageCount: number; rolledBack: boolean }> {
  if (!projects.every(isValidProjectRecord) || !pages.every(isValidPageRecord)) {
    throw new SahifeError({
      code: 'CORRUPT_DATA',
      userMessage: 'Geri yüklenecek kayıtlarda geçersiz kitap veya sayfa tespit edildi.',
    });
  }

  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_PROJECTS, STORE_PAGES], 'readwrite');
    const projectStore = tx.objectStore(STORE_PROJECTS);
    const pageStore = tx.objectStore(STORE_PAGES);

    if (mode === 'replace') {
      projectStore.clear();
      pageStore.clear();
    }
    for (const project of projects) {
      projectStore.put(project);
    }
    for (const page of pages) {
      pageStore.put(page);
    }
    await txDone(tx);

    // Geri yükleme sonrası kayıt sayısını salt okunur doğrula
    const verifyTx = db.transaction([STORE_PROJECTS, STORE_PAGES], 'readonly');
    const writtenProjects = await reqToPromise<number>(verifyTx.objectStore(STORE_PROJECTS).count());
    const writtenPages = await reqToPromise<number>(verifyTx.objectStore(STORE_PAGES).count());
    await txDone(verifyTx);

    if (writtenProjects < projects.length || writtenPages < pages.length) {
      throw new SahifeError({
        code: 'STORAGE_ERROR',
        userMessage: 'Geri yükleme sonrası kayıt doğrulaması eksik sonuç verdi.',
      });
    }

    return {
      projectCount: projects.length,
      pageCount: pages.length,
      rolledBack: false,
    };
  } catch (err) {
    let rolledBack = false;
    if (previousSnapshot) {
      try {
        const rbTx = db.transaction([STORE_PROJECTS, STORE_PAGES], 'readwrite');
        const pStore = rbTx.objectStore(STORE_PROJECTS);
        const gStore = rbTx.objectStore(STORE_PAGES);
        pStore.clear();
        gStore.clear();
        for (const proj of previousSnapshot.projects) pStore.put(proj);
        for (const page of previousSnapshot.pages) gStore.put(page);
        await txDone(rbTx);
        rolledBack = true;
      } catch {
        rolledBack = false;
      }
    }
    throw new SahifeError({
      code: 'STORAGE_ERROR',
      userMessage: rolledBack
        ? 'Geri yükleme başarısız oldu; önceki kitaplığınız güvenle geri döndürüldü.'
        : 'Geri yükleme tamamlanamadı; mevcut veriler korunmaya çalışıldı.',
      cause: err,
      details: { rolledBack },
    });
  }
}

export function getCurrentDbVersion(): number {
  return DB_VERSION;
}
