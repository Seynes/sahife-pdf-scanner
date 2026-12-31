import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  tone: 'success' | 'error' | 'info';
  text: string;
}

interface ToastBannerProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function ToastBanner({ toast, onDismiss }: ToastBannerProps) {
  if (!toast) return null;

  const styles =
    toast.tone === 'success'
      ? 'bg-[#10243D] text-white border-[#10243D]'
      : toast.tone === 'error'
        ? 'bg-red-800 text-white border-red-900'
        : 'bg-slate-800 text-white border-slate-700';

  const Icon =
    toast.tone === 'success'
      ? CheckCircle2
      : toast.tone === 'error'
        ? AlertTriangle
        : Info;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 md:bottom-6 inset-x-4 md:left-auto md:right-6 md:max-w-sm z-[70] pointer-events-none flex justify-center md:justify-end"
    >
      <div
        className={`pointer-events-auto animate-toast-in w-full flex items-center gap-2.5 px-4 py-3 rounded-xl border shadow-lg text-sm font-medium ${styles}`}
      >
        <Icon
          className={`w-4 h-4 shrink-0 ${
            toast.tone === 'success'
              ? 'text-[#35C9B8]'
              : toast.tone === 'error'
                ? 'text-red-200'
                : 'text-sky-200'
          }`}
        />
        <span className="flex-1 leading-snug">{toast.text}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Bildirimi kapat"
          className="min-w-[32px] min-h-[32px] -mr-1.5 flex items-center justify-center rounded-lg hover:bg-white/10 transition-colors shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
