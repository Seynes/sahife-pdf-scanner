import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Camera,
  Check,
  Download,
  FileUp,
  Globe,
  Home,
  Languages,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import type { CameraCapturePayload } from './components/CameraModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import {
  HomeDashboard,
  type NewProjectOptions,
  type ProjectSummary,
} from './components/HomeDashboard';
import { PageGrid } from './components/PageGrid';
import { ToastBanner, type ToastMessage } from './components/ToastBanner';
import { parseSahifeLibraryJson } from './lib/adabKitaplikAdapter';

const CameraModal = lazy(() =>
  import('./components/CameraModal').then((m) => ({ default: m.CameraModal })),
);
const CornerAdjustModal = lazy(() =>
  import('./components/CornerAdjustModal').then((m) => ({
    default: m.CornerAdjustModal,
  })),
);
const ExportModal = lazy(() =>
  import('./components/ExportModal').then((m) => ({ default: m.ExportModal })),
);
const ProjectsModal = lazy(() =>
  import('./components/ProjectsModal').then((m) => ({ default: m.ProjectsModal })),
);
const SideBySideEditor = lazy(() =>
  import('./components/SideBySideEditor').then((m) => ({
    default: m.SideBySideEditor,
  })),
);
const SettingsHelpModal = lazy(() =>
  import('./components/SettingsHelpModal').then((m) => ({
    default: m.SettingsHelpModal,
  })),
);
const OnboardingModal = lazy(() =>
  import('./components/OnboardingModal').then((m) => ({
    default: m.OnboardingModal,
  })),
);
import { processImageBlob } from './lib/imageUtils';
import {
  convertAdabBookToBookPages,
  formatImportErrorMessage,
  resolveImportedProjectId,
  resolveImportFileKind,
} from './lib/importUtils';
import { ArrowLeftRight } from 'lucide-react';
import {
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  getLanguageMeta,
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
} from './lib/languages';
import {
  hasCompletedOnboarding,
  setOnboardingCompleted,
} from './lib/i18n';
import { useI18n } from './lib/i18nContext';
import {
  runParallelOcrQueue,
  runParallelTranslationQueue,
} from './lib/ocrQueue';
import { rotateBookPageAllLayers } from './lib/pageRotationSync';
import {
  clearOcrCheckpoint,
  loadOcrCheckpoint,
  saveOcrCheckpoint,
  summarizePagesFast,
  type OcrQueueCheckpoint,
} from './lib/perfUtils';
import {
  deletePageAndReorder,
  deletePagesBatch,
  deleteProject,
  deleteProjectsBatch,
  getActiveProjectId,
  getProjectSummaryFromDb,
  listPagesForProject,
  listProjects,
  savePage,
  savePagesBatch,
  saveProject,
  setActiveProjectId,
} from './lib/storage';
import {
  applyVisualPresetToBlob,
  type VisualFilterOptions,
} from './lib/visualFilters';
import type {
  AppView,
  BookPage,
  BookProject,
  OcrBlock,
  OcrMode,
  QuadPoints,
} from './types';

// Keep src/types.ts AppView ('pages' | 'editor') untouched; add 'home' locally for navigation.
type NavSection = 'home' | AppView;

function createId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function summarizePages(pageList: BookPage[]): ProjectSummary {
  return summarizePagesFast(pageList);
}

export default function App() {
  const { t, formatNumber } = useI18n();
  const [projects, setProjects] = useState<BookProject[]>([]);
  const [activeProject, setActiveProject] = useState<BookProject | null>(null);
  const [projectSummaries, setProjectSummaries] = useState<Record<string, ProjectSummary>>({});
  const [pageCounts, setPageCounts] = useState<Record<string, number>>({});
  const [pages, setPages] = useState<BookPage[]>([]);
  const [isInitializing, setIsInitializing] = useState(true);

  const [nav, setNav] = useState<NavSection>('home');
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'saved' | 'saving'>('saved');

  // Toast notifications
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const notify = useCallback((tone: ToastMessage['tone'], text: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), tone, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Modals & File Inputs
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraMode, setCameraMode] = useState<'continuous' | 'retake'>('continuous');
  const [retakeTargetId, setRetakeTargetId] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [editorAdjustPageId, setEditorAdjustPageId] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    action: () => Promise<void>;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  // Import & Processing States
  const [ocrMode, setOcrMode] = useState<OcrMode>('standard');
  const [sourceLang, setSourceLang] = useState<SupportedLanguage>(DEFAULT_SOURCE_LANG);
  const [targetLang, setTargetLang] = useState<SupportedLanguage>(DEFAULT_TARGET_LANG);
  const [otaTranscription, setOtaTranscription] = useState<boolean>(true);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [isBatchOcrRunning, setIsBatchOcrRunning] = useState(false);
  const [isBatchTranslating, setIsBatchTranslating] = useState(false);
  const [pendingOcrResume, setPendingOcrResume] = useState<OcrQueueCheckpoint | null>(
    null,
  );

  const ocrAbortRef = useRef<AbortController | null>(null);
  const pagesRef = useRef<BookPage[]>([]);
  pagesRef.current = pages;

  const activeProjectRef = useRef<BookProject | null>(null);
  activeProjectRef.current = activeProject;

  const syncSummaryForProject = useCallback((projectId: string, pageList: BookPage[]) => {
    const summary = summarizePages(pageList);
    setProjectSummaries((prev) => ({ ...prev, [projectId]: summary }));
    setPageCounts((prev) => ({ ...prev, [projectId]: summary.pageCount }));
  }, []);

  const refreshProjectSummaries = useCallback(async (projList: BookProject[]) => {
    const entries = await Promise.all(
      projList.map(async (p) => ({
        id: p.id,
        summary: await getProjectSummaryFromDb(p.id),
      })),
    );
    const summaries: Record<string, ProjectSummary> = {};
    const counts: Record<string, number> = {};
    for (const entry of entries) {
      summaries[entry.id] = entry.summary;
      counts[entry.id] = entry.summary.pageCount;
    }
    setProjectSummaries(summaries);
    setPageCounts(counts);
  }, []);

  const loadProjectData = useCallback(
    async (project: BookProject, targetNav: NavSection = 'pages') => {
      setActiveProject(project);
      setActiveProjectId(project.id);
      if (project.defaultOcrMode === 'standard' || project.defaultOcrMode === 'manuscript') {
        setOcrMode(project.defaultOcrMode);
      }
      if (
        project.defaultSourceLang &&
        SUPPORTED_LANGUAGES.some((l) => l.code === project.defaultSourceLang)
      ) {
        setSourceLang(project.defaultSourceLang as SupportedLanguage);
      }
      if (
        project.defaultTargetLang &&
        SUPPORTED_LANGUAGES.some((l) => l.code === project.defaultTargetLang)
      ) {
        setTargetLang(project.defaultTargetLang as SupportedLanguage);
      }
      const loadedPages = await listPagesForProject(project.id);
      setPages(loadedPages);
      setSelectedPageId(loadedPages[0]?.id ?? null);
      syncSummaryForProject(project.id, loadedPages);
      const savedCkpt = loadOcrCheckpoint(project.id);
      if (savedCkpt) {
        const validIds = new Set(
          loadedPages.filter((p) => p.status !== 'done').map((p) => p.id),
        );
        const stillPending = savedCkpt.remainingPageIds.filter((id) =>
          validIds.has(id),
        );
        if (stillPending.length > 0) {
          setPendingOcrResume({ ...savedCkpt, remainingPageIds: stillPending });
        } else {
          clearOcrCheckpoint();
          setPendingOcrResume(null);
        }
      } else {
        setPendingOcrResume(null);
      }
      setNav(targetNav);
    },
    [syncSummaryForProject],
  );

  // Initial load from IndexedDB
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        let existing = await listProjects();
        if (existing.length === 0) {
          const initial: BookProject = {
            id: createId('book'),
            title: 'Yeni Kitap',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          await saveProject(initial);
          existing = [initial];
        }

        if (cancelled) return;
        setProjects(existing);
        await refreshProjectSummaries(existing);

        const savedActiveId = getActiveProjectId();
        const target =
          existing.find((p) => p.id === savedActiveId) ?? existing[0];
        await loadProjectData(target, 'home');
        if (!hasCompletedOnboarding() && existing.length <= 1) {
          const initialPages = await listPagesForProject(target.id);
          if (!cancelled && initialPages.length === 0) {
            setOnboardingOpen(true);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setGlobalError(
            err instanceof Error ? err.message : 'Yerel depolama yüklenemedi.',
          );
        }
      } finally {
        if (!cancelled) setIsInitializing(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [loadProjectData, refreshProjectSummaries]);

  const touchActiveProject = useCallback(async () => {
    const proj = activeProjectRef.current;
    if (!proj) return;
    const updated: BookProject = { ...proj, updatedAt: Date.now() };
    setActiveProject(updated);
    setProjects((prev) =>
      prev.map((p) => (p.id === updated.id ? updated : p)),
    );
    await saveProject(updated);
  }, []);

  const handleRenameProjectById = useCallback(
    async (projectId: string, newTitle: string) => {
      const trimmed = newTitle.trim();
      if (!trimmed) return;
      setSaveState('saving');
      const now = Date.now();
      let updatedProj: BookProject | null = null;
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== projectId) return p;
          updatedProj = { ...p, title: trimmed, updatedAt: now };
          return updatedProj;
        }),
      );
      if (activeProjectRef.current?.id === projectId) {
        const nextActive: BookProject = {
          ...activeProjectRef.current,
          title: trimmed,
          updatedAt: now,
        };
        setActiveProject(nextActive);
        updatedProj = nextActive;
      }
      if (updatedProj) {
        await saveProject(updatedProj);
      }
      setSaveState('saved');
    },
    [],
  );

  const handleUpdateProjectMeta = useCallback(
    async (projectId: string, patch: { folder?: string; tags?: string[] }) => {
      const existing =
        activeProjectRef.current?.id === projectId
          ? activeProjectRef.current
          : projects.find((p) => p.id === projectId);
      if (!existing) return;
      setSaveState('saving');
      const updated: BookProject = {
        ...existing,
        folder: patch.folder,
        tags: patch.tags,
        updatedAt: Date.now(),
      };
      setProjects((prev) => prev.map((p) => (p.id === projectId ? updated : p)));
      if (activeProjectRef.current?.id === projectId) {
        setActiveProject(updated);
      }
      await saveProject(updated);
      setSaveState('saved');
      notify('success', 'Klasör ve etiketler kaydedildi.');
    },
    [notify, projects],
  );

  const handleRenameProject = useCallback(async (newTitle: string) => {
    const proj = activeProjectRef.current;
    if (!proj) return;
    setSaveState('saving');
    const updated: BookProject = {
      ...proj,
      title: newTitle,
      updatedAt: Date.now(),
    };
    setActiveProject(updated);
    setProjects((prev) =>
      prev.map((p) => (p.id === updated.id ? updated : p)),
    );
    await saveProject(updated);
    setSaveState('saved');
  }, []);

  const handleCreateProject = useCallback(
    async (titleOrOptions: string | NewProjectOptions, targetNav: NavSection = 'pages') => {
      const opts: NewProjectOptions =
        typeof titleOrOptions === 'string'
          ? { title: titleOrOptions }
          : titleOrOptions;
      const trimmed = opts.title.trim() || 'Yeni Belge';
      const now = Date.now();
      const created: BookProject = {
        id: createId('book'),
        title: trimmed,
        createdAt: now,
        updatedAt: now,
        ...(opts.coverBlob ? { coverBlob: opts.coverBlob } : {}),
        ...(opts.defaultOcrMode ? { defaultOcrMode: opts.defaultOcrMode } : {}),
        ...(opts.defaultSourceLang ? { defaultSourceLang: opts.defaultSourceLang } : {}),
        ...(opts.defaultTargetLang ? { defaultTargetLang: opts.defaultTargetLang } : {}),
      };
      await saveProject(created);
      const nextList = [created, ...projects];
      setProjects(nextList);
      await refreshProjectSummaries(nextList);
      await loadProjectData(created, targetNav);
      notify('success', `"${trimmed}" belgesi oluşturuldu.`);
      if (opts.openUploadAfter === 'image') {
        window.setTimeout(() => imageInputRef.current?.click(), 120);
      } else if (opts.openUploadAfter === 'pdf') {
        window.setTimeout(() => pdfInputRef.current?.click(), 120);
      }
    },
    [loadProjectData, notify, projects, refreshProjectSummaries],
  );

  const executeDeleteProject = useCallback(
    async (id: string) => {
      if (projects.length <= 1) {
        notify('info', 'En az bir belge kalmalıdır.');
        return;
      }
      const deletedTitle = projects.find((p) => p.id === id)?.title ?? 'Belge';
      await deleteProject(id);
      const remaining = projects.filter((p) => p.id !== id);
      setProjects(remaining);
      setProjectSummaries((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setPageCounts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (activeProject?.id === id && remaining[0]) {
        await loadProjectData(remaining[0], nav);
      }
      notify('success', `"${deletedTitle}" silindi.`);
    },
    [activeProject?.id, loadProjectData, nav, notify, projects],
  );

  const handleDeleteProject = useCallback(
    (id: string) => {
      if (projects.length <= 1) {
        notify('info', 'En az bir belge kalmalıdır.');
        return;
      }
      const target = projects.find((p) => p.id === id);
      const count = pageCounts[id] ?? 0;
      setPendingConfirm({
        title: `"${target?.title ?? 'Belge'}" silinsin mi?`,
        description: `Bu kitap ve bağlı ${count} sayfa (görseller, OCR metinleri ve çeviriler dahil) bu cihazdan kalıcı olarak silinecek.`,
        confirmLabel: 'Kalıcı Olarak Sil',
        action: () => executeDeleteProject(id),
      });
    },
    [executeDeleteProject, notify, pageCounts, projects],
  );

  const executeBulkDeleteProjects = useCallback(
    async (toDelete: string[]) => {
      const deleteSet = new Set(toDelete);
      await deleteProjectsBatch(toDelete);
      const remaining = projects.filter((p) => !deleteSet.has(p.id));
      setProjects(remaining);
      setProjectSummaries((prev) => {
        const next = { ...prev };
        for (const id of toDelete) delete next[id];
        return next;
      });
      setPageCounts((prev) => {
        const next = { ...prev };
        for (const id of toDelete) delete next[id];
        return next;
      });
      if (activeProject && deleteSet.has(activeProject.id) && remaining[0]) {
        await loadProjectData(remaining[0], 'home');
      }
      notify('success', `${toDelete.length} belge silindi.`);
    },
    [activeProject, loadProjectData, notify, projects],
  );

  const handleBulkDeleteProjects = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const deletable = ids.filter((id) => projects.some((p) => p.id === id));
      if (deletable.length === 0) return;
      // Always keep at least one project
      const maxDeletable = Math.max(0, projects.length - 1);
      const toDelete = deletable.slice(0, maxDeletable);
      if (toDelete.length === 0) {
        notify('info', 'En az bir belge kalmalıdır.');
        return;
      }
      setPendingConfirm({
        title: `${toDelete.length} kitap silinsin mi?`,
        description:
          'Seçili kitaplar ve içerdikleri tüm sayfalar tek işlemde kalıcı olarak silinecek. Gerekirse önceden tam yedek alın.',
        confirmLabel: `${toDelete.length} Kitabı Sil`,
        action: () => executeBulkDeleteProjects(toDelete),
      });
    },
    [executeBulkDeleteProjects, notify, projects],
  );

  const handleOpenExportForProject = useCallback(
    async (projectId: string) => {
      if (activeProjectRef.current?.id !== projectId) {
        const found = projects.find((p) => p.id === projectId);
        if (!found) return;
        await loadProjectData(found, 'pages');
      }
      setExportOpen(true);
    },
    [loadProjectData, projects],
  );

  const appendNewPages = useCallback(
    async (
      items: Array<{
        imageBlob: Blob;
        ocrImageBlob?: Blob;
        thumbnailBlob: Blob;
        width: number;
        height: number;
        rawImageBlob?: Blob;
        corners?: QuadPoints;
        filterApplied?: boolean;
      }>,
    ): Promise<BookPage[]> => {
      const proj = activeProjectRef.current;
      if (!proj || items.length === 0) return [];

      setSaveState('saving');
      const startOrder = pagesRef.current.length;
      const now = Date.now();
      const createdPages: BookPage[] = items.map((item, idx) => ({
        id: createId('page'),
        projectId: proj.id,
        order: startOrder + idx,
        imageBlob: item.imageBlob,
        ocrImageBlob: item.ocrImageBlob ?? item.imageBlob,
        thumbnailBlob: item.thumbnailBlob,
        rawImageBlob: item.rawImageBlob,
        corners: item.corners,
        filterApplied: item.filterApplied ?? false,
        width: item.width,
        height: item.height,
        status: 'idle',
        retries: 0,
        blocks: [],
        createdAt: now,
        updatedAt: now,
      }));

      const nextPages = [...pagesRef.current, ...createdPages];
      pagesRef.current = nextPages;
      setPages(nextPages);
      if (!selectedPageId && createdPages[0]) {
        setSelectedPageId(createdPages[0].id);
      }
      await savePagesBatch(createdPages);
      syncSummaryForProject(proj.id, nextPages);
      await touchActiveProject();
      setSaveState('saved');
      return createdPages;
    },
    [selectedPageId, syncSummaryForProject, touchActiveProject],
  );

  const handleCameraCapture = useCallback(
    async (data: CameraCapturePayload): Promise<string | void> => {
      const replaceId =
        data.replacePageId ??
        (cameraMode === 'retake' && retakeTargetId ? retakeTargetId : undefined);

      if (replaceId) {
        const target = pagesRef.current.find((p) => p.id === replaceId);
        if (!target) return;
        setSaveState('saving');
        const updated: BookPage = {
          ...target,
          imageBlob: data.imageBlob,
          ocrImageBlob: data.ocrImageBlob ?? data.imageBlob,
          thumbnailBlob: data.thumbnailBlob,
          rawImageBlob: data.rawImageBlob ?? target.rawImageBlob,
          corners: data.corners,
          filterApplied: data.filterApplied ?? false,
          width: data.width,
          height: data.height,
          status: 'idle',
          error: undefined,
          blocks: [],
          detectedLanguage: undefined,
          updatedAt: Date.now(),
        };
        const nextPages = pagesRef.current.map((p) =>
          p.id === updated.id ? updated : p,
        );
        pagesRef.current = nextPages;
        setPages(nextPages);
        await savePage(updated);
        if (activeProjectRef.current) {
          syncSummaryForProject(activeProjectRef.current.id, nextPages);
        }
        await touchActiveProject();
        setSaveState('saved');
        if (cameraMode === 'retake') setRetakeTargetId(null);
        notify('success', 'Sayfa yeniden çekildi.');
        return updated.id;
      } else {
        const created = await appendNewPages([data]);
        if (created.length > 0 && nav === 'home') {
          setNav('pages');
        }
        notify('success', 'Yeni sayfa eklendi.');
        return created[0]?.id;
      }
    },
    [
      appendNewPages,
      cameraMode,
      nav,
      notify,
      retakeTargetId,
      syncSummaryForProject,
      touchActiveProject,
    ],
  );

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.currentTarget;
    const files = Array.from(inputEl.files ?? []);
    if (files.length === 0) {
      inputEl.value = '';
      return;
    }

    setGlobalError(null);
    const PDF_FLUSH_BATCH = 4;
    let totalAdded = 0;
    let pdfAdded = 0;
    let importedJsonProject: BookProject | null = null;
    const fileErrors: string[] = [];
    const collected: Array<{
      imageBlob: Blob;
      ocrImageBlob?: Blob;
      thumbnailBlob: Blob;
      width: number;
      height: number;
    }> = [];

    const ensureActiveProject = async (): Promise<BookProject> => {
      if (activeProjectRef.current) return activeProjectRef.current;
      const now = Date.now();
      const created: BookProject = {
        id: createId('book'),
        title: 'Yeni Kitap',
        createdAt: now,
        updatedAt: now,
      };
      await saveProject(created);
      activeProjectRef.current = created;
      setActiveProject(created);
      setActiveProjectId(created.id);
      setProjects((prev) => [created, ...prev]);
      return created;
    };

    const flushCollected = async () => {
      if (collected.length === 0) return;
      await ensureActiveProject();
      const batch = collected.splice(0, collected.length);
      const saved = await appendNewPages(batch);
      totalAdded += saved.length;
    };

    try {
      const resolvedFiles: Array<{
        file: File;
        displayName: string;
        kind: 'json' | 'pdf' | 'image';
      }> = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const displayName = file.name || `Dosya ${i + 1}`;
        if (file.size === 0) {
          fileErrors.push(
            `${displayName}: Dosya boş (0 bayt). Dosyanın cihaza indirildiğinden emin olun.`,
          );
          continue;
        }
        const kind = await resolveImportFileKind(file);
        if (kind === 'unsupported') {
          fileErrors.push(
            `${displayName}: Desteklenmeyen dosya türü (görsel, PDF veya .sahife.json seçin).`,
          );
          continue;
        }
        resolvedFiles.push({ file, displayName, kind });
      }

      // Çoklu seçimde görsel/PDF sayfaları önce mevcut/yeni belgeye işlenir;
      // ardından her .sahife.json paketi kendi bookId'si ile ayrı proje olarak açılır.
      const mediaFiles = resolvedFiles.filter((f) => f.kind !== 'json');
      const jsonFiles = resolvedFiles.filter((f) => f.kind === 'json');
      const usedJsonBookIds = new Set<string>();
      const importWarnings: string[] = [];

      for (let i = 0; i < mediaFiles.length; i++) {
        const { file, displayName, kind } = mediaFiles[i];
        try {
          if (kind === 'pdf') {
            setImportStatus(`PDF modülü hazırlanıyor: ${displayName}...`);
            const { renderPdfToPageImages } = await import('./lib/pdfImport');
            setImportStatus(`PDF okunuyor: ${displayName}...`);
            let renderedForFile = 0;
            await renderPdfToPageImages(
              file,
              (curr, total) => {
                setImportStatus(
                  `PDF aktarılıyor (${displayName}): Sayfa ${curr} / ${total}`,
                );
              },
              undefined,
              {
                skipCollect: true,
                onPageRendered: async (page) => {
                  renderedForFile++;
                  collected.push({ ...page, ocrImageBlob: page.imageBlob });
                  if (collected.length >= PDF_FLUSH_BATCH) {
                    await flushCollected();
                  }
                },
                onPageError: (_pageNum, message) => {
                  fileErrors.push(`${displayName} — ${message}`);
                },
              },
            );
            await flushCollected();
            pdfAdded += renderedForFile;
          } else {
            setImportStatus(`Fotoğraf hazırlanıyor (${i + 1} / ${mediaFiles.length})...`);
            const processed = await processImageBlob(file);
            collected.push({ ...processed, ocrImageBlob: processed.imageBlob });
            if (collected.length >= PDF_FLUSH_BATCH) {
              await flushCollected();
            }
          }
        } catch (fileErr) {
          fileErrors.push(formatImportErrorMessage(fileErr, displayName));
        }
      }

      await flushCollected();

      for (const { file, displayName } of jsonFiles) {
        try {
          setImportStatus(`Sahife paketi okunuyor: ${displayName}...`);
          const rawText = await file.text();
          const book = parseSahifeLibraryJson(rawText, {
            fallbackSource: displayName,
          });
          if (book.pages.length === 0) {
            throw new Error('Pakette içe aktarılacak sayfa bulunmuyor.');
          }
          const { projectId: targetProjectId, warning: idWarning } =
            resolveImportedProjectId(book.bookId, usedJsonBookIds);
          if (idWarning) {
            importWarnings.push(`${displayName}: ${idWarning}`);
          }
          for (const w of book.warnings) {
            importWarnings.push(`${displayName}: ${w}`);
          }

          const now = Date.now();
          const newProj: BookProject = {
            id: targetProjectId,
            title: book.title,
            createdAt: now,
            updatedAt: now,
          };
          const importedPages = convertAdabBookToBookPages(
            book,
            targetProjectId,
            0,
          );
          await saveProject(newProj);
          await savePagesBatch(importedPages);

          setProjects((prev) => [newProj, ...prev.filter((p) => p.id !== newProj.id)]);
          setActiveProject(newProj);
          activeProjectRef.current = newProj;
          setActiveProjectId(newProj.id);
          pagesRef.current = importedPages;
          setPages(importedPages);
          setSelectedPageId(importedPages[0]?.id ?? null);
          syncSummaryForProject(newProj.id, importedPages);
          importedJsonProject = newProj;
          totalAdded += importedPages.length;
        } catch (fileErr) {
          fileErrors.push(formatImportErrorMessage(fileErr, displayName));
        }
      }

      if (importedJsonProject) {
        setNav('editor');
        notify(
          'success',
          `"${importedJsonProject.title}" (${pagesRef.current.length} sayfa) içe aktarıldı.`,
        );
      } else if (totalAdded > 0) {
        if (nav === 'home') setNav('pages');
        if (pdfAdded > 0) {
          const modeLabel = ocrMode === 'manuscript' ? 'El Yazması' : 'Standart';
          notify(
            'success',
            `${totalAdded} sayfa eklendi. Çeviri için OCR (${modeLabel}) çalıştırabilirsiniz.`,
          );
        } else {
          notify('success', `${totalAdded} sayfa belgeye eklendi.`);
        }
      }

      if (fileErrors.length > 0) {
        const combined = fileErrors[0] + (fileErrors.length > 1 ? ` (+${fileErrors.length - 1} hata)` : '');
        setGlobalError(combined);
        notify('error', combined);
      } else if (importWarnings.length > 0) {
        const combined =
          importWarnings[0] +
          (importWarnings.length > 1 ? ` (+${importWarnings.length - 1} uyarı)` : '');
        setGlobalError(combined);
      } else if (totalAdded === 0) {
        const emptyMsg = 'İçe aktarılacak geçerli dosya veya sayfa bulunamadı.';
        setGlobalError(emptyMsg);
        notify('error', emptyMsg);
      }
    } catch (err) {
      const msg = formatImportErrorMessage(err);
      setGlobalError(msg);
      notify('error', msg);
    } finally {
      // Aynı dosyayı yeniden seçebilmek için input değerini okuma tamamlandıktan sonra sıfırla
      inputEl.value = '';
      setImportStatus(null);
    }
  };

  const handleMovePage = useCallback(
    async (fromIndex: number, toIndex: number) => {
      if (fromIndex === toIndex) return;
      setSaveState('saving');
      const next = [...pagesRef.current];
      const [moved] = next.splice(fromIndex, 1);
      if (!moved) return;
      next.splice(toIndex, 0, moved);
      const reindexed = next.map((p, idx) => ({ ...p, order: idx }));
      pagesRef.current = reindexed;
      setPages(reindexed);
      await savePagesBatch(reindexed);
      if (activeProjectRef.current) {
        syncSummaryForProject(activeProjectRef.current.id, reindexed);
      }
      await touchActiveProject();
      setSaveState('saved');
    },
    [syncSummaryForProject, touchActiveProject],
  );

  const handleRotatePage = useCallback(
    async (pageId: string) => {
      const target = pagesRef.current.find((p) => p.id === pageId);
      if (!target) return;
      setSaveState('saving');
      try {
        const updated = await rotateBookPageAllLayers(target, 90);
        const nextPages = pagesRef.current.map((p) =>
          p.id === pageId ? updated : p,
        );
        pagesRef.current = nextPages;
        setPages(nextPages);
        await savePage(updated);
        if (activeProjectRef.current) {
          syncSummaryForProject(activeProjectRef.current.id, nextPages);
        }
        await touchActiveProject();
        notify('success', 'Sayfa 90° döndürüldü.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sayfa döndürülemedi.';
        setGlobalError(msg);
        notify('error', msg);
      } finally {
        setSaveState('saved');
      }
    },
    [notify, syncSummaryForProject, touchActiveProject],
  );

  /**
   * Yalnızca ekran önizlemesini (`imageBlob`, `thumbnailBlob`) günceller.
   * `ocrImageBlob` KESİNLİKLE değiştirilmez — OCR her zaman filtresiz asıl görüntüyü okur.
   */
  const handleApplyVisualFilter = useCallback(
    async (pageId: string, options: VisualFilterOptions) => {
      const target = pagesRef.current.find((p) => p.id === pageId);
      if (!target) return;
      setSaveState('saving');
      try {
        const sourceUnfiltered = target.ocrImageBlob ?? target.imageBlob;
        const res = await applyVisualPresetToBlob(sourceUnfiltered, options);
        const updated: BookPage = {
          ...target,
          imageBlob: res.imageBlob,
          ocrImageBlob: sourceUnfiltered,
          thumbnailBlob: res.thumbnailBlob,
          filterApplied: res.filterApplied,
          width: res.width,
          height: res.height,
          updatedAt: Date.now(),
        };
        const nextPages = pagesRef.current.map((p) =>
          p.id === pageId ? updated : p,
        );
        pagesRef.current = nextPages;
        setPages(nextPages);
        await savePage(updated);
        if (activeProjectRef.current) {
          syncSummaryForProject(activeProjectRef.current.id, nextPages);
        }
        await touchActiveProject();
        notify(
          'success',
          res.filterApplied
            ? 'Görünüm filtresi uygulandı (OCR kopyası ham korundu).'
            : 'Sayfa filtresiz asıl görünüme döndürüldü.',
        );
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Görünüm filtresi uygulanamadı.';
        setGlobalError(msg);
        notify('error', msg);
      } finally {
        setSaveState('saved');
      }
    },
    [notify, syncSummaryForProject, touchActiveProject],
  );

  const handleApplyDewarpToPage = useCallback(
    async (
      pageId: string,
      result: { blob: Blob; width: number; height: number; applyToOcr: boolean },
    ) => {
      const target = pagesRef.current.find((p) => p.id === pageId);
      if (!target) return;
      setSaveState('saving');
      try {
        const processed = await processImageBlob(result.blob);
        const updated: BookPage = {
          ...target,
          imageBlob: processed.imageBlob,
          ocrImageBlob: result.applyToOcr
            ? processed.imageBlob
            : (target.ocrImageBlob ?? target.imageBlob),
          thumbnailBlob: processed.thumbnailBlob,
          width: processed.width,
          height: processed.height,
          updatedAt: Date.now(),
        };
        const nextPages = pagesRef.current.map((p) =>
          p.id === pageId ? updated : p,
        );
        pagesRef.current = nextPages;
        setPages(nextPages);
        await savePage(updated);
        if (activeProjectRef.current) {
          syncSummaryForProject(activeProjectRef.current.id, nextPages);
        }
        await touchActiveProject();
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Eğrilik düzeltme uygulanamadı.';
        setGlobalError(msg);
        notify('error', msg);
        throw err;
      } finally {
        setSaveState('saved');
      }
    },
    [notify, syncSummaryForProject, touchActiveProject],
  );

  const executeDeletePage = useCallback(
    async (pageId: string) => {
      const proj = activeProjectRef.current;
      if (!proj) return;
      setSaveState('saving');
      const remaining = pagesRef.current
        .filter((p) => p.id !== pageId)
        .map((p, idx) => ({ ...p, order: idx }));
      await deletePageAndReorder(pageId, remaining);
      pagesRef.current = remaining;
      setPages(remaining);
      syncSummaryForProject(proj.id, remaining);
      if (selectedPageId === pageId) {
        setSelectedPageId(remaining[0]?.id ?? null);
        if (remaining.length === 0 && nav === 'editor') setNav('pages');
      }
      await touchActiveProject();
      setSaveState('saved');
      notify('success', 'Sayfa silindi.');
    },
    [nav, notify, selectedPageId, syncSummaryForProject, touchActiveProject],
  );

  const handleDeletePage = useCallback(
    (pageId: string) => {
      const pageIndex = pagesRef.current.findIndex((p) => p.id === pageId);
      const label = pageIndex >= 0 ? `Sayfa ${pageIndex + 1}` : 'Seçili sayfa';
      setPendingConfirm({
        title: `${label} silinsin mi?`,
        description:
          'Bu sayfanın görseli, OCR metni ve çevirisi bu cihazdan kalıcı olarak silinecek.',
        confirmLabel: 'Sayfayı Sil',
        action: () => executeDeletePage(pageId),
      });
    },
    [executeDeletePage],
  );

  const executeBulkDeletePages = useCallback(
    async (pageIds: string[]) => {
      const proj = activeProjectRef.current;
      if (!proj || pageIds.length === 0) return;
      setSaveState('saving');
      const idSet = new Set(pageIds);
      const remaining = pagesRef.current
        .filter((p) => !idSet.has(p.id))
        .map((p, idx) => ({ ...p, order: idx }));
      await deletePagesBatch(pageIds, remaining);
      pagesRef.current = remaining;
      setPages(remaining);
      syncSummaryForProject(proj.id, remaining);
      if (selectedPageId && idSet.has(selectedPageId)) {
        setSelectedPageId(remaining[0]?.id ?? null);
        if (remaining.length === 0 && nav === 'editor') setNav('pages');
      }
      await touchActiveProject();
      setSaveState('saved');
      notify('success', `${pageIds.length} sayfa silindi.`);
    },
    [nav, notify, selectedPageId, syncSummaryForProject, touchActiveProject],
  );

  const handleBulkDeletePages = useCallback(
    (pageIds: string[]) => {
      if (pageIds.length === 0) return;
      setPendingConfirm({
        title: `${pageIds.length} sayfa silinsin mi?`,
        description:
          'Seçili sayfalar tek atomik işlemde kalıcı olarak silinecek ve kalan sayfalar yeniden sıralanacak.',
        confirmLabel: `${pageIds.length} Sayfayı Sil`,
        action: () => executeBulkDeletePages(pageIds),
      });
    },
    [executeBulkDeletePages],
  );

  const patchPageLive = useCallback(
    (pageId: string, patch: Partial<BookPage>) => {
      const nextPages = pagesRef.current.map((p) =>
        p.id === pageId ? { ...p, ...patch } : p,
      );
      pagesRef.current = nextPages;
      setPages(nextPages);
      const persistedTarget = nextPages.find((p) => p.id === pageId);
      if (
        persistedTarget &&
        persistedTarget.status !== 'processing' &&
        persistedTarget.status !== 'queued'
      ) {
        void savePage(persistedTarget);
        if (activeProjectRef.current) {
          syncSummaryForProject(activeProjectRef.current.id, nextPages);
        }
      }
    },
    [syncSummaryForProject],
  );

  const handleRunBatchOcr = async (onlyErrors = false) => {
    if (isBatchOcrRunning) {
      ocrAbortRef.current?.abort();
      setIsBatchOcrRunning(false);
      notify('info', 'Toplu OCR durduruldu.');
      return;
    }

    const targets = pagesRef.current.filter((p) =>
      onlyErrors ? p.status === 'error' : p.status === 'idle' || p.status === 'error',
    );
    if (targets.length === 0) return;

    setGlobalError(null);
    setPendingOcrResume(null);
    const controller = new AbortController();
    ocrAbortRef.current = controller;
    setIsBatchOcrRunning(true);

    const activeProjId = activeProjectRef.current?.id;
    const remainingSet = new Set(targets.map((t) => t.id));
    let completedCount = 0;
    if (activeProjId) {
      saveOcrCheckpoint({
        projectId: activeProjId,
        ocrMode,
        remainingPageIds: [...remainingSet],
        totalCount: targets.length,
        completedCount: 0,
        updatedAt: Date.now(),
      });
    }

    try {
      await runParallelOcrQueue(
        targets,
        (pageId, patch) => {
          patchPageLive(pageId, patch);
          if (patch.status === 'done' || patch.status === 'error') {
            remainingSet.delete(pageId);
            if (patch.status === 'done') completedCount += 1;
            if (activeProjId) {
              if (remainingSet.size === 0) {
                clearOcrCheckpoint();
              } else {
                saveOcrCheckpoint({
                  projectId: activeProjId,
                  ocrMode,
                  remainingPageIds: [...remainingSet],
                  totalCount: targets.length,
                  completedCount,
                  updatedAt: Date.now(),
                });
              }
            }
          }
        },
        controller.signal,
        {
          ocrMode,
          sourceLang,
          targetLang,
          otaTranscription,
        },
      );
      await touchActiveProject();
      if (!controller.signal.aborted) {
        clearOcrCheckpoint();
        notify('success', `${targets.length} sayfanın OCR işlemi tamamlandı.`);
      } else if (activeProjId && remainingSet.size > 0) {
        setPendingOcrResume({
          projectId: activeProjId,
          ocrMode,
          remainingPageIds: [...remainingSet],
          totalCount: targets.length,
          completedCount,
          updatedAt: Date.now(),
        });
      }
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'OCR işlemi sırasında hata oluştu.',
      );
    } finally {
      setIsBatchOcrRunning(false);
      ocrAbortRef.current = null;
    }
  };

  const handleBulkOcrPages = async (pageIds: string[]) => {
    if (isBatchOcrRunning || pageIds.length === 0) return;
    const idSet = new Set(pageIds);
    const targets = pagesRef.current.filter((p) => idSet.has(p.id));
    if (targets.length === 0) return;

    setGlobalError(null);
    const controller = new AbortController();
    ocrAbortRef.current = controller;
    setIsBatchOcrRunning(true);

    try {
      await runParallelOcrQueue(targets, patchPageLive, controller.signal, {
        ocrMode,
        sourceLang,
        targetLang,
        otaTranscription,
      });
      await touchActiveProject();
      if (!controller.signal.aborted) {
        notify('success', `Seçili ${targets.length} sayfa okundu.`);
      }
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Seçili sayfalarda OCR hatası oluştu.',
      );
    } finally {
      setIsBatchOcrRunning(false);
      ocrAbortRef.current = null;
    }
  };

  const handleRunSinglePageOcr = async (pageId: string) => {
    const target = pagesRef.current.find((p) => p.id === pageId);
    if (!target) return;
    await runParallelOcrQueue([target], patchPageLive, undefined, {
      ocrMode,
      sourceLang,
      targetLang,
      otaTranscription,
    });
    await touchActiveProject();
    const after = pagesRef.current.find((p) => p.id === pageId);
    if (after?.status === 'done') {
      notify('success', `Sayfa ${after.order + 1} OCR tamamlandı.`);
    } else if (after?.status === 'error') {
      notify('error', after.error || 'Sayfa okunamadı.');
    }
  };

  const handleTranslatePage = async (pageId: string) => {
    const initial = pagesRef.current.find((p) => p.id === pageId);
    if (!initial) return;
    let target = initial;

    if (target.blocks.length === 0) {
      const modeLabel = ocrMode === 'manuscript' ? 'el yazması' : 'standart';
      notify('success', `Sayfa ${target.order + 1}'de metin yok; ${modeLabel} OCR başlatılıyor...`);
      await runParallelOcrQueue([target], patchPageLive, undefined, {
        ocrMode,
        sourceLang,
        targetLang,
        otaTranscription,
      });
      await touchActiveProject();
      const afterOcr = pagesRef.current.find((p) => p.id === pageId);
      if (!afterOcr || afterOcr.blocks.length === 0) {
        notify(
          'error',
          afterOcr?.error || `Sayfa ${initial.order + 1}'de çevrilecek metin bulunamadı.`,
        );
        return;
      }
      target = afterOcr;
    }

    const tgtLabel = getLanguageMeta(targetLang).label;
    await runParallelTranslationQueue([target], patchPageLive, undefined, {
      sourceLang,
      targetLang,
      otaTranscription,
    });
    await touchActiveProject();
    notify('success', `Sayfa ${target.order + 1} ${tgtLabel} diline çevrildi.`);
  };

  const handleTranslateAllPages = async () => {
    let targets = pagesRef.current.filter(
      (p) => p.status === 'done' && p.blocks.length > 0,
    );

    if (targets.length === 0) {
      const ocrTargets = pagesRef.current.filter(
        (p) => p.blocks.length === 0 && p.status !== 'processing',
      );
      if (ocrTargets.length === 0) {
        notify('error', 'Çevrilecek metin veya sayfa bulunamadı.');
        return;
      }
      const modeLabel = ocrMode === 'manuscript' ? 'el yazması' : 'standart';
      notify(
        'success',
        `Sayfalarda metin yok; önce ${modeLabel} OCR başlatılıyor (${ocrTargets.length} sayfa)...`,
      );
      const controller = new AbortController();
      ocrAbortRef.current = controller;
      setIsBatchOcrRunning(true);
      try {
        await runParallelOcrQueue(ocrTargets, patchPageLive, controller.signal, {
          ocrMode,
          sourceLang,
          targetLang,
          otaTranscription,
        });
        await touchActiveProject();
      } finally {
        setIsBatchOcrRunning(false);
        ocrAbortRef.current = null;
      }
      if (controller.signal.aborted) return;

      targets = pagesRef.current.filter(
        (p) => p.status === 'done' && p.blocks.length > 0,
      );
      if (targets.length === 0) {
        notify('error', 'OCR sonrası çevrilecek metin bulunamadı.');
        return;
      }
    }

    setIsBatchTranslating(true);
    try {
      await runParallelTranslationQueue(targets, patchPageLive, undefined, {
        sourceLang,
        targetLang,
        otaTranscription,
      });
      await touchActiveProject();
      notify('success', `${targets.length} sayfanın çevirisi tamamlandı.`);
    } finally {
      setIsBatchTranslating(false);
    }
  };

  const handleUpdateBlocks = useCallback(
    (pageId: string, blocks: OcrBlock[]) => {
      setSaveState('saving');
      setPages((prev) =>
        prev.map((p) => {
          if (p.id !== pageId) return p;
          const updated: BookPage = {
            ...p,
            blocks,
            updatedAt: Date.now(),
          };
          void savePage(updated);
          return updated;
        }),
      );
      setTimeout(() => setSaveState('saved'), 250);
    },
    [],
  );

  const openContinuousCamera = () => {
    setCameraMode('continuous');
    setRetakeTargetId(null);
    setCameraOpen(true);
  };

  const openRetakeCamera = (pageId: string) => {
    setCameraMode('retake');
    setRetakeTargetId(pageId);
    setCameraOpen(true);
  };

  const doneCount = pages.filter((p) => p.status === 'done').length;
  const errorCount = pages.filter((p) => p.status === 'error').length;
  const pendingCount = pages.filter(
    (p) => p.status === 'idle' || p.status === 'error',
  ).length;
  const processingCount = pages.filter(
    (p) => p.status === 'processing' || p.status === 'queued',
  ).length;

  const retakePageIndex = retakeTargetId
    ? pages.findIndex((p) => p.id === retakeTargetId) + 1
    : undefined;

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F8] text-[#1E242B] pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] md:pb-10">
      {/* Skip to main content link for keyboard & screen-reader users */}
      <a
        href="#sahife-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-[#10243D] focus:text-white focus:text-xs focus:font-semibold"
      >
        {t('a11y.skipToMain')}
      </a>

      {/* Top Bar: 3 clean zones, compact height */}
      <header className="sticky top-0 z-30 h-[52px] sm:h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => setNav('home')}
          className="text-lg font-bold tracking-tight text-[#10243D] whitespace-nowrap shrink-0 flex items-center"
        >
          <span>{t('app.name')}</span>
        </button>

        {/* Zone 2: Primary Desktop Navigation */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#52606D]">
          <button
            type="button"
            onClick={() => setNav('home')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              nav === 'home'
                ? 'border-[#087F73] text-[#10243D] font-semibold'
                : 'border-transparent hover:text-[#10243D]'
            }`}
          >
            {t('nav.home')}
          </button>
          <button
            type="button"
            onClick={() => setNav('pages')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              nav === 'pages'
                ? 'border-[#087F73] text-[#10243D] font-semibold'
                : 'border-transparent hover:text-[#10243D]'
            }`}
          >
            {t('nav.library')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (pages.length === 0) {
                notify('info', t('error.addPageFirst'));
                return;
              }
              if (!selectedPageId && pages[0]) setSelectedPageId(pages[0].id);
              setNav('editor');
            }}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              nav === 'editor'
                ? 'border-[#087F73] text-[#10243D] font-semibold'
                : pages.length === 0
                  ? 'border-transparent text-slate-400 hover:text-[#52606D]'
                  : 'border-transparent hover:text-[#10243D]'
            }`}
          >
            {t('nav.editor')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (pages.length === 0) {
                notify('info', t('error.addPageForExport'));
                return;
              }
              setExportOpen(true);
            }}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent transition-colors ${
              pages.length === 0
                ? 'text-slate-400 hover:text-[#52606D]'
                : 'hover:text-[#10243D]'
            }`}
          >
            {t('nav.export')}
          </button>
        </nav>

        {/* Zone 3: Language/Settings & Primary Action */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label={t('nav.settings')}
            title={t('settings.title')}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-[#52606D] hover:text-[#10243D] transition-colors shrink-0"
          >
            <Globe className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={openContinuousCamera}
            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-[#087F73] hover:bg-[#06665C] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Camera className="w-4 h-4" />
            <span>{t('action.newScan')}</span>
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <main
        id="sahife-main"
        className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6 space-y-5"
      >
        {/* Global Single-Line Import Status & Error Feedback (visible on Home, Pages & Editor) */}
        {importStatus && nav === 'home' && (
          <div className="px-3.5 py-2.5 rounded-xl bg-white border border-teal-200 text-xs font-medium text-[#10243D] flex items-center gap-2 shadow-xs">
            <Loader2 className="w-4 h-4 animate-spin text-[#087F73] shrink-0" />
            <span className="truncate">{importStatus}</span>
          </div>
        )}
        {globalError && nav === 'home' && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="truncate">{globalError}</span>
            </div>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="text-xs font-semibold underline shrink-0"
            >
              {t('action.hide')}
            </button>
          </div>
        )}

        {isInitializing ? (
          <div className="py-20 text-center space-y-3">
            <Loader2 className="w-6 h-6 animate-spin text-[#087F73] mx-auto" />
            <p className="text-sm text-[#52606D]">{t('status.loadingLibrary')}</p>
          </div>
        ) : nav === 'home' ? (
          <HomeDashboard
            projects={projects}
            activeProjectId={activeProject?.id ?? ''}
            summaries={projectSummaries}
            defaultOcrMode={ocrMode}
            defaultSourceLang={sourceLang}
            defaultTargetLang={targetLang}
            onStartNewScan={openContinuousCamera}
            onImportImages={() => imageInputRef.current?.click()}
            onImportPdf={() => pdfInputRef.current?.click()}
            onImportJson={() => fileInputRef.current?.click()}
            onOpenProject={(projectId) => {
              const found = projects.find((p) => p.id === projectId);
              if (found) void loadProjectData(found, 'pages');
            }}
            onOpenActiveOcr={() => {
              if (pages.length > 0) {
                if (!selectedPageId) setSelectedPageId(pages[0].id);
                setNav('editor');
              } else {
                setNav('pages');
              }
            }}
            onOpenExportForProject={(projectId) => void handleOpenExportForProject(projectId)}
            onCreateProject={(titleOrOptions) => void handleCreateProject(titleOrOptions, 'pages')}
            onRenameProject={(projectId, newTitle) =>
              void handleRenameProjectById(projectId, newTitle)
            }
            onUpdateProjectMeta={(projectId, patch) =>
              void handleUpdateProjectMeta(projectId, patch)
            }
            onDeleteProject={(projectId) => void handleDeleteProject(projectId)}
            onBulkDeleteProjects={(ids) => void handleBulkDeleteProjects(ids)}
          />
        ) : (
          <>
            {/* Active Document Workspace Bar */}
            <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={activeProject?.title ?? ''}
                      onChange={(e) => void handleRenameProject(e.target.value)}
                      aria-label="Belge veya kitap adı"
                      className="text-lg sm:text-xl font-bold text-[#10243D] bg-transparent border-b border-transparent hover:border-slate-200 focus:border-[#087F73] focus:outline-none py-0.5 w-full max-w-md truncate"
                    />
                    <button
                      type="button"
                      onClick={() => setProjectsOpen(true)}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-[#F4F6F8] hover:bg-slate-200/70 text-[11px] font-semibold text-[#10243D] whitespace-nowrap shrink-0 transition-colors"
                    >
                      {t('action.allBooks', { count: formatNumber(projects.length) })}
                    </button>
                  </div>

                  {/* Unboxed Zero-Pill Metadata */}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-tabular">
                    <span>{t('status.pagesCount', { count: formatNumber(pages.length) })}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('status.doneCount', { count: formatNumber(doneCount) })}</span>
                    {errorCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-red-700 font-medium">
                          {t('status.errorCount', { count: formatNumber(errorCount) })}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      {saveState === 'saving' ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          {t('status.saving')}
                        </>
                      ) : (
                        <>
                          <Check className="w-3 h-3 text-teal-600" />
                          {t('status.savedOnDevice')}
                        </>
                      )}
                    </span>
                  </div>
                </div>

                {/* Workflow Action Bar */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-xs font-semibold text-[#1E242B] flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <FileUp className="w-4 h-4 text-[#52606D]" />
                    <span>{t('action.importMedia')}</span>
                  </button>

                  {pages.length > 0 && (
                    <>
                      <button
                        type="button"
                        disabled={!isBatchOcrRunning && pendingCount === 0}
                        onClick={() => void handleRunBatchOcr(false)}
                        className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                          isBatchOcrRunning
                            ? 'bg-[#10243D] hover:bg-slate-800 text-white'
                            : 'bg-[#087F73] hover:bg-[#06665C] disabled:opacity-45 text-white'
                        }`}
                      >
                        {isBatchOcrRunning ? (
                          <>
                            <Square className="w-3.5 h-3.5 fill-current" />
                            <span>
                              {t('action.stop', {
                                done: formatNumber(doneCount),
                                total: formatNumber(pages.length),
                              })}
                            </span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>
                              {pendingCount > 0
                                ? t('action.readAll', { count: formatNumber(pendingCount) })
                                : t('action.allPagesRead')}
                            </span>
                          </>
                        )}
                      </button>

                      {errorCount > 0 && !isBatchOcrRunning && (
                        <button
                          type="button"
                          onClick={() => void handleRunBatchOcr(true)}
                          className="min-h-[44px] px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-xs font-semibold text-red-700 flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{t('action.retryErrors', { count: formatNumber(errorCount) })}</span>
                        </button>
                      )}

                      {pages.length > 0 && (
                        <button
                          type="button"
                          disabled={isBatchTranslating || isBatchOcrRunning}
                          onClick={() => void handleTranslateAllPages()}
                          title={
                            doneCount === 0
                              ? 'Metin yok: önce OCR çalıştırılıp ardından çevrilir'
                              : undefined
                          }
                          className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] disabled:opacity-50 text-xs font-semibold text-[#1E242B] flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          {isBatchTranslating ? (
                            <Loader2 className="w-4 h-4 animate-spin text-[#087F73]" />
                          ) : (
                            <Languages className="w-4 h-4 text-[#087F73]" />
                          )}
                          <span>
                            {t('action.translateTo', {
                              lang: getLanguageMeta(targetLang).label,
                            })}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setExportOpen(true)}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[#10243D]/20 bg-[#10243D]/5 hover:bg-[#10243D]/10 text-xs font-semibold text-[#10243D] flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Download className="w-4 h-4" />
                        <span>{t('nav.export')}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* OCR Mode Bar */}
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-600">Okuma Modu:</span>
                  <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setOcrMode('standard')}
                      className={`min-h-[34px] px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                        ocrMode === 'standard'
                          ? 'bg-white text-[#10243D] shadow-xs'
                          : 'text-[#52606D] hover:text-[#1E242B]'
                      }`}
                    >
                      Standart
                    </button>
                    <button
                      type="button"
                      onClick={() => setOcrMode('manuscript')}
                      className={`min-h-[34px] px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                        ocrMode === 'manuscript'
                          ? 'bg-white text-[#087F73] shadow-xs'
                          : 'text-[#52606D] hover:text-[#1E242B]'
                      }`}
                    >
                      El Yazması
                    </button>
                  </div>
                  {ocrMode === 'manuscript' && (
                    <span className="text-[11px] text-[#087F73] font-medium">
                      Ana metin + 4 kenar (haşiye) parçalanıp döndürülerek okunur
                    </span>
                  )}
                </div>

                {/* Single-row Kaynak -> Hedef Language Selector */}
                <div className="flex items-center gap-1.5">
                  <select
                    value={sourceLang}
                    onChange={(e) => setSourceLang(e.target.value as SupportedLanguage)}
                    aria-label="Kaynak dil"
                    className="min-h-[34px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#10243D]"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.shortLabel} · {lang.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const prevSrc = sourceLang;
                      setSourceLang(targetLang);
                      setTargetLang(prevSrc);
                    }}
                    aria-label="Kaynak ve hedef dili değiştir"
                    title="Dilleri yer değiştir"
                    className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-xl border border-slate-200 bg-[#F4F6F8] hover:bg-slate-200/70 text-[#52606D] transition-colors"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                  </button>
                  <select
                    value={targetLang}
                    onChange={(e) => setTargetLang(e.target.value as SupportedLanguage)}
                    aria-label="Hedef dil"
                    className="min-h-[34px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#087F73]"
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.shortLabel} · {lang.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Active Batch / Import Progress */}
              {(importStatus || isBatchOcrRunning || isBatchTranslating) && (
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="flex items-center justify-between text-xs text-[#10243D] font-medium">
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#087F73]" />
                      {importStatus ||
                        (isBatchOcrRunning
                          ? ocrMode === 'manuscript'
                            ? `El yazması modunda bölgeler taranıyor · ${processingCount} sayfa aktif`
                            : `Paralel OCR sürüyor · ${processingCount} sayfa aktif`
                          : 'Sayfalar Türkçeye çevriliyor...')}
                    </span>
                    {pages.length > 0 && isBatchOcrRunning && (
                      <span className="font-tabular">
                        {doneCount} / {pages.length}
                      </span>
                    )}
                  </div>
                  {pages.length > 0 && isBatchOcrRunning && (
                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#087F73] transition-all duration-300"
                        style={{
                          width: `${Math.round((doneCount / Math.max(1, pages.length)) * 100)}%`,
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {globalError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{globalError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setGlobalError(null)}
                    className="text-xs font-semibold underline shrink-0"
                  >
                    Gizle
                  </button>
                </div>
              )}

              {pendingOcrResume && !isBatchOcrRunning && (
                <div className="p-3 rounded-xl bg-[#087F73]/10 border border-[#087F73]/25 text-xs text-[#10243D] flex flex-wrap items-center justify-between gap-2">
                  {/* i18n key: ocr.resumeBanner (Yarıda kalan OCR kuyruğu) */}
                  <div className="font-medium font-tabular">
                    {t('ocr.resumeBanner', {
                      count: formatNumber(pendingOcrResume.remainingPageIds.length),
                    })}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const ids = pendingOcrResume.remainingPageIds;
                        setPendingOcrResume(null);
                        clearOcrCheckpoint();
                        void handleBulkOcrPages(ids);
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-[#087F73] hover:bg-[#06665C] text-white font-semibold"
                    >
                      {t('action.resume')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingOcrResume(null);
                        clearOcrCheckpoint();
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-300 bg-white text-slate-600 font-medium"
                    >
                      {t('action.dismiss')}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* View Content */}
            {nav === 'pages' ? (
              <PageGrid
                pages={pages}
                onOpenCamera={openContinuousCamera}
                onOpenFileUpload={() => fileInputRef.current?.click()}
                onSelectPage={(pageId) => {
                  setSelectedPageId(pageId);
                  setNav('editor');
                }}
                onMovePage={(from, to) => void handleMovePage(from, to)}
                onRotatePage={(id) => void handleRotatePage(id)}
                onRetakePage={openRetakeCamera}
                onDeletePage={(id) => void handleDeletePage(id)}
                onBulkDeletePages={(ids) => void handleBulkDeletePages(ids)}
                onBulkOcrPages={(ids) => void handleBulkOcrPages(ids)}
                onRetryPageOcr={(id) => void handleRunSinglePageOcr(id)}
                onTranslatePage={(id) => void handleTranslatePage(id)}
              />
            ) : (
              <Suspense
                fallback={
                  <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
                    <Loader2 className="w-5 h-5 animate-spin text-[#087F73]" />
                    <span>Düzenleyici yükleniyor...</span>
                  </div>
                }
              >
                <SideBySideEditor
                  pages={pages}
                  activePageId={selectedPageId}
                  onSelectPage={setSelectedPageId}
                  onBackToGrid={() => setNav('pages')}
                  onUpdateBlocks={handleUpdateBlocks}
                  onUpdatePage={patchPageLive}
                  onRotatePage={(id) => void handleRotatePage(id)}
                  onMovePage={(from, to) => void handleMovePage(from, to)}
                  onDeletePage={(id) => void handleDeletePage(id)}
                  onAddPages={() => fileInputRef.current?.click()}
                  onRetakePage={openRetakeCamera}
                  onAdjustCorners={(id) => setEditorAdjustPageId(id)}
                  onApplyVisualFilter={handleApplyVisualFilter}
                  onApplyDewarpToPage={handleApplyDewarpToPage}
                  onRunOcrForPage={(id) => void handleRunSinglePageOcr(id)}
                  onTranslatePage={(id) => void handleTranslatePage(id)}
                  sourceLang={sourceLang}
                  targetLang={targetLang}
                  otaTranscription={otaTranscription}
                  onToggleOtaTranscription={setOtaTranscription}
                  onNotify={notify}
                />
              </Suspense>
            )}
          </>
        )}
      </main>

      {/* Mobile Bottom Thumb-Zone Navigation (60px height) */}
      <nav
        aria-label="Mobil gezinti"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
      >
        <div className="grid grid-cols-5 h-[60px] items-center">
          <button
            type="button"
            onClick={() => setNav('home')}
            className={`relative h-full flex flex-col items-center justify-center gap-0.5 transition-colors ${
              nav === 'home' ? 'text-[#087F73] font-semibold' : 'text-[#52606D]'
            }`}
          >
            {nav === 'home' && (
              <span className="absolute top-0 inset-x-3 h-0.5 bg-[#087F73] rounded-b" aria-hidden="true" />
            )}
            <Home className="w-5 h-5" />
            <span className="text-[11px] leading-tight whitespace-nowrap">{t('nav.home')}</span>
          </button>

          <button
            type="button"
            onClick={() => setNav('pages')}
            className={`relative h-full flex flex-col items-center justify-center gap-0.5 transition-colors ${
              nav === 'pages' ? 'text-[#087F73] font-semibold' : 'text-[#52606D]'
            }`}
          >
            {nav === 'pages' && (
              <span className="absolute top-0 inset-x-3 h-0.5 bg-[#087F73] rounded-b" aria-hidden="true" />
            )}
            <Layers className="w-5 h-5" />
            <span className="text-[11px] leading-tight whitespace-nowrap">{t('nav.library')}</span>
          </button>

          <button
            type="button"
            onClick={openContinuousCamera}
            className="relative h-full flex flex-col items-center justify-center gap-0.5 text-[#087F73] font-semibold"
          >
            <span className="w-9 h-9 -mt-1 rounded-xl bg-[#087F73] text-white flex items-center justify-center shadow-sm">
              <Camera className="w-4 h-4" />
            </span>
            <span className="text-[10px] leading-none whitespace-nowrap">{t('nav.scan')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (pages.length === 0) {
                notify('info', t('error.addPageFirst'));
                return;
              }
              if (!selectedPageId && pages[0]) setSelectedPageId(pages[0].id);
              setNav('editor');
            }}
            className={`relative h-full flex flex-col items-center justify-center gap-0.5 transition-colors ${
              nav === 'editor'
                ? 'text-[#087F73] font-semibold'
                : pages.length === 0
                  ? 'text-[#52606D]/70'
                  : 'text-[#52606D]'
            }`}
          >
            {nav === 'editor' && (
              <span className="absolute top-0 inset-x-3 h-0.5 bg-[#087F73] rounded-b" aria-hidden="true" />
            )}
            <SlidersHorizontal className="w-5 h-5" />
            <span className="text-[11px] leading-tight whitespace-nowrap">{t('nav.editor')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (pages.length === 0) {
                notify('info', t('error.addPageForExport'));
                return;
              }
              setExportOpen(true);
            }}
            className={`relative h-full flex flex-col items-center justify-center gap-0.5 transition-colors ${
              pages.length === 0 ? 'text-[#52606D]/70' : 'text-[#52606D]'
            }`}
          >
            <BookOpen className="w-5 h-5" />
            <span className="text-[10px] leading-tight whitespace-nowrap">{t('nav.export')}</span>
          </button>
        </div>
      </nav>

      {/* Hidden File Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,.jpg,.JPG,.jpeg,.JPEG,.png,.PNG,.webp,.WEBP,.gif,.GIF,.bmp,.BMP,.heic,.HEIC,.heif,.HEIF,.avif,.tif,.tiff,application/pdf,application/x-pdf,.pdf,.PDF,application/json,.json,.JSON,.sahife.json,.SAHIFE.JSON"
        onChange={(e) => void handleFileUpload(e)}
        className="hidden"
      />
      <input
        ref={imageInputRef}
        type="file"
        multiple
        accept="image/*,.jpg,.JPG,.jpeg,.JPEG,.png,.PNG,.webp,.WEBP,.gif,.GIF,.bmp,.BMP,.heic,.HEIC,.heif,.HEIF,.avif,.tif,.tiff"
        onChange={(e) => void handleFileUpload(e)}
        className="hidden"
      />
      <input
        ref={pdfInputRef}
        type="file"
        multiple
        accept="application/pdf,application/x-pdf,.pdf,.PDF,application/octet-stream,application/json,.json,.JSON,.sahife.json,.SAHIFE.JSON"
        onChange={(e) => void handleFileUpload(e)}
        className="hidden"
      />

      {/* Lazy-Loaded Modals */}
      {cameraOpen && (
        <Suspense fallback={null}>
          <CameraModal
            isOpen={cameraOpen}
            mode={cameraMode}
            retakePageNumber={retakePageIndex}
            onClose={() => {
              setCameraOpen(false);
              setRetakeTargetId(null);
            }}
            onCapture={handleCameraCapture}
            onImportPdf={() => {
              setCameraOpen(false);
              window.setTimeout(() => pdfInputRef.current?.click(), 80);
            }}
          />
        </Suspense>
      )}

      {exportOpen && (
        <Suspense fallback={null}>
          <ExportModal
            isOpen={exportOpen}
            onClose={() => setExportOpen(false)}
            projectTitle={activeProject?.title || 'Sahife Kitap'}
            bookId={
              activeProject?.id && !/^book_\d{10,}_/.test(activeProject.id)
                ? activeProject.id
                : undefined
            }
            pages={pages}
            activePageId={selectedPageId}
            sourceLang={sourceLang}
            targetLang={targetLang}
            onApplyDewarpToPage={handleApplyDewarpToPage}
            onNotify={notify}
          />
        </Suspense>
      )}

      {Boolean(editorAdjustPageId) && (
        <Suspense fallback={null}>
          <CornerAdjustModal
            isOpen={Boolean(editorAdjustPageId)}
            rawBlob={
              (() => {
                const p = pages.find((item) => item.id === editorAdjustPageId);
                return p ? p.rawImageBlob ?? p.ocrImageBlob ?? p.imageBlob : null;
              })()
            }
            initialCorners={
              pages.find((item) => item.id === editorAdjustPageId)?.corners ?? null
            }
            initialFilterEnabled={
              pages.find((item) => item.id === editorAdjustPageId)?.filterApplied ??
              false
            }
            onCancel={() => setEditorAdjustPageId(null)}
            onConfirm={async (res) => {
              const targetId = editorAdjustPageId;
              setEditorAdjustPageId(null);
              if (!targetId) return;
              const target = pagesRef.current.find((p) => p.id === targetId);
              if (!target) return;
              setSaveState('saving');
              const updated: BookPage = {
                ...target,
                imageBlob: res.imageBlob,
                ocrImageBlob: res.ocrImageBlob,
                thumbnailBlob: res.thumbnailBlob,
                rawImageBlob: res.rawImageBlob,
                corners: res.corners,
                filterApplied: res.filterApplied,
                width: res.width,
                height: res.height,
                updatedAt: Date.now(),
              };
              const nextPages = pagesRef.current.map((p) =>
                p.id === targetId ? updated : p,
              );
              pagesRef.current = nextPages;
              setPages(nextPages);
              await savePage(updated);
              if (activeProjectRef.current) {
                syncSummaryForProject(activeProjectRef.current.id, nextPages);
              }
              await touchActiveProject();
              setSaveState('saved');
              notify('success', 'Perspektif ve kırpma ayarları kaydedildi.');
            }}
          />
        </Suspense>
      )}

      {projectsOpen && (
        <Suspense fallback={null}>
          <ProjectsModal
            isOpen={projectsOpen}
            onClose={() => setProjectsOpen(false)}
            projects={projects}
            activeProjectId={activeProject?.id ?? ''}
            pageCounts={pageCounts}
            currentSettings={{
              activeProjectId: activeProject?.id,
              defaultOcrMode: ocrMode,
              defaultSourceLang: sourceLang,
              defaultTargetLang: targetLang,
              otaTranscription,
            }}
            onSelectProject={(id) => {
              const found = projects.find((p) => p.id === id);
              if (found) void loadProjectData(found, 'pages');
            }}
            onCreateProject={(title) => void handleCreateProject(title, 'pages')}
            onDeleteProject={(id) => handleDeleteProject(id)}
            onLibraryRestored={async () => {
              const refreshed = await listProjects();
              setProjects(refreshed);
              await refreshProjectSummaries(refreshed);
              const preferredId = getActiveProjectId();
              const nextActive =
                refreshed.find((p) => p.id === preferredId) ??
                refreshed.find((p) => p.id === activeProjectRef.current?.id) ??
                refreshed[0];
              if (nextActive) {
                await loadProjectData(nextActive, nav);
              }
            }}
            onNotify={notify}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsHelpModal
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            defaultOcrMode={ocrMode}
            onChangeDefaultOcrMode={setOcrMode}
            onOpenBackup={() => setProjectsOpen(true)}
            onReplayOnboarding={() => setOnboardingOpen(true)}
            onNotify={notify}
          />
        </Suspense>
      )}

      {onboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingModal
            isOpen={onboardingOpen}
            onComplete={() => {
              setOnboardingCompleted(true);
              setOnboardingOpen(false);
            }}
          />
        </Suspense>
      )}

      <ConfirmDialog
        isOpen={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? ''}
        description={pendingConfirm?.description ?? ''}
        confirmLabel={pendingConfirm?.confirmLabel ?? t('action.confirm')}
        cancelLabel={t('action.cancel')}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          const action = pendingConfirm?.action;
          setPendingConfirm(null);
          if (action) void action();
        }}
      />

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
