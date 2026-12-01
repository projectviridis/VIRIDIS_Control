import { useEffect, useState } from 'react';
import type { MsgKey, MsgParams } from '@shared/i18n';
import type { ControlAction } from '@shared/protocol';
import { DEFAULT_BINDINGS } from '@shared/settings';
import { LangSwitch } from '../LangSwitch';
import { useProfile } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { duplicateActions, findConflict, keyLabel, normalizeKey, RESERVED_KEYS } from '../../lib/keys';
import { useSettings } from '../../store/settings';
import { useUi } from '../../store/ui';

const MODIFIER_KEYS = new Set(['shift', 'control', 'alt', 'meta', 'altgraph', 'capslock', 'dead']);

/** Chyba přiřazení klávesy jako klíč + parametry, aby se přeložila podle aktuálního jazyka. */
type KeyError = { key: MsgKey; params: MsgParams };

export function ControlsTab() {
  const t = useT();
  const profile = useProfile();
  const bindings = useSettings((s) => s.settings.bindings);
  const update = useSettings((s) => s.update);
  const setCapturing = useUi((s) => s.setCapturingKey);
  const [capturing, setCapture] = useState<ControlAction | null>(null);
  const [error, setError] = useState<KeyError | null>(null);
  const duplicates = duplicateActions(bindings, profile.controlActions);

  useEffect(() => {
    setCapturing(capturing !== null);
    if (!capturing) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const key = normalizeKey(e.key);
      if (key === 'escape') {
        setCapture(null);
        setError(null);
        return;
      }
      if (MODIFIER_KEYS.has(key)) return;
      if (RESERVED_KEYS.has(key)) {
        setError({ key: 'controls.reserved', params: { key: keyLabel(key, t) } });
        return;
      }
      const conflict = findConflict(key, bindings, profile.controlActions, capturing);
      if (conflict) {
        setError({ key: 'controls.conflict', params: { key: keyLabel(key, t), action: t(`action.${conflict}`) } });
        return;
      }
      update({ bindings: { ...bindings, [capturing]: key } });
      setCapture(null);
      setError(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      setCapturing(false);
    };
  }, [capturing, bindings, profile, update, setCapturing, t]);

  return (
    <div className="stack">
      <section className="drawer__section">
        <h3 className="label">{t('lang.label')}</h3>
        <div className="row">
          <LangSwitch />
        </div>
      </section>

      <section className="drawer__section">
        <h3 className="label">{t('controls.heading', { name: profile.displayName })}</h3>
        {profile.controlActions.map((a) => (
          <div className={`bindrow${duplicates.includes(a) ? ' is-dup' : ''}`} key={a}>
            <span className="keycap keycap--sm is-static">
              <span className="keycap__key">{capturing === a ? '…' : keyLabel(bindings[a], t)}</span>
            </span>
            <span className="bindrow__label">{t(`action.${a}`)}</span>
            <button className="btn btn--sm" onClick={() => { setError(null); setCapture(capturing === a ? null : a); }}>
              {capturing === a ? t('controls.pressKey') : t('controls.change')}
            </button>
          </div>
        ))}
        {error && <p className="msg msg--err">{t(error.key, error.params)}</p>}
        {duplicates.length > 0 && <p className="msg msg--warn">{t('controls.duplicates')}</p>}
        <p className="hint">{t('controls.hint', { name: profile.displayName })}</p>
        <div className="row">
          <button
            className="btn btn--ghost"
            onClick={() => {
              update({ bindings: { ...DEFAULT_BINDINGS } });
              setError(null);
            }}
          >
            {t('controls.reset')}
          </button>
        </div>
      </section>
    </div>
  );
}
