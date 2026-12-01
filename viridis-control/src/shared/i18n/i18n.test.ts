import { describe, expect, it } from 'vitest';
import { cs } from './cs';
import { en } from './en';
import { DEFAULT_LANG, isLang, LANGS, makeTranslator, translate, type MsgKey } from './index';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('překlady', () => {
  it('čeština je výchozí a oba slovníky mají stejné klíče', () => {
    expect(DEFAULT_LANG).toBe('cs');
    expect(Object.keys(en).sort()).toEqual(Object.keys(cs).sort());
  });

  it('zástupné znaky {name} jsou v obou jazycích stejné', () => {
    for (const key of Object.keys(cs) as MsgKey[]) {
      expect(placeholders(en[key]), key).toEqual(placeholders(cs[key]));
    }
  });

  it('žádný anglický text není prázdný', () => {
    for (const key of Object.keys(en) as MsgKey[]) expect(en[key].trim(), key).not.toBe('');
  });

  it('interpolace dosadí parametry, neznámý zástupný znak nechá být', () => {
    expect(translate('cs', 'alarm.more', { n: 3 })).toBe('+3 dalších');
    expect(translate('en', 'alarm.more', { n: 3 })).toBe('+3 more');
    expect(translate('en', 'alarm.telemetryLost.detail')).toBe('no frame for {seconds} s');
    expect(translate('en', 'alarm.crc.detail', { percent: '$&' })).toBe('$&% of frames in the last 10 s');
  });

  it('neznámý jazyk spadne na češtinu, makeTranslator čte jazyk při každém volání', () => {
    expect(translate('de' as never, 'dive.code')).toBe('01 — PONOR');
    let lang: 'cs' | 'en' = 'cs';
    const t = makeTranslator(() => lang);
    expect(t('dive.code')).toBe('01 — PONOR');
    lang = 'en';
    expect(t('dive.code')).toBe('01 — DIVE');
  });

  it('seznam jazyků a validace', () => {
    expect(LANGS.map((l) => l.id)).toEqual(['cs', 'en']);
    expect(isLang('en')).toBe(true);
    expect(isLang('fr')).toBe(false);
  });
});
