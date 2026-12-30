import { useState } from 'react';
import { Book, Plus, Trash2, X } from 'lucide-react';
import type { BookProject } from '../types';

interface ProjectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: BookProject[];
  activeProjectId: string;
  pageCounts: Record<string, number>;
  onSelectProject: (id: string) => void;
  onCreateProject: (title: string) => void;
  onDeleteProject: (id: string) => void;
}

export function ProjectsModal({
  isOpen,
  onClose,
  projects,
  activeProjectId,
  pageCounts,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
}: ProjectsModalProps) {
  const [newTitle, setNewTitle] = useState('');

  if (!isOpen) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    onCreateProject(trimmed);
    setNewTitle('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F2540]/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />

        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-[#1E242B]">Kitaplığım</h2>
            <p className="text-xs text-slate-500 mt-0.5">Belgeler bu cihazda otomatik kaydedilir</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-[#1E242B] hover:bg-slate-100 transition-colors"
            aria-label="Kapat"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
          <form onSubmit={handleCreate} className="flex items-center gap-2">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Yeni belge veya kitap adı..."
              className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm text-[#1E242B] focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600"
            />
            <button
              type="submit"
              disabled={!newTitle.trim()}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-40 text-white text-sm font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Oluştur</span>
            </button>
          </form>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {projects.map((proj) => {
              const isActive = proj.id === activeProjectId;
              const count = pageCounts[proj.id] ?? 0;
              return (
                <div
                  key={proj.id}
                  className={`flex items-center justify-between gap-3 p-3.5 transition-colors ${
                    isActive ? 'bg-teal-50/70' : 'bg-white hover:bg-[#F5F7F9]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectProject(proj.id);
                      onClose();
                    }}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left min-h-[44px]"
                  >
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        isActive ? 'bg-[#0F2540] text-white' : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      <Book className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#1E242B] truncate">
                        {proj.title}
                      </div>
                      <div className="text-xs text-slate-500 font-tabular">
                        {count} sayfa · {new Date(proj.updatedAt).toLocaleDateString('tr-TR')}
                      </div>
                    </div>
                  </button>

                  {projects.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteProject(proj.id)}
                      className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                      aria-label={`${proj.title} kitabını sil`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
