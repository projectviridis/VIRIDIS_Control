/**
 * Překlady UI bez knihovny: ploché slovníky s tečkovanými klíči (`cs.ts`, `en.ts`) a funkce `translate`.
 * Sdílené mezi main a rendererem. Čeština je výchozí a zároveň zdroj klíčů.
 */
import { cs } from './cs';
import { en } from './en';

export type Lang = 'cs' | 'en';
export type MsgKey = keyof typeof cs;
export type MsgParams = Record<string, string | number>;
export type Translator = (key: MsgKey, params?: MsgParams) => string;

export const DEFAULT_LANG: Lang = 'cs';

/** Dostupné jazyky: `label` je text na přepínači, `name` název jazyka v něm samém (pro `title`). */
export const LANGS: readonly { id: Lang; label: string; name: string }[] = [
  { id: 'cs', label: 'CS', name: 'Čeština' },
  { id: 'en', label: 'EN', name: 'English' },
];

export const isLang = (v: unknown): v is Lang => v === 'cs' || v === 'en';

const DICTS: Record<Lang, Record<MsgKey, string>> = { cs, en };

/** Přeloží klíč a nahradí `{name}` hodnotami z `params` (neznámý zástupný znak zůstane beze změny). */
export function translate(lang: Lang, key: MsgKey, params?: MsgParams): string {
  const text = DICTS[lang]?.[key] ?? cs[key];
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

/** Překladač navázaný na (měnitelný) aktuální jazyk – pro main proces, kde se jazyk čte z nastavení. */
export function makeTranslator(getLang: () => Lang): Translator {
  return (key, params) => translate(getLang(), key, params);
}
