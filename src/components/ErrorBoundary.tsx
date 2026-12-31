import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Beklenmeyen render hatalarında tüm uygulamanın beyaz ekranda kalmasını
 * önler. Kullanıcının IndexedDB üzerindeki kayıtlı kitaplarına dokunmaz.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Beklenmeyen bir arayüz hatası oluştu.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Sahife ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-[#F4F6F8] text-[#1E242B] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4 text-center">
          <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-700 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-[#10243D]">
              Uygulama geçici bir hatayla karşılaştı
            </h1>
            <p className="text-sm text-[#52606D] leading-relaxed">
              Cihazınızda kayıtlı kitaplar ve taranmış sayfalar korunmuştur.
            </p>
            {this.state.message && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-100 rounded-xl px-3 py-2 break-words">
                {this.state.message}
              </p>
            )}
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-sm font-semibold text-[#10243D] transition-colors"
            >
              Tekrar Dene
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#087F73] hover:bg-[#06665C] text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Sayfayı Yenile</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
