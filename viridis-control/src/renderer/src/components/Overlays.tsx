import type { AlarmText } from '@shared/alarms';
import type { Translator } from '@shared/i18n';
import { fmt } from '../lib/format';
import { useAlarms, useProfile } from '../lib/hooks';
import { useT } from '../lib/i18n';
import { keyLabel } from '../lib/keys';
import { useSettings } from '../store/settings';
import { useUi } from '../store/ui';

const MAX_ALARMS = 4;

/** Text alarmu: klíč s parametry se přeloží, čas v sekundách (`seconds`) se zformátuje podle jazyka. */
export function alarmText(t: Translator, text: AlarmText): string {
  if ('raw' in text) return text.raw;
  const params = text.params && Object.fromEntries(Object.entries(text.params).map(([k, v]) => [k, k === 'seconds' && typeof v === 'number' ? fmt(v, 1) : v]));
  return t(text.key, params);
}

/** Seznam jen aktivních problémů (dark cockpit: když je vše v pořádku, nic se nezobrazuje). */
export function AlarmStack() {
  const t = useT();
  const alarms = useAlarms();
  if (alarms.length === 0) return null;
  const shown = alarms.slice(0, MAX_ALARMS);
  const hidden = alarms.length - shown.length;
  return (
    <div className="alarms" role="alert" aria-live="polite">
      {shown.map((a) => (
        <div key={a.id} className={`alarm alarm--${a.level}`}>
          <span className="alarm__title">{t(a.title)}</span>
          {a.detail && <span className="alarm__detail">{alarmText(t, a.detail)}</span>}
        </div>
      ))}
      {hidden > 0 && <div className="alarm alarm--more">{t('alarm.more', { n: hidden })}</div>}
    </div>
  );
}

/** Klávesa `?`: přehled ovládání jako průhledná vrstva. */
export function HelpOverlay() {
  const t = useT();
  const open = useUi((s) => s.helpOpen);
  const setHelp = useUi((s) => s.setHelp);
  const profile = useProfile();
  const bindings = useSettings((s) => s.settings.bindings);
  if (!open) return null;
  return (
    <div className="help" onClick={() => setHelp(false)} role="dialog" aria-label={t('help.title')}>
      <div className="help__card" onClick={(e) => e.stopPropagation()}>
        <header className="panel__head">
          <span className="panel__code">D-01</span>
          <span className="panel__title">{t('help.heading', { name: profile.displayName })}</span>
        </header>
        <div className="help__grid">
          {profile.controlActions.map((a) => (
            <div className="help__row" key={a}>
              <span className="keycap keycap--sm is-static">
                <span className="keycap__key">{keyLabel(bindings[a], t)}</span>
              </span>
              <span>{t(`action.${a}`)}</span>
            </div>
          ))}
          <div className="help__row">
            <span className="keycap keycap--sm is-static">
              <span className="keycap__key">Tab</span>
            </span>
            <span>{t('help.drawer')}</span>
          </div>
          <div className="help__row">
            <span className="keycap keycap--sm is-static">
              <span className="keycap__key">?</span>
            </span>
            <span>{t('help.this')}</span>
          </div>
          <div className="help__row">
            <span className="keycap keycap--sm is-static">
              <span className="keycap__key">Esc</span>
            </span>
            <span>{t('help.close')}</span>
          </div>
        </div>
        <p className="help__note">{t('help.note')}</p>
      </div>
    </div>
  );
}
