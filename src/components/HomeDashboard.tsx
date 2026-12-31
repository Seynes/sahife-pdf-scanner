import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Camera,
  CheckSquare,
  Download,
  FileText,
  FileUp,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  LayoutGrid,
  List,
  MoreVertical,
  Play,
  Search,
  SlidersHorizontal,
  Square,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_SOURCE_LANG,
  DEFAULT_TARGET_LANG,
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
} from '../lib/languages';
import type { BookProject, OcrMode } from '../types';
import { BlobImage } from './BlobImage';

export interface ProjectSummary {
  pageCount: number;
  doneCount: number;
  errorCount: number;
  firstThumbnail?: Blob;
}

export interface NewProjectOptions {
  title: string;
  coverBlob?: Blob;
  defaultOcrMode?: OcrMode;
  defaultSourceLang?: SupportedLanguage;
  defaultTargetLang?: SupportedLanguage;
  openUploadAfter?: 'image' | 'pdf';
}

interface HomeDashboardProps {
  projects: BookProject[];
  activeProjectId: string;
  summaries: Record<string, ProjectSummary>;
  onStartNewScan: () => void;
  onImportImages: () => void;
  onImportPdf: () => void;
  onImportJson?: () => void;
  onOpenProject: (projectId: string) => void;
  onOpenActiveOcr: () => void;
  onOpenExportForProject: (projectId: string) => void;
  onCreateProject: (titleOrOptions: string | NewProjectOptions) => void;
  onRenameProject: (projectId: string, newTitle: string) => void;
  onUpdateProjectMeta?: (
    projectId: string,
    patch: { folder?: string; tags?: string[] },
  ) => void;
  onDeleteProject: (projectId: string) => void;
  onBulkDeleteProjects: (projectIds: string[]) => void;
  defaultOcrMode?: OcrMode;
  defaultSourceLang?: SupportedLanguage;
  defaultTargetLang?: SupportedLanguage;
}

const VIEW_MODE_KEY = 'sahife_library_view_mode';
type SortKey = 'updated_desc' | 'title_asc' | 'pages_desc' | 'pages_asc';

function readInitialViewMode(): 'grid' | 'list' {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function formatRelativeDate(timestamp: number): string {
  const diffMs = Date.now() - timestamp;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Az önce';
  if (diffMin < 60) return `${diffMin} dk önce`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} sa önce`;
  return new Date(timestamp).toLocaleDateString('tr-TR');
}

export function HomeDashboard({
  projects,
  activeProjectId,
  summaries,
  onStartNewScan,
  onImportImages,
  onImportPdf,
  onImportJson,
  onOpenProject,
  onOpenActiveOcr,
  onOpenExportForProject,
  onCreateProject,
  onRenameProject,
  onUpdateProjectMeta,
  onDeleteProject,
  onBulkDeleteProjects,
  defaultOcrMode = 'standard',
  defaultSourceLang = DEFAULT_SOURCE_LANG,
  defaultTargetLang = DEFAULT_TARGET_LANG,
}: HomeDashboardProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'completed' | 'pending' | 'error'>('all');
  const [sortBy, setSortBy] = useState<SortKey>('updated_desc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>(readInitialViewMode);
  const [selectedFolder, setSelectedFolder] = useState<string>('__all__');
  const [selectedTag, setSelectedTag] = useState<string>('__all__');
  const [metaEditId, setMetaEditId] = useState<string | null>(null);
  const [metaFolderDraft, setMetaFolderDraft] = useState('');
  const [metaTagsDraft, setMetaTagsDraft] = useState('');
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showNewBookForm, setShowNewBookForm] = useState(false);
  const [newBookTitle, setNewBookTitle] = useState('');
  const [newBookCover, setNewBookCover] = useState<Blob | undefined>(undefined);
  const [newBookMode, setNewBookMode] = useState<OcrMode>(defaultOcrMode);
  const [newBookSrc, setNewBookSrc] = useState<SupportedLanguage>(defaultSourceLang);
  const [newBookTgt, setNewBookTgt] = useState<SupportedLanguage>(defaultTargetLang);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  const changeViewMode = (mode: 'grid' | 'list') => {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // ignore storage quota errors
    }
  };

  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => b.updatedAt - a.updatedAt),
    [projects],
  );

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? sortedProjects[0];
  const activeSummary = activeProject
    ? summaries[activeProject.id] ?? { pageCount: 0, doneCount: 0, errorCount: 0 }
    : { pageCount: 0, doneCount: 0, errorCount: 0 };

  const totals = useMemo(() => {
    let totalPages = 0;
    let totalDone = 0;
    let totalErrors = 0;
    for (const p of projects) {
      const s = summaries[p.id];
      if (s) {
        totalPages += s.pageCount;
        totalDone += s.doneCount;
        totalErrors += s.errorCount;
      }
    }
    const pendingOcr = Math.max(0, totalPages - totalDone);
    return {
      books: projects.length,
      pages: totalPages,
      done: totalDone,
      pending: pendingOcr,
      errors: totalErrors,
    };
  }, [projects, summaries]);

  const recentProjects = useMemo(() => sortedProjects.slice(0, 4), [sortedProjects]);

  const recentActivities = useMemo(() => {
    return sortedProjects.slice(0, 5).map((proj) => {
      const s = summaries[proj.id] ?? { pageCount: 0, doneCount: 0, errorCount: 0 };
      let detail = 'Boş kitap oluşturuldu';
      if (s.errorCount > 0) {
        detail = `${s.doneCount}/${s.pageCount} sayfa okundu · ${s.errorCount} hata`;
      } else if (s.pageCount > 0 && s.doneCount === s.pageCount) {
        detail = `${s.pageCount} sayfanın OCR işlemi tamamlandı`;
      } else if (s.doneCount > 0) {
        detail = `${s.doneCount}/${s.pageCount} sayfa işlendi · ${s.pageCount - s.doneCount} bekliyor`;
      } else if (s.pageCount > 0) {
        detail = `${s.pageCount} sayfa eklendi · OCR bekliyor`;
      }
      return {
        id: proj.id,
        title: proj.title,
        detail,
        timeLabel: formatRelativeDate(proj.updatedAt),
        hasError: s.errorCount > 0,
      };
    });
  }, [sortedProjects, summaries]);

  const availableFolders = useMemo(() => {
    const set = new Set<string>();
    for (const p of projects) {
      if (p.folder && p.folder.trim()) set.add(p.folder.trim());
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'tr'));
  }, [projects]);

  const availableTags = useMemo(() => {
    const set = new Set<string>();
    for (const p of projects) {
      for (const t of p.tags ?? []) {
        if (t.trim()) set.add(t.trim());
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'tr'));
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = sortedProjects.filter((proj) => {
      if (q) {
        const hay = [proj.title, proj.folder ?? '', ...(proj.tags ?? [])]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (selectedFolder === '__none__') {
        if (proj.folder && proj.folder.trim()) return false;
      } else if (selectedFolder !== '__all__') {
        if ((proj.folder ?? '').trim() !== selectedFolder) return false;
      }
      if (selectedTag !== '__all__') {
        if (!(proj.tags ?? []).includes(selectedTag)) return false;
      }
      const s = summaries[proj.id] ?? { pageCount: 0, doneCount: 0, errorCount: 0 };
      if (filter === 'completed') {
        return s.pageCount > 0 && s.doneCount === s.pageCount;
      }
      if (filter === 'pending') {
        return s.pageCount === 0 || s.doneCount < s.pageCount;
      }
      if (filter === 'error') {
        return s.errorCount > 0;
      }
      return true;
    });

    if (sortBy === 'title_asc') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title, 'tr'));
    }
    if (sortBy === 'pages_desc') {
      return [...list].sort(
        (a, b) => (summaries[b.id]?.pageCount ?? 0) - (summaries[a.id]?.pageCount ?? 0),
      );
    }
    if (sortBy === 'pages_asc') {
      return [...list].sort(
        (a, b) => (summaries[a.id]?.pageCount ?? 0) - (summaries[b.id]?.pageCount ?? 0),
      );
    }
    return list;
  }, [filter, query, selectedFolder, selectedTag, sortBy, sortedProjects, summaries]);

  const openMetaEditor = (proj: BookProject) => {
    setMetaEditId(proj.id);
    setMetaFolderDraft(proj.folder ?? '');
    setMetaTagsDraft((proj.tags ?? []).join(', '));
  };

  const saveMetaEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!metaEditId || !onUpdateProjectMeta) {
      setMetaEditId(null);
      return;
    }
    const cleanFolder = metaFolderDraft.trim();
    const cleanTags = metaTagsDraft
      .split(',')
      .map((t) => t.trim())
      .filter((t, idx, arr) => t.length > 0 && arr.indexOf(t) === idx);
    onUpdateProjectMeta(metaEditId, {
      folder: cleanFolder || undefined,
      tags: cleanTags.length > 0 ? cleanTags : undefined,
    });
    setMetaEditId(null);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBulkDelete = () => {
    if (selectedIds.length === 0) return;
    const maxDeletable = projects.length - 1;
    const toDelete = selectedIds.slice(0, maxDeletable);
    if (toDelete.length === 0) return;
    onBulkDeleteProjects(toDelete);
    setSelectedIds([]);
    setSelectMode(false);
  };

  const resetNewBookForm = () => {
    setShowNewBookForm(false);
    setNewBookTitle('');
    setNewBookCover(undefined);
    setNewBookMode(defaultOcrMode);
    setNewBookSrc(defaultSourceLang);
    setNewBookTgt(defaultTargetLang);
  };

  const submitNewBook = (openUploadAfter?: 'image' | 'pdf') => {
    const trimmed = newBookTitle.trim();
    if (!trimmed) return;
    onCreateProject({
      title: trimmed,
      coverBlob: newBookCover,
      defaultOcrMode: newBookMode,
      defaultSourceLang: newBookSrc,
      defaultTargetLang: newBookTgt,
      openUploadAfter,
    });
    resetNewBookForm();
  };

  const handleCreateBook = (e: React.FormEvent) => {
    e.preventDefault();
    submitNewBook(undefined);
  };

  const handleRenameSubmit = (projectId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameProject(projectId, trimmed);
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const activeCoverBlob = activeProject?.coverBlob ?? activeSummary.firstThumbnail;

  return (
    <div className="space-y-6">
      {/* 1. Üst Karşılama Alanı + 2. Yeni Tarama + 3. Görsel İçe Aktar + 4. PDF İçe Aktar */}
      <section className="rounded-2xl bg-[#10243D] text-white p-5 sm:p-7">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-7 space-y-2.5">
            <p className="text-xs font-medium text-[#35C9B8]">
              Sahife · Dijital Kitap ve Belge Platformu
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
              Kitapları ve el yazmalarını net metne dönüştürün
            </h1>
            <p className="text-sm text-slate-300 max-w-xl leading-relaxed">
              Türkçe, harekeli Arapça (RTL), Osmanlıca ve çok dilli belgelerde birebir OCR, perspektif düzeltme ve düzenli dışa aktarım.
            </p>
          </div>

          <div className="lg:col-span-5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onStartNewScan}
              className="col-span-2 min-h-[52px] px-5 py-3 rounded-xl bg-[#087F73] hover:bg-[#066A60] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Camera className="w-5 h-5" />
              <span>Yeni Tarama</span>
            </button>

            <button
              type="button"
              onClick={onImportImages}
              className="min-h-[46px] px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ImageIcon className="w-4 h-4 text-[#35C9B8] shrink-0" />
              <span>Görsel İçe Aktar</span>
            </button>

            <button
              type="button"
              onClick={onImportPdf}
              className="min-h-[46px] px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <FileUp className="w-4 h-4 text-[#35C9B8] shrink-0" />
              <span>PDF İçe Aktar</span>
            </button>

            {onImportJson && (
              <button
                type="button"
                onClick={onImportJson}
                className="col-span-2 text-xs font-medium text-[#35C9B8] hover:text-white underline underline-offset-4 text-center py-1 transition-colors"
              >
                veya .sahife.json paketi aç
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 5. Kitap ve Belge İstatistikleri (Gerçek verilerden 4 sütun) */}
      <section
        aria-label="Kitap ve belge istatistikleri"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
      >
        {[
          { label: 'Toplam Kitap', value: totals.books, tone: 'text-[#10243D]' },
          { label: 'Toplam Sayfa', value: totals.pages, tone: 'text-[#10243D]' },
          { label: 'İşlenen Sayfa', value: totals.done, tone: 'text-[#087F73]' },
          {
            label: 'Bekleyen OCR',
            value: totals.pending,
            tone: totals.pending > 0 ? 'text-amber-700' : 'text-[#52606D]',
          },
        ].map((stat) => (
          <div
            key={stat.label}
            className="bg-white border border-slate-200 rounded-2xl px-4 py-3.5 sm:px-5 sm:py-4"
          >
            <div className="text-xs font-medium text-[#52606D]">{stat.label}</div>
            <div className={`mt-1 text-2xl sm:text-3xl font-bold font-tabular ${stat.tone}`}>
              {stat.value}
            </div>
          </div>
        ))}
      </section>

      {/* 6. Son Çalışılan Belge & 10. Hızlı Erişim Araçları */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {activeProject && (
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4">
            <div className="flex items-start gap-4 min-w-0">
              <div className="w-14 h-20 rounded-xl overflow-hidden border border-slate-200 bg-[#F4F6F8] shrink-0 flex items-center justify-center">
                {activeCoverBlob ? (
                  <BlobImage
                    blob={activeCoverBlob}
                    alt={activeProject.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <BookOpen className="w-6 h-6 text-[#52606D]" />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-xs font-medium text-[#087F73]">Son Çalışılan Belge</div>
                <h2 className="text-lg font-semibold text-[#10243D] truncate">
                  {activeProject.title}
                </h2>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#52606D] font-tabular">
                  <span>{activeSummary.pageCount} sayfa</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeSummary.doneCount} işlendi</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatRelativeDate(activeProject.updatedAt)}</span>
                  {activeSummary.errorCount > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-red-700 font-medium">
                        {activeSummary.errorCount} hatalı
                      </span>
                    </>
                  )}
                </div>
                {activeSummary.pageCount > 0 && (
                  <div className="pt-2">
                    <div className="w-full h-1.5 bg-[#F4F6F8] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#087F73] transition-[width] duration-200"
                        style={{
                          width: `${Math.round((activeSummary.doneCount / activeSummary.pageCount) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => onOpenProject(activeProject.id)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-xs font-semibold text-[#1E242B] flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <span>Sayfaları Aç</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                disabled={activeSummary.pageCount === 0}
                onClick={onOpenActiveOcr}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#10243D] hover:bg-[#183457] disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>OCR İşlemleri</span>
              </button>

              <button
                type="button"
                disabled={activeSummary.pageCount === 0}
                onClick={() => onOpenExportForProject(activeProject.id)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] disabled:opacity-40 text-xs font-semibold text-[#10243D] flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#087F73]" />
                <span>Dışa Aktar</span>
              </button>
            </div>
          </section>
        )}

        {/* 10. Hızlı Erişim Araçları */}
        <section
          className={`${activeProject ? 'lg:col-span-5' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3`}
        >
          <h2 className="text-sm font-semibold text-[#10243D]">Hızlı Erişim Araçları</h2>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setShowNewBookForm(true)}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-[#F4F6F8]/60 hover:bg-[#F4F6F8] text-xs font-semibold text-[#1E242B] flex items-center gap-2 transition-colors text-left"
            >
              <FolderPlus className="w-4 h-4 text-[#087F73] shrink-0" />
              <span className="truncate">Yeni Kitap</span>
            </button>
            <button
              type="button"
              onClick={onOpenActiveOcr}
              disabled={!activeProject || activeSummary.pageCount === 0}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-[#F4F6F8]/60 hover:bg-[#F4F6F8] disabled:opacity-45 text-xs font-semibold text-[#1E242B] flex items-center gap-2 transition-colors text-left"
            >
              <SlidersHorizontal className="w-4 h-4 text-[#087F73] shrink-0" />
              <span className="truncate">Düzenleyici</span>
            </button>
            <button
              type="button"
              onClick={onImportImages}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-[#F4F6F8]/60 hover:bg-[#F4F6F8] text-xs font-semibold text-[#1E242B] flex items-center gap-2 transition-colors text-left"
            >
              <ImageIcon className="w-4 h-4 text-[#087F73] shrink-0" />
              <span className="truncate">Toplu Görsel</span>
            </button>
            <button
              type="button"
              onClick={onImportPdf}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-[#F4F6F8]/60 hover:bg-[#F4F6F8] text-xs font-semibold text-[#1E242B] flex items-center gap-2 transition-colors text-left"
            >
              <FileUp className="w-4 h-4 text-[#087F73] shrink-0" />
              <span className="truncate">PDF Yükle</span>
            </button>
          </div>
        </section>
      </div>

      {/* 7. Son Kullanılan Kitaplar & 9. Son İşlemler */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#10243D]">Son Kullanılan Kitaplar</h2>
            <span className="text-xs text-[#52606D] font-tabular">
              {recentProjects.length} / {projects.length}
            </span>
          </div>
          <div className="divide-y divide-slate-100">
            {recentProjects.map((proj) => {
              const s = summaries[proj.id] ?? { pageCount: 0, doneCount: 0, errorCount: 0 };
              const thumb = proj.coverBlob ?? s.firstThumbnail;
              return (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => onOpenProject(proj.id)}
                  className="w-full py-2.5 flex items-center gap-3 text-left hover:bg-[#F4F6F8]/70 -mx-2 px-2 rounded-xl transition-colors min-h-[56px]"
                >
                  <div className="w-9 h-12 rounded-lg overflow-hidden border border-slate-200 bg-[#F4F6F8] shrink-0 flex items-center justify-center">
                    {thumb ? (
                      <BlobImage
                        blob={thumb}
                        alt={proj.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <BookOpen className="w-4 h-4 text-[#52606D]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[#1E242B] truncate">
                      {proj.title}
                    </div>
                    <div className="text-xs text-[#52606D] font-tabular">
                      {s.pageCount} sayfa · {s.doneCount} okundu · {formatRelativeDate(proj.updatedAt)}
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#52606D] shrink-0" />
                </button>
              );
            })}
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#10243D]">Son İşlemler</h2>
          <ul className="divide-y divide-slate-100">
            {recentActivities.map((item) => (
              <li key={item.id} className="py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#1E242B] truncate">
                    {item.title}
                  </div>
                  <div
                    className={`text-xs mt-0.5 ${item.hasError ? 'text-red-700' : 'text-[#52606D]'}`}
                  >
                    {item.detail}
                  </div>
                </div>
                <span className="text-[11px] text-[#52606D] whitespace-nowrap shrink-0 font-tabular">
                  {item.timeLabel}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* 8. Kitaplık ve Arşiv */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[#10243D]">Kitaplık ve Arşiv</h2>
            <p className="text-xs text-[#52606D] mt-0.5">
              Tüm kitaplar ve sayfalar bu cihazda otomatik saklanır
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNewBookForm((v) => !v)}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#10243D] hover:bg-[#183457] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <FolderPlus className="w-4 h-4 text-[#35C9B8]" />
              <span>Yeni Kitap Oluştur</span>
            </button>

            {projects.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setSelectMode((v) => !v);
                  setSelectedIds([]);
                }}
                className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  selectMode
                    ? 'border-[#087F73] bg-[#087F73]/10 text-[#087F73]'
                    : 'border-slate-200 bg-white text-[#1E242B] hover:bg-slate-50'
                }`}
              >
                <CheckSquare className="w-4 h-4" />
                <span>{selectMode ? 'Seçimi Kapat' : 'Toplu Seç'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Gelişmiş Yeni Kitap Oluşturma Formu */}
        {showNewBookForm && (
          <form
            onSubmit={handleCreateBook}
            className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#10243D]">Yeni Kitap Bilgileri</h3>
              <button
                type="button"
                onClick={resetNewBookForm}
                aria-label="Formu kapat"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#52606D] hover:bg-[#F4F6F8]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              {/* Kapak Görseli Seçici */}
              <div className="sm:col-span-3 flex sm:flex-col items-center gap-3">
                <button
                  type="button"
                  onClick={() => coverInputRef.current?.click()}
                  className="w-20 h-24 rounded-xl border border-dashed border-slate-300 bg-[#F4F6F8] hover:border-[#087F73] overflow-hidden flex flex-col items-center justify-center gap-1 text-[#52606D] shrink-0 transition-colors"
                >
                  {newBookCover ? (
                    <BlobImage
                      blob={newBookCover}
                      alt="Kapak önizleme"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <>
                      <ImageIcon className="w-5 h-5" />
                      <span className="text-[10px] font-medium">Kapak Seç</span>
                    </>
                  )}
                </button>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) setNewBookCover(f);
                    e.target.value = '';
                  }}
                />
                {newBookCover && (
                  <button
                    type="button"
                    onClick={() => setNewBookCover(undefined)}
                    className="text-[11px] text-[#52606D] hover:text-red-700 underline"
                  >
                    Kapağı Kaldır
                  </button>
                )}
              </div>

              {/* Form Alanları */}
              <div className="sm:col-span-9 space-y-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-[#52606D]">Kitap veya belge adı</span>
                  <input
                    type="text"
                    value={newBookTitle}
                    onChange={(e) => setNewBookTitle(e.target.value)}
                    placeholder="Örn. El-Mektûbât, Cilt 1"
                    autoFocus
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm text-[#1E242B] focus:border-[#087F73] focus:outline-none"
                  />
                </label>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Okuma Modu */}
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-[#52606D]">Okuma Modu</span>
                    <div className="grid grid-cols-2 p-1 bg-[#F4F6F8] rounded-xl">
                      <button
                        type="button"
                        onClick={() => setNewBookMode('standard')}
                        className={`min-h-[34px] text-xs font-semibold rounded-lg transition-colors ${
                          newBookMode === 'standard'
                            ? 'bg-white text-[#10243D] shadow-xs'
                            : 'text-[#52606D]'
                        }`}
                      >
                        Standart
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewBookMode('manuscript')}
                        className={`min-h-[34px] text-xs font-semibold rounded-lg transition-colors ${
                          newBookMode === 'manuscript'
                            ? 'bg-white text-[#087F73] shadow-xs'
                            : 'text-[#52606D]'
                        }`}
                      >
                        El Yazması
                      </button>
                    </div>
                  </div>

                  {/* Kaynak / Hedef Dil + Değiştirme */}
                  <div className="space-y-1">
                    <span className="text-xs font-medium text-[#52606D]">Kaynak → Hedef Dil</span>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={newBookSrc}
                        onChange={(e) => setNewBookSrc(e.target.value as SupportedLanguage)}
                        aria-label="Yeni kitap kaynak dili"
                        className="flex-1 min-w-0 min-h-[42px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#10243D]"
                      >
                        {SUPPORTED_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.shortLabel} · {l.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => {
                          const prev = newBookSrc;
                          setNewBookSrc(newBookTgt);
                          setNewBookTgt(prev);
                        }}
                        aria-label="Kaynak ve hedef dili değiştir"
                        className="min-w-[40px] min-h-[42px] flex items-center justify-center rounded-xl border border-slate-200 bg-[#F4F6F8] hover:bg-slate-200/70 text-[#52606D] shrink-0"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                      </button>
                      <select
                        value={newBookTgt}
                        onChange={(e) => setNewBookTgt(e.target.value as SupportedLanguage)}
                        aria-label="Yeni kitap hedef dili"
                        className="flex-1 min-w-0 min-h-[42px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-[#087F73]"
                      >
                        {SUPPORTED_LANGUAGES.map((l) => (
                          <option key={l.code} value={l.code}>
                            {l.shortLabel} · {l.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!newBookTitle.trim()}
                  onClick={() => submitNewBook('image')}
                  className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] disabled:opacity-45 text-xs font-semibold text-[#1E242B] flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-[#087F73]" />
                  <span>Oluştur ve Fotoğraf Ekle</span>
                </button>
                <button
                  type="button"
                  disabled={!newBookTitle.trim()}
                  onClick={() => submitNewBook('pdf')}
                  className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] disabled:opacity-45 text-xs font-semibold text-[#1E242B] flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FileUp className="w-3.5 h-3.5 text-[#087F73]" />
                  <span>Oluştur ve PDF Ekle</span>
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetNewBookForm}
                  className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 text-xs font-medium text-[#52606D] hover:bg-[#F4F6F8]"
                >
                  Vazgeç
                </button>
                <button
                  type="submit"
                  disabled={!newBookTitle.trim()}
                  className="min-h-[40px] px-4 rounded-xl bg-[#087F73] hover:bg-[#066A60] disabled:opacity-45 text-xs font-semibold text-white whitespace-nowrap"
                >
                  Kitabı Oluştur
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Search, Sort, View Switch & Filter Controls */}
        <div className="space-y-2.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#52606D] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Kitap, klasör veya etiket ara..."
                className="w-full min-h-[42px] pl-10 pr-9 rounded-xl border border-slate-200 bg-white text-sm text-[#1E242B] focus:border-[#087F73] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Aramayı temizle"
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-[#1E242B]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortKey)}
                aria-label="Kitapları sırala"
                className="min-h-[42px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-[#10243D]"
              >
                <option value="updated_desc">Son Güncellenen</option>
                <option value="title_asc">Ada Göre (A–Z)</option>
                <option value="pages_desc">En Çok Sayfa</option>
                <option value="pages_asc">En Az Sayfa</option>
              </select>

              <div className="inline-flex items-center p-1 bg-slate-200/60 rounded-xl" role="group" aria-label="Görünüm seçimi">
                <button
                  type="button"
                  onClick={() => changeViewMode('grid')}
                  aria-label="Izgara görünümü"
                  aria-pressed={viewMode === 'grid'}
                  className={`min-w-[36px] min-h-[34px] flex items-center justify-center rounded-lg transition-colors ${
                    viewMode === 'grid'
                      ? 'bg-white text-[#10243D] shadow-xs'
                      : 'text-[#52606D] hover:text-[#1E242B]'
                  }`}
                >
                  <LayoutGrid className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => changeViewMode('list')}
                  aria-label="Liste görünümü"
                  aria-pressed={viewMode === 'list'}
                  className={`min-w-[36px] min-h-[34px] flex items-center justify-center rounded-lg transition-colors ${
                    viewMode === 'list'
                      ? 'bg-white text-[#10243D] shadow-xs'
                      : 'text-[#52606D] hover:text-[#1E242B]'
                  }`}
                >
                  <List className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-xl overflow-x-auto max-w-full">
              {[
                { id: 'all' as const, label: 'Tümü' },
                { id: 'completed' as const, label: 'Hazır' },
                { id: 'pending' as const, label: 'Devam Eden' },
                { id: 'error' as const, label: 'Hatalı' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={`min-h-[34px] px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    filter === item.id
                      ? 'bg-white text-[#10243D] shadow-xs'
                      : 'text-[#52606D] hover:text-[#1E242B]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {availableFolders.length > 0 && (
              <select
                value={selectedFolder}
                onChange={(e) => setSelectedFolder(e.target.value)}
                aria-label="Klasöre göre filtrele"
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-[#1E242B]"
              >
                <option value="__all__">Tüm Klasörler</option>
                <option value="__none__">Klasörsüz</option>
                {availableFolders.map((folder) => (
                  <option key={folder} value={folder}>
                    {folder}
                  </option>
                ))}
              </select>
            )}

            {availableTags.length > 0 && (
              <select
                value={selectedTag}
                onChange={(e) => setSelectedTag(e.target.value)}
                aria-label="Etikete göre filtrele"
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium text-[#1E242B]"
              >
                <option value="__all__">Tüm Etiketler</option>
                {availableTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {/* Batch Action Bar */}
        {selectMode && selectedIds.length > 0 && (
          <div className="bg-[#10243D] text-white rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium font-tabular">
              {selectedIds.length} belge seçildi
              {selectedIds.length >= projects.length && ' (en az 1 belge korunur)'}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="min-h-[36px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium"
              >
                Temizle
              </button>
              <button
                type="button"
                onClick={handleBulkDelete}
                className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Seçilileri Sil</span>
              </button>
            </div>
          </div>
        )}

        {/* Documents Grid / List */}
        {filteredProjects.length === 0 ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 text-center space-y-3">
            <FileText className="w-8 h-8 text-[#52606D] mx-auto" />
            <p className="text-sm font-medium text-[#1E242B]">
              Arama veya filtreye uygun belge bulunamadı
            </p>
            <p className="text-xs text-[#52606D]">
              Filtreleri temizleyin veya yeni bir tarama başlatın.
            </p>
            {(query || filter !== 'all' || selectedFolder !== '__all__' || selectedTag !== '__all__') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setFilter('all');
                  setSelectedFolder('__all__');
                  setSelectedTag('__all__');
                }}
                className="sahife-press min-h-[38px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-xs font-semibold text-[#10243D]"
              >
                Filtreleri Temizle
              </button>
            )}
          </div>
        ) : viewMode === 'list' ? (
          <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden">
            {filteredProjects.map((proj) => {
              const s = summaries[proj.id] ?? { pageCount: 0, doneCount: 0, errorCount: 0 };
              const cover = proj.coverBlob ?? s.firstThumbnail;
              const isSelected = selectedIds.includes(proj.id);
              const progressPct =
                s.pageCount > 0 ? Math.round((s.doneCount / s.pageCount) * 100) : 0;
              return (
                <div
                  key={proj.id}
                  className={`flex items-center gap-3 p-3.5 transition-colors ${
                    isSelected ? 'bg-[#087F73]/[0.06]' : 'hover:bg-[#F4F6F8]/70'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      selectMode ? toggleSelect(proj.id) : onOpenProject(proj.id)
                    }
                    className="flex-1 min-w-0 flex items-center gap-3 text-left"
                  >
                    <div className="w-11 h-14 rounded-lg overflow-hidden bg-[#EEF2F5] border border-slate-200 flex items-center justify-center shrink-0">
                      {cover ? (
                        <BlobImage
                          blob={cover}
                          alt={proj.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <BookOpen className="w-5 h-5 text-[#52606D]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-sm font-semibold text-[#10243D] truncate">
                        {proj.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#52606D] font-tabular">
                        <span>{s.pageCount} sayfa</span>
                        <span aria-hidden="true">·</span>
                        <span>%{progressPct} OCR</span>
                        {proj.folder && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[#087F73]">
                              <Folder className="w-3 h-3" />
                              {proj.folder}
                            </span>
                          </>
                        )}
                        {(proj.tags ?? []).length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{(proj.tags ?? []).join(', ')}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </button>

                  {selectMode ? (
                    <button
                      type="button"
                      onClick={() => toggleSelect(proj.id)}
                      aria-label={`${proj.title} seç`}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#087F73] shrink-0"
                    >
                      {isSelected ? (
                        <CheckSquare className="w-5 h-5" />
                      ) : (
                        <Square className="w-5 h-5 text-[#52606D]" />
                      )}
                    </button>
                  ) : (
                    <div className="flex items-center gap-1 shrink-0">
                      {onUpdateProjectMeta && (
                        <button
                          type="button"
                          onClick={() => openMetaEditor(proj)}
                          aria-label={`${proj.title} klasör ve etiket düzenle`}
                          title="Klasör ve Etiketler"
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-[#10243D] hover:bg-slate-100"
                        >
                          <Tag className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={s.doneCount === 0}
                        onClick={() => onOpenExportForProject(proj.id)}
                        aria-label={`${proj.title} dışa aktar`}
                        title="Dışa Aktar"
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-[#10243D] hover:bg-slate-100 disabled:opacity-35"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => onDeleteProject(proj.id)}
                          aria-label={`${proj.title} sil`}
                          title="Sil"
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredProjects.map((proj) => {
              const s = summaries[proj.id] ?? {
                pageCount: 0,
                doneCount: 0,
                errorCount: 0,
              };
              const cover = proj.coverBlob ?? s.firstThumbnail;
              const isActive = proj.id === activeProjectId;
              const isSelected = selectedIds.includes(proj.id);
              const progressPct =
                s.pageCount > 0 ? Math.round((s.doneCount / s.pageCount) * 100) : 0;

              return (
                <article
                  key={proj.id}
                  className={`relative bg-white border rounded-2xl overflow-visible transition-colors ${
                    isSelected
                      ? 'border-[#087F73] ring-2 ring-[#087F73]/15'
                      : isActive
                        ? 'border-slate-300'
                        : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      selectMode ? toggleSelect(proj.id) : onOpenProject(proj.id)
                    }
                    className="relative aspect-[4/3] w-full rounded-t-2xl bg-[#EEF2F5] overflow-hidden flex items-center justify-center group text-left"
                  >
                    {cover ? (
                      <BlobImage
                        blob={cover}
                        alt={proj.title}
                        className="w-full h-full object-cover object-top group-hover:scale-[1.02] transition-transform duration-200"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-[#52606D]">
                        <BookOpen className="w-9 h-9" />
                        <span className="text-xs font-medium">Boş belge</span>
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#10243D]/80 via-[#10243D]/30 to-transparent pointer-events-none" />
                    <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-white text-xs font-tabular">
                      <span>{s.pageCount} sayfa</span>
                      {s.pageCount > 0 && <span>%{progressPct} OCR</span>}
                    </div>
                  </button>

                  <div className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {renamingId === proj.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleRenameSubmit(proj.id);
                            }}
                            className="flex items-center gap-1"
                          >
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              autoFocus
                              onBlur={() => handleRenameSubmit(proj.id)}
                              className="w-full min-h-[34px] px-2 rounded-lg border border-[#087F73] text-sm font-semibold text-[#1E242B] focus:outline-none"
                            />
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              selectMode ? toggleSelect(proj.id) : onOpenProject(proj.id)
                            }
                            className="text-left w-full"
                          >
                            <h3 className="text-sm font-semibold text-[#1E242B] truncate">
                              {proj.title}
                            </h3>
                          </button>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#52606D] font-tabular">
                          <span>{new Date(proj.updatedAt).toLocaleDateString('tr-TR')}</span>
                          <span aria-hidden="true">·</span>
                          <span>{s.doneCount}/{s.pageCount} okundu</span>
                        </div>
                        {(proj.folder || (proj.tags && proj.tags.length > 0)) && (
                          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#087F73] truncate">
                            {proj.folder && <span>{proj.folder}</span>}
                            {proj.folder && (proj.tags?.length ?? 0) > 0 && (
                              <span aria-hidden="true" className="text-[#52606D]">·</span>
                            )}
                            {proj.tags && proj.tags.length > 0 && (
                              <span className="text-[#52606D] truncate">
                                {proj.tags.join(', ')}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {selectMode ? (
                        <button
                          type="button"
                          onClick={() => toggleSelect(proj.id)}
                          aria-label={`${proj.title} seç`}
                          className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#087F73] hover:bg-[#087F73]/10 shrink-0"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-5 h-5" />
                          ) : (
                            <Square className="w-5 h-5 text-[#52606D]" />
                          )}
                        </button>
                      ) : (
                        <div className="relative shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setMenuOpenId((prev) =>
                                prev === proj.id ? null : proj.id,
                              )
                            }
                            aria-label={`${proj.title} işlem menüsü`}
                            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#52606D] hover:text-[#1E242B] hover:bg-[#F4F6F8] transition-colors"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>

                          {menuOpenId === proj.id && (
                            <div
                              onMouseLeave={() => setMenuOpenId(null)}
                              className="absolute right-0 bottom-11 z-20 w-48 rounded-xl bg-white border border-slate-200 shadow-lg py-1 text-xs font-medium text-[#1E242B]"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  onOpenProject(proj.id);
                                }}
                                className="w-full px-3 py-2.5 text-left hover:bg-[#F4F6F8] flex items-center gap-2"
                              >
                                <BookOpen className="w-3.5 h-3.5 text-[#52606D]" />
                                <span>Belgeyi Aç</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  setRenamingId(proj.id);
                                  setRenameDraft(proj.title);
                                }}
                                className="w-full px-3 py-2.5 text-left hover:bg-[#F4F6F8] flex items-center gap-2"
                              >
                                <FileText className="w-3.5 h-3.5 text-[#52606D]" />
                                <span>Yeniden Adlandır</span>
                              </button>
                              {onUpdateProjectMeta && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenId(null);
                                    openMetaEditor(proj);
                                  }}
                                  className="w-full px-3 py-2.5 text-left hover:bg-[#F4F6F8] flex items-center gap-2"
                                >
                                  <Tag className="w-3.5 h-3.5 text-[#52606D]" />
                                  <span>Klasör ve Etiketler</span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={s.doneCount === 0}
                                onClick={() => {
                                  setMenuOpenId(null);
                                  onOpenExportForProject(proj.id);
                                }}
                                className="w-full px-3 py-2.5 text-left hover:bg-[#F4F6F8] disabled:opacity-40 flex items-center gap-2"
                              >
                                <Download className="w-3.5 h-3.5 text-[#52606D]" />
                                <span>Dışa Aktar</span>
                              </button>
                              {projects.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenId(null);
                                    onDeleteProject(proj.id);
                                  }}
                                  className="w-full px-3 py-2.5 text-left hover:bg-red-50 text-red-700 flex items-center gap-2 border-t border-slate-100 mt-1 pt-2"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Sil</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {s.pageCount > 0 && (
                      <div className="w-full h-1 bg-[#F4F6F8] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#087F73] transition-[width] duration-200"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Folder & Tag Metadata Editor Modal */}
      {metaEditId && (
        <div
          className="fixed inset-0 z-50 bg-[#10243D]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setMetaEditId(null)}
        >
          <form
            onSubmit={saveMetaEditor}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl p-5 space-y-4 pb-safe sm:pb-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#10243D]">
                Klasör ve Etiketler
              </h3>
              <button
                type="button"
                onClick={() => setMetaEditId(null)}
                aria-label="Kapat"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#52606D] hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#1E242B]">Klasör</span>
              <input
                type="text"
                value={metaFolderDraft}
                onChange={(e) => setMetaFolderDraft(e.target.value)}
                placeholder="Örn. Fıkıh, Tefsir, Akademik"
                list="sahife-folders"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm text-[#1E242B]"
              />
              <datalist id="sahife-folders">
                {availableFolders.map((f) => (
                  <option key={f} value={f} />
                ))}
              </datalist>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-[#1E242B]">
                Etiketler (virgülle ayırın)
              </span>
              <input
                type="text"
                value={metaTagsDraft}
                onChange={(e) => setMetaTagsDraft(e.target.value)}
                placeholder="Örn. osmanlıca, el yazması, 2. bölüm"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm text-[#1E242B]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setMetaEditId(null)}
                className="sahife-press min-h-[42px] px-4 rounded-xl border border-slate-200 text-xs font-semibold text-[#1E242B]"
              >
                Vazgeç
              </button>
              <button
                type="submit"
                className="sahife-press min-h-[42px] px-5 rounded-xl bg-[#087F73] hover:bg-[#06665C] text-xs font-semibold text-white"
              >
                Kaydet
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
