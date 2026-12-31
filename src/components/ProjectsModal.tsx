import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Book,
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  exportFullBackup,
  parseBackupFileJson,
  restoreValidatedBackup,
  triggerBackupDownload,
  validateFullBackup,
  type BackupUserSettings,
  type BackupValidationReport,
} from '../lib/backupEngine';
import { getUserFacingErrorMessage } from '../lib/errors';
import { inspectStorageHealth, type StorageHealthReport } from '../lib/storage';
import type { BookProject } from '../types';
import { BlobImage } from './BlobImage';

interface ProjectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  projects: BookProject[];
  activeProjectId: string;
  pageCounts: Record<string, number>;
  currentSettings?: BackupUserSettings;
  onSelectProject: (id: string) => void;
  onCreateProject: (title: string) => void;
  onDeleteProject: (id: string) => void;
  onLibraryRestored?: () => Promise<void> | void;
  onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ProjectsModal({
  isOpen,
  onClose,
  projects,
  activeProjectId,
  pageCounts,
  currentSettings,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
  onLibraryRestored,
  onNotify,
}: ProjectsModalProps) {
  const [newTitle, setNewTitle] = useState('');
  const [isWorking, setIsWorking] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [pendingBackupRaw, setPendingBackupRaw] = useState<unknown>(null);
  const [pendingReport, setPendingReport] = useState<BackupValidationReport | null>(null);
  const [healthReport, setHealthReport] = useState<StorageHealthReport | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    onCreateProject(trimmed);
    setNewTitle('');
    onClose();
  };

  const handleExportBackup = async (includeImages: boolean) => {
    setBackupError(null);
    setIsWorking(true);
    setProgressText(
      includeImages ? 'Tam yedek hazırlanıyor...' : 'Hafif yedek hazırlanıyor...',
    );
    try {
      const backup = await exportFullBackup({
        includeImages,
        settings: currentSettings,
        onProgress: (label, cur, total) => {
          setProgressText(`${label} (${cur}/${total})`);
        },
      });
      const { fileName, byteSize } = triggerBackupDownload(backup);
      onNotify?.(
        'success',
        `Yedek oluşturuldu: ${fileName} (${formatBytes(byteSize)}).`,
      );
    } catch (err) {
      const msg = getUserFacingErrorMessage(err, 'Yedek oluşturulamadı.');
      setBackupError(msg);
      onNotify?.('error', msg);
    } finally {
      setIsWorking(false);
      setProgressText(null);
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;

    setBackupError(null);
    setPendingReport(null);
    setPendingBackupRaw(null);
    setIsWorking(true);
    setProgressText('Yedek dosyası ve bütünlük hash kontrolü yapılıyor...');

    try {
      const parsed = await parseBackupFileJson(file);
      const report = await validateFullBackup(parsed);
      setPendingBackupRaw(parsed);
      setPendingReport(report);
      if (!report.ok) {
        setBackupError(report.errors[0] || 'Yedek dosyası doğrulanamadı.');
      }
    } catch (err) {
      const msg = getUserFacingErrorMessage(err, 'Yedek dosyası okunamadı.');
      setBackupError(msg);
    } finally {
      setIsWorking(false);
      setProgressText(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingReport?.ok || pendingBackupRaw === null) return;
    setBackupError(null);
    setIsWorking(true);
    setProgressText('Yedek doğrulanmış işlemle geri yükleniyor...');
    try {
      const result = await restoreValidatedBackup(pendingBackupRaw, 'merge');
      setPendingBackupRaw(null);
      setPendingReport(null);
      await onLibraryRestored?.();
      onNotify?.(
        'success',
        `${result.projectCount} kitap ve ${result.pageCount} sayfa güvenle geri yüklendi.`,
      );
    } catch (err) {
      const msg = getUserFacingErrorMessage(
        err,
        'Geri yükleme tamamlanamadı; mevcut verileriniz korundu.',
      );
      setBackupError(msg);
      onNotify?.('error', msg);
    } finally {
      setIsWorking(false);
      setProgressText(null);
    }
  };

  const handleRunHealthCheck = async () => {
    setBackupError(null);
    setIsWorking(true);
    setProgressText('Yerel veritabanı salt okunur taranıyor...');
    try {
      const report = await inspectStorageHealth();
      setHealthReport(report);
    } catch (err) {
      setBackupError(getUserFacingErrorMessage(err, 'Bütünlük taraması yapılamadı.'));
    } finally {
      setIsWorking(false);
      setProgressText(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#10243D]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-xl overflow-hidden pb-safe sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />

        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-[#10243D]">
              Kitaplığım ve Yedekleme
            </h2>
            <p className="text-xs text-[#52606D] mt-0.5">
              Belgeler bu cihazda otomatik ve işlem güvenli kaydedilir
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#52606D] hover:text-[#1E242B] hover:bg-slate-100 transition-colors"
            aria-label="Kapat"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[75vh] overflow-y-auto">
          <form onSubmit={handleCreate} className="flex items-center gap-2">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Yeni belge veya kitap adı..."
              className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm text-[#1E242B] focus:outline-none focus:ring-2 focus:ring-[#087F73]/20 focus:border-[#087F73]"
            />
            <button
              type="submit"
              disabled={!newTitle.trim()}
              className="min-h-[44px] px-4 rounded-xl bg-[#087F73] hover:bg-[#06665C] disabled:opacity-40 text-white text-sm font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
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
                    isActive ? 'bg-[#087F73]/[0.07]' : 'bg-white hover:bg-[#F4F6F8]'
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
                    {proj.coverBlob ? (
                      <div className="w-9 h-11 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shrink-0">
                        <BlobImage
                          blob={proj.coverBlob}
                          alt={proj.title}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ) : (
                      <div
                        className={`w-9 h-11 rounded-lg flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-[#10243D] text-white'
                            : 'bg-slate-100 text-[#52606D]'
                        }`}
                      >
                        <Book className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#1E242B] truncate">
                        {proj.title}
                      </div>
                      <div className="text-xs text-[#52606D] font-tabular">
                        {count} sayfa ·{' '}
                        {new Date(proj.updatedAt).toLocaleDateString('tr-TR')}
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

          {/* Data Security & Disaster Recovery */}
          <section className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#10243D]">
                <ShieldCheck className="w-4 h-4 text-[#087F73]" />
                <span>Yedekleme ve Veri Güvenliği</span>
              </div>
              <button
                type="button"
                disabled={isWorking}
                onClick={() => void handleRunHealthCheck()}
                className="text-xs font-semibold text-[#087F73] hover:underline disabled:opacity-50 flex items-center gap-1"
              >
                <HardDrive className="w-3.5 h-3.5" />
                <span>Bütünlük Tara</span>
              </button>
            </div>

            <p className="text-xs text-[#52606D] leading-relaxed">
              Tam yedek tüm kitapları, sayfa görsellerini, OCR metinlerini,
              çevirileri ve tercihlerinizi SHA-256 doğrulama özetiyle paketler.
              Geri yükleme varsayılan olarak mevcut verilerinizi silmeden
              birleştirir.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={isWorking}
                onClick={() => void handleExportBackup(true)}
                className="min-h-[44px] px-3 rounded-xl bg-[#10243D] hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>Tam Yedek</span>
              </button>
              <button
                type="button"
                disabled={isWorking}
                onClick={() => void handleExportBackup(false)}
                className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] disabled:opacity-50 text-[#10243D] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5 shrink-0 text-[#52606D]" />
                <span>Hafif Yedek</span>
              </button>
              <button
                type="button"
                disabled={isWorking}
                onClick={() => backupInputRef.current?.click()}
                className="min-h-[44px] px-3 rounded-xl border border-[#087F73]/30 bg-[#087F73]/5 hover:bg-[#087F73]/10 disabled:opacity-50 text-[#087F73] text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>Geri Yükle</span>
              </button>
            </div>

            <input
              ref={backupInputRef}
              type="file"
              accept=".json,.sahife-backup.json,application/json"
              onChange={(e) => void handleSelectRestoreFile(e)}
              className="hidden"
            />

            {progressText && (
              <div className="px-3 py-2.5 rounded-xl bg-[#F4F6F8] border border-slate-200 text-xs text-[#10243D] flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#087F73] shrink-0" />
                <span>{progressText}</span>
              </div>
            )}

            {backupError && (
              <div
                role="alert"
                className="px-3 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{backupError}</span>
              </div>
            )}

            {pendingReport && (
              <div
                className={`p-3.5 rounded-xl border space-y-2.5 text-xs ${
                  pendingReport.ok
                    ? 'bg-teal-50/60 border-teal-200 text-[#10243D]'
                    : 'bg-red-50/70 border-red-200 text-red-900'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span className="flex items-center gap-1.5">
                    {pendingReport.ok ? (
                      <CheckCircle2 className="w-4 h-4 text-[#087F73]" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-600" />
                    )}
                    {pendingReport.ok
                      ? 'Yedek doğrulandı — geri yüklemeye hazır'
                      : 'Yedek reddedildi — mevcut verileriniz korundu'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingBackupRaw(null);
                      setPendingReport(null);
                      setBackupError(null);
                    }}
                    className="text-[11px] underline text-[#52606D]"
                  >
                    Kapat
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-[#52606D] font-tabular">
                  <span>Kitap: {pendingReport.projectCount}</span>
                  <span>Sayfa: {pendingReport.pageCount}</span>
                  <span>Görsel: {pendingReport.imageCount}</span>
                  <span>
                    Hash: {pendingReport.hashVerified ? 'Doğrulandı' : 'Geçersiz'}{' '}
                    {pendingReport.hashAlgorithm
                      ? `(${pendingReport.hashAlgorithm.toUpperCase()})`
                      : ''}
                  </span>
                </div>

                {pendingReport.warnings.map((w, idx) => (
                  <p key={idx} className="text-[11px] text-amber-800">
                    • {w}
                  </p>
                ))}
                {pendingReport.errors.map((errText, idx) => (
                  <p key={idx} className="text-[11px] text-red-700 font-medium">
                    • {errText}
                  </p>
                ))}

                {pendingReport.ok && (
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isWorking}
                      onClick={() => void handleConfirmRestore()}
                      className="min-h-[40px] px-4 rounded-xl bg-[#087F73] hover:bg-[#06665C] disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                    >
                      Birleştirerek Geri Yükle
                    </button>
                  </div>
                )}
              </div>
            )}

            {healthReport && (
              <div
                className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                  healthReport.ok
                    ? 'bg-[#F4F6F8] border-slate-200 text-[#10243D]'
                    : 'bg-amber-50/70 border-amber-200 text-amber-900'
                }`}
              >
                <div className="font-semibold flex items-center gap-1.5">
                  {healthReport.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-[#087F73]" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                  )}
                  <span>
                    {healthReport.ok
                      ? 'Yerel kitaplık sağlıklı'
                      : 'Dikkat gerektiren kayıtlar bulundu'}
                  </span>
                </div>
                <div className="text-[11px] text-[#52606D] font-tabular">
                  {healthReport.projectCount} kitap · {healthReport.pageCount} sayfa ·{' '}
                  {formatBytes(healthReport.estimatedImageBytes)} görsel
                  {healthReport.storageQuotaBytes
                    ? ` / Kota: ${formatBytes(healthReport.storageQuotaBytes)}`
                    : ''}
                </div>
                {healthReport.issues.map((issue, idx) => (
                  <p key={idx} className="text-[11px]">
                    • {issue}
                  </p>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
