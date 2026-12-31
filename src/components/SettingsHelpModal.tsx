import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Globe,
  HelpCircle,
  Info,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { APP_BUILD_CHANNEL, APP_VERSION } from '../lib/i18n';
import { useI18n } from '../lib/i18nContext';
import type { OcrMode } from '../types';

export type SettingsTab = 'general' | 'help' | 'privacy' | 'version';

interface SettingsHelpModalProps {
  isOpen: boolean;
  initialTab?: SettingsTab;
  onClose: () => void;
  defaultOcrMode: OcrMode;
  onChangeDefaultOcrMode: (mode: OcrMode) => void;
  onOpenBackup: () => void;
  onReplayOnboarding: () => void;
  onNotify?: (type: 'success' | 'error' | 'info', text: string) => void;
}

export function SettingsHelpModal({
  isOpen,
  initialTab = 'general',
  onClose,
  defaultOcrMode,
  onChangeDefaultOcrMode,
  onOpenBackup,
  onReplayOnboarding,
  onNotify,
}: SettingsHelpModalProps) {
  const { locale, dir, locales, setLocale, t, formatDate, formatNumber } = useI18n();
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [versionChecked, setVersionChecked] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const sampleDate = formatDate(new Date('2026-12-31T12:00:00Z'));
  const sampleNumber = formatNumber(12450.75, { maximumFractionDigits: 2 });

  const handleCopyDiagnostics = async () => {
    const summary = [
      `Sahife v${APP_VERSION} (${APP_BUILD_CHANNEL})`,
      `Locale: ${locale} (${dir.toUpperCase()})`,
      `Network: ${isOnline ? 'online' : 'offline'}`,
      `DefaultOCR: ${defaultOcrMode}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(summary);
      onNotify?.('success', t('help.diagnosticsCopied'));
    } catch {
      onNotify?.('info', summary.replace(/\n/g, ' · '));
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof Globe }> = [
    { id: 'general', label: t('settings.tab.general'), icon: Globe },
    { id: 'help', label: t('settings.tab.help'), icon: HelpCircle },
    { id: 'privacy', label: t('settings.tab.privacy'), icon: ShieldCheck },
    { id: 'version', label: t('settings.tab.version'), icon: Info },
  ];

  return (
    <div
      className="fixed inset-0 z-[60] bg-[#10243D]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden pb-safe sm:pb-0 flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="min-w-0">
            <h2
              id="settings-modal-title"
              className="text-base font-semibold text-[#10243D] truncate"
            >
              {t('settings.title')}
            </h2>
            <p className="text-xs text-[#52606D] mt-0.5 truncate">
              {t('settings.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('a11y.close')}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[#52606D] hover:text-[#1E242B] hover:bg-slate-100 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Accessible Tab Bar */}
        <div
          role="tablist"
          aria-label={t('settings.title')}
          className="px-5 pt-2 border-b border-slate-200 flex items-center gap-1 overflow-x-auto shrink-0"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[44px] px-3 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  selected
                    ? 'border-[#087F73] text-[#10243D]'
                    : 'border-transparent text-[#52606D] hover:text-[#10243D]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-sm">
          {activeTab === 'general' && (
            <>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-sm font-semibold text-[#10243D]">
                    {t('settings.languageLabel')}
                  </label>
                  <span className="text-xs font-medium text-[#087F73] font-tabular">
                    {t('settings.directionBadge', { dir: dir.toUpperCase() })}
                  </span>
                </div>
                <p className="text-xs text-[#52606D]">{t('settings.languageDesc')}</p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {locales.map((item) => {
                    const active = item.code === locale;
                    return (
                      <button
                        key={item.code}
                        type="button"
                        onClick={() => setLocale(item.code)}
                        aria-pressed={active}
                        className={`min-h-[48px] px-3.5 rounded-xl border text-start flex items-center justify-between gap-2 transition-colors ${
                          active
                            ? 'border-[#087F73] bg-[#087F73]/[0.07] text-[#10243D]'
                            : 'border-slate-200 bg-white hover:bg-[#F4F6F8] text-[#1E242B]'
                        }`}
                      >
                        <span className={`font-semibold text-sm ${item.fontClass ?? ''}`}>
                          {item.nativeName}
                        </span>
                        <span className="text-[11px] text-[#52606D] uppercase font-tabular">
                          {item.code} · {item.dir.toUpperCase()}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F4F6F8] border border-slate-200 space-y-1.5">
                <div className="text-xs font-semibold text-[#10243D]">
                  {t('settings.formatPreview')}
                </div>
                <div className="flex flex-wrap items-center gap-4 text-xs text-[#52606D]">
                  <span>
                    {t('settings.sampleDateLabel')}:{' '}
                    <strong className="text-[#10243D]">{sampleDate}</strong>
                  </span>
                  <span>
                    {t('settings.sampleNumberLabel')}:{' '}
                    <strong className="text-[#10243D]">{sampleNumber}</strong>
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-sm font-semibold text-[#10243D]">
                  {t('settings.defaultOcrMode')}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => onChangeDefaultOcrMode('standard')}
                    aria-pressed={defaultOcrMode === 'standard'}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                      defaultOcrMode === 'standard'
                        ? 'border-[#087F73] bg-[#087F73]/[0.07] text-[#10243D]'
                        : 'border-slate-200 bg-white text-[#52606D] hover:bg-[#F4F6F8]'
                    }`}
                  >
                    {t('settings.ocrStandard')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeDefaultOcrMode('manuscript')}
                    aria-pressed={defaultOcrMode === 'manuscript'}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors ${
                      defaultOcrMode === 'manuscript'
                        ? 'border-[#087F73] bg-[#087F73]/[0.07] text-[#10243D]'
                        : 'border-slate-200 bg-white text-[#52606D] hover:bg-[#F4F6F8]'
                    }`}
                  >
                    {t('settings.ocrManuscript')}
                  </button>
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#10243D]">
                  {isOnline ? (
                    <Wifi className="w-4 h-4 text-[#087F73]" />
                  ) : (
                    <WifiOff className="w-4 h-4 text-amber-700" />
                  )}
                  <span>{t('settings.localFirstTitle')}</span>
                </div>
                <p className="text-xs text-[#52606D] leading-relaxed">
                  {t('settings.localFirstDesc')}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div>
                  <div className="text-xs font-semibold text-[#10243D]">
                    {t('settings.onboardingTitle')}
                  </div>
                  <div className="text-[11px] text-[#52606D]">
                    {t('settings.onboardingDesc')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onReplayOnboarding();
                  }}
                  className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-xs font-semibold text-[#10243D] transition-colors"
                >
                  {t('action.replayOnboarding')}
                </button>
              </div>
            </>
          )}

          {activeTab === 'help' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <h3 className="text-sm font-semibold text-[#10243D]">
                  {t('help.quickGuideTitle')}
                </h3>
                <ul className="space-y-2 text-xs text-[#52606D] leading-relaxed">
                  <li>{t('help.step1')}</li>
                  <li>{t('help.step2')}</li>
                  <li>{t('help.step3')}</li>
                  <li>{t('help.step4')}</li>
                </ul>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F4F6F8] border border-slate-200 space-y-1.5">
                <h3 className="text-xs font-semibold text-[#10243D]">
                  {t('help.shortcutsTitle')}
                </h3>
                <p className="text-xs text-[#52606D]">{t('help.shortcutEsc')}</p>
                <p className="text-xs text-[#52606D]">{t('help.shortcutTab')}</p>
                <p className="text-xs text-[#52606D]">{t('help.shortcutEnter')}</p>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-[#10243D]">
                  {t('help.troubleshootingTitle')}
                </h3>
                <p className="text-xs text-[#52606D] leading-relaxed">
                  {t('help.troubleshootingBody')}
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleCopyDiagnostics()}
                className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-xs font-semibold text-[#10243D] flex items-center gap-2 transition-colors"
              >
                <Copy className="w-4 h-4 text-[#52606D]" />
                <span>{t('action.copyDiagnostics')}</span>
              </button>
            </div>
          )}

          {activeTab === 'privacy' && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-[#10243D]">
                {t('privacy.title')}
              </h3>
              <ul className="space-y-2.5 text-xs text-[#52606D] leading-relaxed">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#087F73] shrink-0 mt-0.5" />
                  <span>{t('privacy.localOnly')}</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#087F73] shrink-0 mt-0.5" />
                  <span>{t('privacy.ocrProcessing')}</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#087F73] shrink-0 mt-0.5" />
                  <span>{t('privacy.backups')}</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#087F73] shrink-0 mt-0.5" />
                  <span>{t('privacy.noTracking')}</span>
                </li>
              </ul>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenBackup();
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[#087F73] hover:bg-[#06665C] text-white text-xs font-semibold flex items-center gap-2 transition-colors"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{t('privacy.exportCta')}</span>
              </button>
            </div>
          )}

          {activeTab === 'version' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-xl bg-[#F4F6F8] border border-slate-200">
                  <div className="text-[11px] text-[#52606D]">{t('version.current')}</div>
                  <div className="text-sm font-bold text-[#10243D] font-tabular mt-0.5">
                    v{APP_VERSION}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F4F6F8] border border-slate-200">
                  <div className="text-[11px] text-[#52606D]">{t('version.channel')}</div>
                  <div className="text-sm font-bold text-[#10243D] uppercase mt-0.5">
                    {APP_BUILD_CHANNEL}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[#F4F6F8] border border-slate-200">
                  <div className="text-[11px] text-[#52606D]">{t('version.network')}</div>
                  <div className="text-xs font-semibold text-[#10243D] mt-1">
                    {isOnline ? t('status.online') : t('status.offline')}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-[#10243D]">
                  {t('version.highlightsTitle')}
                </h3>
                <ul className="space-y-1.5 text-xs text-[#52606D] leading-relaxed">
                  <li>• {t('version.highlight1')}</li>
                  <li>• {t('version.highlight2')}</li>
                  <li>• {t('version.highlight3')}</li>
                </ul>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setVersionChecked(true)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-[#F4F6F8] text-xs font-semibold text-[#10243D] flex items-center gap-2 transition-colors"
                >
                  <RefreshCw className="w-4 h-4 text-[#087F73]" />
                  <span>{t('action.checkUpdates')}</span>
                </button>
                {versionChecked && (
                  <span className="text-xs text-[#087F73] font-medium">
                    {isOnline
                      ? t('version.upToDate', { version: APP_VERSION })
                      : t('version.offlineNote')}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
