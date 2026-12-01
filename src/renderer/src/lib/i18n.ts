import { useCallback } from 'react';
import { translate, type Lang, type Translator } from '@shared/i18n';
import { useSettings } from '../store/settings';

/** Aktuální jazyk UI (z nastavení). */
export function useLang(): Lang {
  return useSettings((s) => s.settings.language);
}

/** Překladač navázaný na jazyk z nastavení; po přepnutí jazyka se komponenta překreslí. */
export function useT(): Translator {
  const lang = useLang();
  return useCallback<Translator>((key, params) => translate(lang, key, params), [lang]);
}

/** Překlad mimo komponenty (např. ve store nebo v obsluze událostí) podle aktuálního nastavení. */
export const tNow: Translator = (key, params) => translate(useSettings.getState().settings.language, key, params);
