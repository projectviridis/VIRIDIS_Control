import { LANGS } from '@shared/i18n';
import { useLang, useT } from '../lib/i18n';
import { useSettings } from '../store/settings';

/** Přepínač jazyka CS | EN. Mění jen nastavení – spojení ani ponor se tím nijak nepřerušují. */
export function LangSwitch() {
  const t = useT();
  const lang = useLang();
  const update = useSettings((s) => s.update);
  return (
    <div className="seg" role="group" aria-label={t('lang.label')}>
      {LANGS.map((l) => (
        <button
          key={l.id}
          type="button"
          lang={l.id}
          title={l.name}
          aria-pressed={lang === l.id}
          className={lang === l.id ? 'is-on' : ''}
          onClick={() => update({ language: l.id })}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}
