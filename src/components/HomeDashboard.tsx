import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Camera,
  CheckSquare,
  Download,
  FileText,
  FileUp,
  FolderPlus,
  Image as ImageIcon,
  MoreVertical,
  Play,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { BookProject } from '../types';
import { BlobImage } from './BlobImage';

export interface ProjectSummary {
  pageCount: number;
  doneCount: number;
  errorCount: number;
  firstThumbnail?: Blob;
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
  onCreateProject: (title: string) => void;
  onRenameProject: (projectId: string, newTitle: string) => void;
  onDeleteProject: (projectId: string) => void;
  onBulkDeleteProjects: (projectIds: string[]) => void;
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
  onDeleteProject,
  onBulkDeleteProjects,
}: HomeDashboardProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'completed' | 'pending'>('all');
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [newBookTitle, setNewBookTitle] = useState('');
  const [showNewBookInput, setShowNewBookInput] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];
  const activeSummary = activeProject
    ? summaries[activeProject.id] ?? { pageCount: 0, doneCount: 0, errorCount: 0 }
    : { pageCount: 0, doneCount: 0, errorCount: 0 };

  const totals = useMemo(() => {
    let totalPages = 0;
    let totalDone = 0;
    for (const p of projects) {
      const s = summaries[p.id];
      if (s) {
        totalPages += s.pageCount;
        totalDone += s.doneCount;
      }
    }
    return {
      books: projects.length,
      pages: totalPages,
      done: totalDone,
    };
  }, [projects, summaries]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...projects]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .filter((proj) => {
        if (q && !proj.title.toLowerCase().includes(q)) return false;
        const s = summaries[proj.id] ?? { pageCount: 0, doneCount: 0, errorCount: 0 };
        if (filter === 'completed') {
          return s.pageCount > 0 && s.doneCount === s.pageCount;
        }
        if (filter === 'pending') {
          return s.pageCount === 0 || s.doneCount < s.pageCount;
        }
        return true;
      });
  }, [filter, projects, query, summaries]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBulkDelete = () => {
    if (selectedIds.length === 0) return;
    // Always preserve at least one book project
    const maxDeletable = projects.length - 1;
    const toDelete = selectedIds.slice(0, maxDeletable);
    if (toDelete.length === 0) return;
    onBulkDeleteProjects(toDelete);
    setSelectedIds([]);
    setSelectMode(false);
  };

  const handleCreateBook = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newBookTitle.trim();
    if (!trimmed) return;
    onCreateProject(trimmed);
    setNewBookTitle('');
    setShowNewBookInput(false);
  };

  const handleRenameSubmit = (projectId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameProject(projectId, trimmed);
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  return (
    <div className="space-y-6">
      {/* Primary Action Strip (Deep Navy + Teal Focal Anchor) */}
      <section className="rounded-2xl bg-[#0F2540] text-white p-5 sm:p-7 shadow-sm">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-7 space-y-2.5">
            <p className="text-xs font-medium text-teal-300 tracking-wide">
              Sahife · Dijital Kitap Arşivi
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
              Kitapları ve el yazmalarını net metne dönüştürün
            </h1>
            <p className="text-sm text-slate-300 max-w-lg leading-relaxed">
              Türkçe ve harekeli Arapça (RTL) birebir OCR, kenar düzeltme ve ardışık AR → TR çıktı.
            </p>

            {/* Unboxed Summary Row */}
            <div className="pt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 font-tabular">
              <span>{totals.books} kitap</span>
              <span aria-hidden="true">·</span>
              <span>{totals.pages} sayfa</span>
              <span aria-hidden="true">·</span>
              <span>{totals.done} okundu</span>
            </div>
          </div>

          {/* Primary Actions: Tara / İçe Aktar */}
          <div className="lg:col-span-5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onStartNewScan}
              className="col-span-2 min-h-[52px] px-5 py-3 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
            >
              <Camera className="w-5 h-5" />
              <span>Tara</span>
            </button>

            <button
              type="button"
              onClick={onImportImages}
              className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ImageIcon className="w-4 h-4 text-teal-300 shrink-0" />
              <span>Görsel İçe Aktar</span>
            </button>

            <button
              type="button"
              onClick={onImportPdf}
              className="min-h-[46px] px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <FileUp className="w-4 h-4 text-teal-300 shrink-0" />
              <span>PDF İçe Aktar</span>
            </button>

            {onImportJson && (
              <button
                type="button"
                onClick={onImportJson}
                className="col-span-2 text-[11px] font-medium text-teal-200 hover:text-white underline underline-offset-2 text-center py-0.5 transition-colors"
              >
                veya .sahife.json paketi aç
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Active Document & OCR Operations Shortcut */}
      {activeProject && (
        <section className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-16 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shrink-0 flex items-center justify-center">
              {activeSummary.firstThumbnail ? (
                <BlobImage
                  blob={activeSummary.firstThumbnail}
                  alt={activeProject.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <BookOpen className="w-5 h-5 text-slate-400" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-medium text-teal-700">Son Çalışılan Belge</div>
              <h2 className="text-base font-semibold text-slate-900 truncate">
                {activeProject.title}
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-tabular">
                <span>{activeSummary.pageCount} sayfa</span>
                <span aria-hidden="true">·</span>
                <span>{activeSummary.doneCount} okundu</span>
                {activeSummary.errorCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-red-700 font-medium">
                      {activeSummary.errorCount} hatalı
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenProject(activeProject.id)}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <span>Sayfaları Aç</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              disabled={activeSummary.pageCount === 0}
              onClick={onOpenActiveOcr}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#0F2540] hover:bg-[#163459] disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>OCR İşlemleri</span>
            </button>
          </div>
        </section>
      )}

      {/* Library & Archive Section */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Kitaplık ve Arşiv</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Son taranan ve kullanılan belgeler cihazınızda otomatik saklanır
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowNewBookInput((v) => !v)}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <FolderPlus className="w-4 h-4 text-teal-700" />
              <span>Yeni Belge</span>
            </button>

            {projects.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setSelectMode((v) => !v);
                  setSelectedIds([]);
                }}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  selectMode
                    ? 'border-teal-700 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <CheckSquare className="w-4 h-4" />
                <span>{selectMode ? 'Seçimi Kapat' : 'Toplu Seç'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Inline New Book Form */}
        {showNewBookInput && (
          <form
            onSubmit={handleCreateBook}
            className="bg-white border border-slate-200 rounded-2xl p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <input
              type="text"
              value={newBookTitle}
              onChange={(e) => setNewBookTitle(e.target.value)}
              placeholder="Kitap veya belge adı girin..."
              autoFocus
              className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={!newBookTitle.trim()}
                className="flex-1 sm:flex-none min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-45 text-xs font-semibold text-white whitespace-nowrap"
              >
                Oluştur
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowNewBookInput(false);
                  setNewBookTitle('');
                }}
                className="min-h-[42px] px-3 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Vazgeç
              </button>
            </div>
          </form>
        )}

        {/* Search & Filter Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Belge veya kitap ara..."
              className="w-full min-h-[42px] pl-10 pr-9 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Aramayı temizle"
                className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[30px] min-h-[30px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-xl self-start sm:self-auto">
            {[
              { id: 'all' as const, label: 'Tümü' },
              { id: 'completed' as const, label: 'OCR Tamamlanan' },
              { id: 'pending' as const, label: 'Devam Eden' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`min-h-[34px] px-3 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  filter === item.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Batch Action Bar */}
        {selectMode && selectedIds.length > 0 && (
          <div className="bg-[#0F2540] text-white rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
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

        {/* Documents Grid */}
        {filteredProjects.length === 0 ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-8 text-center space-y-2">
            <FileText className="w-8 h-8 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-800">
              Arama veya filtreye uygun belge bulunamadı
            </p>
            <p className="text-xs text-slate-500">
              Filtreleri temizleyin veya yeni bir tarama başlatın.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredProjects.map((proj) => {
              const s = summaries[proj.id] ?? {
                pageCount: 0,
                doneCount: 0,
                errorCount: 0,
              };
              const isActive = proj.id === activeProjectId;
              const isSelected = selectedIds.includes(proj.id);
              const progressPct =
                s.pageCount > 0 ? Math.round((s.doneCount / s.pageCount) * 100) : 0;

              return (
                <article
                  key={proj.id}
                  className={`relative bg-white border rounded-2xl overflow-visible transition-colors ${
                    isSelected
                      ? 'border-teal-700 ring-2 ring-teal-700/15'
                      : isActive
                        ? 'border-slate-300 shadow-xs'
                        : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {/* Thumbnail Area */}
                  <button
                    type="button"
                    onClick={() =>
                      selectMode ? toggleSelect(proj.id) : onOpenProject(proj.id)
                    }
                    className="relative aspect-[4/3] w-full rounded-t-2xl bg-[#EEF2F5] overflow-hidden flex items-center justify-center group text-left"
                  >
                    {s.firstThumbnail ? (
                      <BlobImage
                        blob={s.firstThumbnail}
                        alt={proj.title}
                        className="w-full h-full object-cover object-top group-hover:scale-[1.02] transition-transform duration-200"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-slate-400">
                        <BookOpen className="w-9 h-9" />
                        <span className="text-xs font-medium">Boş belge</span>
                      </div>
                    )}
                    <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#0F2540]/75 via-[#0F2540]/25 to-transparent pointer-events-none" />
                    <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-white text-xs font-tabular">
                      <span>{s.pageCount} sayfa</span>
                      {s.pageCount > 0 && <span>%{progressPct} OCR</span>}
                    </div>
                  </button>

                  {/* Card Footer */}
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
                              className="w-full min-h-[34px] px-2 rounded-lg border border-teal-700 text-sm font-semibold text-slate-900 focus:outline-none"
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
                            <h3 className="text-sm font-semibold text-slate-900 truncate">
                              {proj.title}
                            </h3>
                          </button>
                        )}
                        <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 font-tabular">
                          <span>{new Date(proj.updatedAt).toLocaleDateString('tr-TR')}</span>
                          <span aria-hidden="true">·</span>
                          <span>{s.doneCount}/{s.pageCount} okundu</span>
                        </div>
                      </div>

                      {selectMode ? (
                        <button
                          type="button"
                          onClick={() => toggleSelect(proj.id)}
                          aria-label={`${proj.title} seç`}
                          className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-teal-700 hover:bg-teal-50 shrink-0"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-5 h-5" />
                          ) : (
                            <Square className="w-5 h-5 text-slate-400" />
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
                            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>

                          {menuOpenId === proj.id && (
                            <div
                              onMouseLeave={() => setMenuOpenId(null)}
                              className="absolute right-0 bottom-10 z-20 w-44 rounded-xl bg-white border border-slate-200 shadow-lg py-1 text-xs font-medium text-slate-700"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  onOpenProject(proj.id);
                                }}
                                className="w-full px-3 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2"
                              >
                                <BookOpen className="w-3.5 h-3.5 text-slate-500" />
                                <span>Belgeyi Aç</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  setRenamingId(proj.id);
                                  setRenameDraft(proj.title);
                                }}
                                className="w-full px-3 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2"
                              >
                                <FileText className="w-3.5 h-3.5 text-slate-500" />
                                <span>Yeniden Adlandır</span>
                              </button>
                              <button
                                type="button"
                                disabled={s.doneCount === 0}
                                onClick={() => {
                                  setMenuOpenId(null);
                                  onOpenExportForProject(proj.id);
                                }}
                                className="w-full px-3 py-2.5 text-left hover:bg-slate-50 disabled:opacity-40 flex items-center gap-2"
                              >
                                <Download className="w-3.5 h-3.5 text-slate-500" />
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

                    {/* Subtle OCR Progress Hairline */}
                    {s.pageCount > 0 && (
                      <div className="w-full h-1 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-teal-600 transition-[width] duration-200"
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
    </div>
  );
}
