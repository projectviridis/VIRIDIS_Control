import { useState } from 'react';
import type { MotorId } from '@shared/protocol';
import { assignNode, resolveNodeMap } from '@shared/settings';
import { PWM_MAX } from '../../lib/drive';
import { useProfile } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { useSession } from '../../store/session';
import { useSettings } from '../../store/settings';
import { useUi } from '../../store/ui';

const FWD_PAIR: [MotorId, MotorId] = [1, 6];
const BACK_PAIR: [MotorId, MotorId] = [2, 5];

export function MixerTab() {
  const t = useT();
  const profile = useProfile();
  const s = useSettings((st) => st.settings);
  const update = useSettings((st) => st.update);
  const commandsSent = useSession((st) => st.link.commandsSent);
  const selectedNode = useUi((st) => st.selectedNode);
  const selectNode = useUi((st) => st.selectNode);
  const [pumpMsg, setPumpMsg] = useState<string | null>(null);

  const nodeByMotor = resolveNodeMap(profile.kind, s.nodeOverrides);
  const nodes = Array.from({ length: profile.thrusterCount }, (_, i) => `thruster_${i + 1}`);
  const partnerOf = (m: MotorId): MotorId | null => {
    const bothActive = (p: [MotorId, MotorId]) => p.every((x) => profile.activeMotors.includes(x));
    if (s.linkFwdPair && bothActive(FWD_PAIR) && FWD_PAIR.includes(m)) return FWD_PAIR.find((x) => x !== m) ?? null;
    if (s.linkBackPair && bothActive(BACK_PAIR) && BACK_PAIR.includes(m)) return BACK_PAIR.find((x) => x !== m) ?? null;
    return null;
  };

  const setMotor = (m: MotorId, v: number) => {
    const value = Math.max(0, Math.min(PWM_MAX, Math.round(v) || 0));
    const next = [...s.motorPwm];
    next[m - 1] = value;
    const partner = partnerOf(m);
    if (partner) next[partner - 1] = value;
    update({ motorPwm: next });
  };

  const sendPumpMin = async () => {
    const res = await window.viridis.setPumpMin(s.pumpMin);
    setPumpMsg(res.ok ? t('mixer.sent') : res.error);
  };

  const selectedMotor = selectedNode ? (profile.activeMotors.find((m) => nodeByMotor[m] === selectedNode) ?? null) : null;

  return (
    <div className="stack">
      <section className="drawer__section">
        <h3 className="label">{t('mixer.motors')}</h3>
        {profile.activeMotors.map((m) => (
          <div className="mixrow" key={m}>
            <div className="mixrow__name">
              <b>M{m}</b>
              <span>{t(`motorRole.${m}`)}</span>
            </div>
            <input type="range" min={0} max={PWM_MAX} value={s.motorPwm[m - 1]} onChange={(e) => setMotor(m, Number(e.target.value))} />
            <input
              className="input input--num"
              type="number"
              min={0}
              max={PWM_MAX}
              value={s.motorPwm[m - 1]}
              onChange={(e) => setMotor(m, Number(e.target.value))}
            />
          </div>
        ))}
        {profile.activeMotors.includes(1) && profile.activeMotors.includes(6) && (
          <label className="check">
            <input type="checkbox" checked={s.linkFwdPair} onChange={(e) => update({ linkFwdPair: e.target.checked })} />
            <span>{t('mixer.coupleFwd')}</span>
          </label>
        )}
        {profile.activeMotors.includes(2) && profile.activeMotors.includes(5) && (
          <label className="check">
            <input type="checkbox" checked={s.linkBackPair} onChange={(e) => update({ linkBackPair: e.target.checked })} />
            <span>{t('mixer.coupleBack')}</span>
          </label>
        )}
      </section>

      <section className="drawer__section">
        <h3 className="label">{t('mixer.pump')}</h3>
        <div className="mixrow">
          <div className="mixrow__name">
            <b>{t('mixer.limit')}</b>
            <span>{t('mixer.limitDesc')}</span>
          </div>
          <input type="range" min={0} max={PWM_MAX} value={s.pumpLimit} onChange={(e) => update({ pumpLimit: Number(e.target.value) })} />
          <input
            className="input input--num"
            type="number"
            min={0}
            max={PWM_MAX}
            value={s.pumpLimit}
            onChange={(e) => update({ pumpLimit: Math.max(0, Math.min(PWM_MAX, Number(e.target.value) || 0)) })}
          />
        </div>
        {profile.supportsPumpMin && (
          <div className="mixrow">
            <div className="mixrow__name">
              <b>{t('mixer.min')}</b>
              <span>{t('mixer.minDesc')}</span>
            </div>
            <input type="range" min={0} max={PWM_MAX} value={s.pumpMin} onChange={(e) => update({ pumpMin: Number(e.target.value) })} />
            <input
              className="input input--num"
              type="number"
              min={0}
              max={PWM_MAX}
              value={s.pumpMin}
              onChange={(e) => update({ pumpMin: Math.max(0, Math.min(PWM_MAX, Number(e.target.value) || 0)) })}
            />
          </div>
        )}
        {profile.supportsPumpMin && (
          <div className="row">
            <button className="btn" onClick={sendPumpMin} disabled={commandsSent === 0}>
              {t('mixer.sendMin')}
            </button>
            {pumpMsg && <span className="hint">{pumpMsg}</span>}
          </div>
        )}
      </section>

      <section className="drawer__section">
        <h3 className="label">{t('mixer.nodeMap')}</h3>
        <p className="hint">{t('mixer.nodeHint')}</p>
        {selectedNode && (
          <div className="pick">
            <div className="pick__head">
              {t('mixer.selectedThruster')} <b>{selectedNode}</b>
              {selectedMotor ? ` ${t('mixer.currentMotor', { m: selectedMotor })}` : ''}
            </div>
            <div className="row row--wrap">
              {profile.activeMotors.map((m) => (
                <button
                  key={m}
                  className={`btn btn--sm${selectedMotor === m ? ' is-on' : ''}`}
                  onClick={() => update({ nodeOverrides: assignNode(profile.kind, s.nodeOverrides, m, selectedNode) })}
                >
                  M{m}
                </button>
              ))}
              <button className="btn btn--sm btn--ghost" onClick={() => selectNode(null)}>
                {t('mixer.done')}
              </button>
            </div>
          </div>
        )}
        {profile.activeMotors.map((m) => (
          <div className="maprow" key={m}>
            <span className="maprow__m">M{m}</span>
            <select
              className="input"
              value={nodeByMotor[m] ?? ''}
              onChange={(e) => update({ nodeOverrides: assignNode(profile.kind, s.nodeOverrides, m, e.target.value) })}
            >
              {nodes.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        ))}
        <button className="btn btn--ghost btn--sm" onClick={() => update({ nodeOverrides: { ...s.nodeOverrides, [profile.kind]: undefined } })}>
          {t('mixer.resetMap')}
        </button>
      </section>
    </div>
  );
}
