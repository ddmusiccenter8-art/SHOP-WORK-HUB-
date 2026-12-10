import { useSyncExternalStore } from 'react';
import { si } from './si';
import { ta } from './ta';

/**
 * Interface languages. English text is the key, so anything without a translation simply shows in English.
 * Customer bills always print in English.
 */
export type Lang = 'en' | 'si' | 'ta';

export const LANGUAGES: Array<{ code: Lang; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'si', label: 'සිංහල' },
  { code: 'ta', label: 'தமிழ்' },
];

const STORAGE_KEY = 'methmi_language';
const dictionaries: Record<Lang, Record<string, string>> = { en: {}, si, ta };
const listeners = new Set<() => void>();

function readSavedLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'si' || saved === 'ta') return saved;
  } catch {
    // Storage can be blocked in private mode
  }
  return 'en';
}

let currentLang: Lang = readSavedLang();
document.documentElement.lang = currentLang;

export type Translate = (text: string, ...values: unknown[]) => string;

function makeTranslate(lang: Lang): Translate {
  return (text, ...values) => {
    const template = dictionaries[lang][text] ?? text;
    if (values.length === 0) return template;
    return template.replace(/\{(\d+)\}/g, (_, i) => {
      const value = values[Number(i)];
      return value === undefined || value === null || value === false ? '' : String(value);
    });
  };
}

const translators: Record<Lang, Translate> = {
  en: makeTranslate('en'),
  si: makeTranslate('si'),
  ta: makeTranslate('ta'),
};

export function setLang(lang: Lang) {
  currentLang = lang;
  document.documentElement.lang = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Keeps working for this visit
  }
  listeners.forEach((fn) => fn());
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, () => currentLang);
}

/** Translate function for the chosen language; the component re-renders when the language changes. */
export function useT(): Translate {
  return translators[useLang()];
}
