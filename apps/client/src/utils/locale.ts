import { useEffect, useState } from 'react';
import { getMessages, type Locale } from '@yq-edu/shared';

const LOCALE_KEY = 'yq_ui_locale';
const listeners = new Set<(loc: Locale) => void>();

export function getSavedLocale(): Locale {
  if (typeof localStorage === 'undefined') return 'zh-CN';
  return localStorage.getItem(LOCALE_KEY) === 'en-US' ? 'en-US' : 'zh-CN';
}

export function setUiLocale(next: Locale): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LOCALE_KEY, next);
  }
  for (const fn of listeners) fn(next);
}

export function useUiLocale() {
  const [locale, setLocale] = useState<Locale>(getSavedLocale);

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
  };
}
