import { useCallback, useMemo } from 'react';
import {
  formatErrorMessage,
  getBlockCategoryLabel,
  getBlockLabel,
  getBlockOptionLabel,
  getBlockParamLabel,
  getBlockTtsText,
  getBlockUnitLabel,
  getLevelLabel,
  getRobotLocalized,
  tBillingMode,
  tGrade,
  tLicenseType,
  tOutcome,
  tWorkStatus,
  type ErrorCode,
  type Locale,
} from '@yq-edu/shared';
import { getSavedLocale, setUiLocale, useUiLocale } from '../utils/locale';
import { COMMON_DICT, type I18nKey } from './dict-common';
import { toTraditionalChinese } from './zh-tw-converter';
import {
  localizeAnchorLabel,
  localizeDomain,
  localizeDynamicText,
  localizeModuleName,
  localizePackName,
  localizeSceneName,
  localizeUnitTitle,
} from './curriculum-i18n';

export type { Locale, I18nKey };
export {
  COMMON_DICT,
  getSavedLocale,
  setUiLocale,
  toTraditionalChinese,
  localizeAnchorLabel,
  localizeDomain,
  localizeDynamicText,
  localizeModuleName,
  localizePackName,
  localizeSceneName,
  localizeUnitTitle,
};

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return Object.entries(vars).reduce(
    (acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)),
    template,
  );
}

/**
 * Translate a strongly-typed shared dictionary key.
 */
export function tKey(
  key: I18nKey,
  locale: Locale = getSavedLocale(),
  vars?: Record<string, string | number>,
): string {
  const entry = COMMON_DICT[key];
  const raw = entry[locale] ?? entry['zh-CN'];
  return interpolate(raw, vars);
}

/**
 * Inline 4-language selector for component-specific labels & prose.
 * - `zh`: Simplified Chinese (source)
 * - `pt`: European/Macau Portuguese (pt-PT)
 * - `en`: English (en-US)
 * - `tw`: Optional explicit Traditional Chinese override (defaults to accurate phrase+char S->T conversion)
 */
export function pickLocaleText(
  locale: Locale,
  zh: string,
  pt: string,
  en: string,
  tw?: string,
): string {
  if (locale === 'zh-CN') return zh;
  if (locale === 'zh-TW') return tw ?? toTraditionalChinese(zh);
  if (locale === 'pt-PT') return pt;
  return en;
}

export function formatLocaleDate(iso: string | Date, locale: Locale = getSavedLocale()): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  try {
    return d.toLocaleString(locale);
  } catch {
    return d.toLocaleString();
  }
}

function createDomainHelpers(locale: Locale) {
  return {
    tGrade: (g: string) => tGrade(g, locale),
    tOutcome: (o: string) => tOutcome(o, locale),
    tWorkStatus: (s: string) => tWorkStatus(s, locale),
    tLicenseType: (l: string) => tLicenseType(l, locale),
    tBillingMode: (m: string) => tBillingMode(m, locale),
    tLevel: (lv: 1 | 2 | 3 | 4) => getLevelLabel(lv, locale),
    tBlockCat: (cat: Parameters<typeof getBlockCategoryLabel>[0]) => getBlockCategoryLabel(cat, locale),
    tBlock: (type: string) => getBlockLabel(type, locale),
    tBlockTts: (type: string) => getBlockTtsText(type, locale),
    tBlockParam: (name: string, fallback?: string) => getBlockParamLabel(name, fallback, locale),
    tBlockOpt: (val: string, fallback?: string) => getBlockOptionLabel(val, fallback, locale),
    tBlockUnit: (unit?: string) => getBlockUnitLabel(unit, locale),
    tRobot: (modelId: string) => getRobotLocalized(modelId, locale),
    tScene: (sceneId: string, rawName: string) => localizeSceneName(sceneId, rawName, locale),
    tUnit: (unitId: string, rawTitle: string) => localizeUnitTitle(unitId, rawTitle, locale),
    tDomain: (rawDomain: string) => localizeDomain(rawDomain, locale),
    tPack: (packId: string, rawName: string) => localizePackName(packId, rawName, locale),
    tAnchor: (rawLabel: string) => localizeAnchorLabel(rawLabel, locale),
    tModule: (moduleId: string, rawName: string) => localizeModuleName(moduleId, rawName, locale),
    tDyn: (text: string | null | undefined) => localizeDynamicText(text, locale),
  };
}

const domainHelpersCache = new Map<Locale, ReturnType<typeof createDomainHelpers>>();

function getDomainHelpers(locale: Locale) {
  let helpers = domainHelpersCache.get(locale);
  if (!helpers) {
    helpers = createDomainHelpers(locale);
    domainHelpersCache.set(locale, helpers);
  }
  return helpers;
}

export function useI18n() {
  const { locale, setLocale, messages, localeMeta, supportedLocales } = useUiLocale();

  const t = useCallback(
    (key: I18nKey, vars?: Record<string, string | number>) => tKey(key, locale, vars),
    [locale],
  );

  const tx = useCallback(
    (zh: string, pt: string, en: string, tw?: string) => pickLocaleText(locale, zh, pt, en, tw),
    [locale],
  );

  const tErr = useCallback(
    (code: ErrorCode, audience: 'student' | 'staff', vars?: Record<string, string | number>) =>
      formatErrorMessage(code, audience, vars, locale),
    [locale],
  );

  const domainHelpers = useMemo(() => getDomainHelpers(locale), [locale]);

  return useMemo(
    () => ({
      locale,
      setLocale,
      messages,
      localeMeta,
      supportedLocales,
      t,
      tx,
      tErr,
      // Domain helpers bound to current locale (memoized per locale)
      ...domainHelpers,
    }),
    [locale, setLocale, messages, localeMeta, supportedLocales, t, tx, tErr, domainHelpers],
  );
}
