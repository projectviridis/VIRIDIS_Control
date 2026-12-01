import { useEffect, useRef, useState } from 'react';
import type { PidValues } from '@shared/protocol';
import { fmt } from '../../lib/format';
import { useProfile } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { useSession } from '../../store/session';

const MAX_PID = 3276.7;
const same = (a: PidValues, b: PidValues) => a.enabled === b.enabled && a.kp === b.kp && a.ki === b.ki && a.kd === b.kd;

export function PidTab() {
  const t = useT();
  const profile = useProfile();
  const firmware = useSession((s) => s.pid);
  const [draft, setDraft] = useState<PidValues>(() => (firmware ? { ...firmware } : { ...profile.defaultPid }));
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  // hodnoty z firmwaru přepíšou formulář, jen když uživatel zrovna nic neupravuje
  useEffect(() => {
    if (firmware && !dirtyRef.current) setDraft({ enabled: firmware.enabled, kp: firmware.kp, ki: firmware.ki, kd: firmware.kd });
  }, [firmware]);

  const edit = (patch: Partial<PidValues>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
    setMsg(null);
  };
  const num = (key: 'kp' | 'ki' | 'kd') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value.replace(',', '.'));
    edit({ [key]: Number.isFinite(v) ? Math.max(0, Math.min(MAX_PID, v)) : 0 });
  };

  const read = async () => {
    setDirty(false);
    const r = await window.viridis.readPid();
    setMsg(r.ok ? { ok: true, text: t('pid.requestSent') } : { ok: false, text: r.error });
  };
  const apply = async () => {
    const r = await window.viridis.setPid(draft);
    if (r.ok) {
      setDirty(false);
      setMsg({ ok: true, text: t('pid.applied') });
      await window.viridis.readPid();
    } else setMsg({ ok: false, text: r.error });
  };

  const inSync = firmware ? same(firmware, draft) : false;

  return (
    <div className="stack">
      <section className="drawer__section">
        <h3 className="label">{t('pid.heading')}</h3>
        <label className="check">
          <input type="checkbox" checked={draft.enabled} onChange={(e) => edit({ enabled: e.target.checked })} />
          <span>{t('pid.enabled')}</span>
        </label>
        {(['kp', 'ki', 'kd'] as const).map((k) => (
          <label className="field" key={k}>
            <span className="label">{k.toUpperCase()}</span>
            <input className="input input--num input--wide" type="number" step={0.1} min={0} max={MAX_PID} value={draft[k]} onChange={num(k)} />
          </label>
        ))}
        <p className="hint">{t('pid.resolution')}</p>
        <div className="row">
          <button className="btn btn--primary" onClick={apply}>
            {t('pid.apply')}
          </button>
          <button className="btn" onClick={read}>
            {t('pid.read')}
          </button>
          <button
            className="btn btn--ghost"
            onClick={() => {
              setDraft({ ...profile.defaultPid });
              setDirty(true);
            }}
          >
            {t('pid.defaults')}
          </button>
        </div>
        {msg && <p className={msg.ok ? 'hint' : 'msg msg--err'}>{msg.text}</p>}
      </section>

      <section className="drawer__section">
        <h3 className="label">{t('pid.inFirmware')}</h3>
        {firmware ? (
          <p className="mono">
            kp {fmt(firmware.kp, 1)} · ki {fmt(firmware.ki, 1)} · kd {fmt(firmware.kd, 1)} · {firmware.enabled ? t('pid.on') : t('pid.off')}
            {!inSync && <span className="hint"> {t('pid.differs')}</span>}
          </p>
        ) : (
          <p className="hint">{t('pid.noResponse')}</p>
        )}
        <p className="hint">
          {t('pid.defaultsFor', {
            name: profile.displayName,
            kp: fmt(profile.defaultPid.kp, 1),
            ki: fmt(profile.defaultPid.ki, 1),
            kd: fmt(profile.defaultPid.kd, 1),
          })}
        </p>
      </section>
    </div>
  );
}
