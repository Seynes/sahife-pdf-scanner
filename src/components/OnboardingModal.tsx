import { useEffect, useState } from 'react';
import { BookOpen, Camera, ShieldCheck, X } from 'lucide-react';
import { useI18n } from '../lib/i18nContext';

interface OnboardingModalProps {
  isOpen: boolean;
  onComplete: () => void;
}

export function OnboardingModal({ isOpen, onComplete }: OnboardingModalProps) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    setStep(0);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onComplete();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onComplete]);

  if (!isOpen) return null;

  const steps = [
    {
      icon: Camera,
      title: t('onboarding.step1Title'),
      body: t('onboarding.step1Body'),
    },
    {
      icon: BookOpen,
      title: t('onboarding.step2Title'),
      body: t('onboarding.step2Body'),
    },
    {
      icon: ShieldCheck,
      title: t('onboarding.step3Title'),
      body: t('onboarding.step3Body'),
    },
  ];

  const current = steps[step];
  const Icon = current.icon;
  const isLast = step === steps.length - 1;

  return (
    <div
      className="fixed inset-0 z-[65] bg-[#10243D]/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden pb-safe sm:pb-0">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />

        <div className="flex items-center justify-between px-5 pt-5 pb-2">
          <h2 id="onboarding-title" className="text-base font-bold text-[#10243D]">
            {t('onboarding.title')}
          </h2>
          <button
            type="button"
            onClick={onComplete}
            aria-label={t('a11y.close')}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#52606D] hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#087F73]/10 text-[#087F73] flex items-center justify-center mx-auto">
            <Icon className="w-6 h-6" />
          </div>
          <h3 className="text-lg font-bold text-[#10243D]">{current.title}</h3>
          <p className="text-sm text-[#52606D] leading-relaxed">{current.body}</p>

          <div className="flex items-center justify-center gap-1.5 pt-2" aria-hidden="true">
            {steps.map((_, idx) => (
              <span
                key={idx}
                className={`h-1.5 rounded-full transition-all ${
                  idx === step ? 'w-6 bg-[#087F73]' : 'w-1.5 bg-slate-300'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="px-5 py-4 border-t border-slate-100 bg-[#F8FAFC] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={step === 0 ? onComplete : () => setStep((s) => s - 1)}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-[#52606D]"
          >
            {step === 0 ? t('action.skip') : t('action.back')}
          </button>
          <button
            type="button"
            onClick={() => (isLast ? onComplete() : setStep((s) => s + 1))}
            className="min-h-[44px] px-5 rounded-xl bg-[#087F73] hover:bg-[#06665C] text-white text-xs font-semibold"
          >
            {isLast ? t('action.start') : t('action.next')}
          </button>
        </div>
      </div>
    </div>
  );
}
