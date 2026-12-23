import { useEffect, useState } from 'react';
import {
  getLocaleMeta,
  getMessages,
  normalizeLocale,
  SUPPORTED_LOCALES,
  type Locale,
} from '@yq-edu/shared';

const LOCALE_KEY = 'yq_ui_locale';
const listeners = new Set<(loc: Locale) => void>();

function applyDocumentLang(locale: Locale): void {
  if (typeof document === 'undefined') return;
  const meta = getLocaleMeta(locale);
  if (document.documentElement.lang !== meta.htmlLang) {
    document.documentElement.lang = meta.htmlLang;
  }
}

export function getSavedLocale(): Locale {
  if (typeof localStorage === 'undefined') return 'zh-CN';
  const saved = localStorage.getItem(LOCALE_KEY);
  if (saved) return normalizeLocale(saved);
  return 'zh-CN';
}

export function setUiLocale(next: Locale): void {
  const normalized = normalizeLocale(next);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LOCALE_KEY, normalized);
  }
  applyDocumentLang(normalized);
  for (const fn of listeners) fn(normalized);
}

// Synchronize <html lang> immediately at startup so screen readers & fonts match the saved locale
applyDocumentLang(getSavedLocale());

export function useUiLocale() {
  const [locale, setLocale] = useState<Locale>(getSavedLocale);

  useEffect(() => {
    applyDocumentLang(locale);
  }, [locale]);

  useEffect(() => {
    const fn = (next: Locale) => setLocale(next);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);

  return {
    locale,
    setLocale: setUiLocale,
    messages: getMessages(locale),
    localeMeta: getLocaleMeta(locale),
    supportedLocales: SUPPORTED_LOCALES,
  };
}
