import type { BookPage, BookProject } from '../types';

const DB_NAME = 'sahife_db_v1';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_PAGES = 'pages';
const ACTIVE_PROJECT_KEY = 'sahife_active_project_id';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PAGES)) {
        const pageStore = db.createObjectStore(STORE_PAGES, { keyPath: 'id' });
        pageStore.createIndex('by_project', 'projectId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB açılamadı.'));
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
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
    // ignore storage errors
  }
}

export async function listProjects(): Promise<BookProject[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const store = tx.objectStore(STORE_PROJECTS);
  const all = await reqToPromise<BookProject[]>(store.getAll());
  await txDone(tx);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveProject(project: BookProject): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PROJECTS, 'readwrite');
  tx.objectStore(STORE_PROJECTS).put(project);
  await txDone(tx);
}

export async function deleteProject(projectId: string): Promise<void> {
  const db = await openDatabase();
  const pages = await listPagesForProject(projectId);
  const tx = db.transaction([STORE_PROJECTS, STORE_PAGES], 'readwrite');
  tx.objectStore(STORE_PROJECTS).delete(projectId);
  const pageStore = tx.objectStore(STORE_PAGES);
  for (const page of pages) {
    pageStore.delete(page.id);
  }
  await txDone(tx);
}

export async function listPagesForProject(projectId: string): Promise<BookPage[]> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readonly');
  const index = tx.objectStore(STORE_PAGES).index('by_project');
  const pages = await reqToPromise<BookPage[]>(index.getAll(projectId));
  await txDone(tx);
  // Normalize any stuck 'processing' / 'queued' state after unexpected page reload
  return pages
    .map((p) =>
      p.status === 'processing' || p.status === 'queued'
        ? { ...p, status: 'idle' as const, translating: false }
        : { ...p, translating: false },
    )
    .sort((a, b) => a.order - b.order);
}

export async function savePage(page: BookPage): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_PAGES, 'readwrite');
  tx.objectStore(STORE_PAGES).put(page);
  await txDone(tx);
}

export async function savePagesBatch(pages: BookPage[]): Promise<void> {
  if (pages.length === 0) return;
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
      const p = cursor.value as BookPage;
      pageCount += 1;
      if (p.status === 'done') doneCount += 1;
      if (p.status === 'error') errorCount += 1;
      if (p.order < minOrder) {
        minOrder = p.order;
        firstThumbnail = p.thumbnailBlob;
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
    pageIds.map((id) => reqToPromise<BookPage | undefined>(store.get(id))),
  );
  await txDone(tx);
  return results
    .filter((p): p is BookPage => p !== undefined)
    .sort((a, b) => a.order - b.order);
}
