import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  formatLocalizedBytes,
  formatLocalizedDate,
  formatLocalizedNumber,
  getUiDirection,
  getUiLocaleMeta,
  listUiLocales,
  loadSavedUiLocale,
  saveUiLocale,
  translateText,
  type TranslationKey,
  type UiDirection,
  type UiLocale,
  type UiLocaleMeta,
} from './i18n';

interface I18nContextValue {
  locale: UiLocale;
  localeMeta: UiLocaleMeta;
  dir: UiDirection;
  locales: UiLocaleMeta[];
  setLocale: (next: UiLocale) => void;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  formatDate: (
    value: number | Date | string,
    options?: Intl.DateTimeFormatOptions,
  ) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatBytes: (bytes: number) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<UiLocale>(() => loadSavedUiLocale());

  const localeMeta = useMemo(() => getUiLocaleMeta(locale), [locale]);
  const dir = useMemo(() => getUiDirection(locale), [locale]);
  const locales = useMemo(() => listUiLocales(), []);

  const setLocale = useCallback((next: UiLocale) => {
    setLocaleState(next);
    saveUiLocale(next);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = localeMeta.bcp47.split('-')[0] || localeMeta.code;
    document.documentElement.dir = dir;
    document.body.dataset.uiLocale = localeMeta.code;
  }, [dir, localeMeta]);

  const t = useCallback(
    (key: TranslationKey, params?: Record<string, string | number>) =>
      translateText(locale, key, params),
    [locale],
  );

  const formatDate = useCallback(
    (value: number | Date | string, options?: Intl.DateTimeFormatOptions) =>
      formatLocalizedDate(value, locale, options),
    [locale],
  );

  const formatNumber = useCallback(
    (value: number, options?: Intl.NumberFormatOptions) =>
      formatLocalizedNumber(value, locale, options),
    [locale],
  );

  const formatBytes = useCallback(
    (bytes: number) => formatLocalizedBytes(bytes, locale),
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      localeMeta,
      dir,
      locales,
      setLocale,
      t,
      formatDate,
      formatNumber,
      formatBytes,
    }),
    [locale, localeMeta, dir, locales, setLocale, t, formatDate, formatNumber, formatBytes],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return ctx;
}
