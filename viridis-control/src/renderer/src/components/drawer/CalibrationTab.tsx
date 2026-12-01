import { useEffect, useState } from 'react';
import { useNow, useProfile } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { useSession } from '../../store/session';

/** Odhad doby kalibrace BMI160, než se ozve další telemetrie (firmware během ní smyčku blokuje). */
const BMI_EST_MS = 5000;
const BMI_TIMEOUT_MS = 20000;
const MIN_RUN_MS = 800;

/** `failed.text` je hotový text chyby z hlavního procesu; `null` = ponorka neodpověděla (přeloží se při zobrazení). */
type BmiState = { phase: 'idle' } | { phase: 'running'; startedAt: number } | { phase: 'done' } | { phase: 'failed'; text: string | null };

export function CalibrationTab() {
  const t = useT();
  const profile = useProfile();
  const telemetry = useSession((s) => s.telemetry);
  const telemetryAt = useSession((s) => s.telemetryAt);
  const ext = useSession((s) => s.ext);
  const [bmi, setBmi] = useState<BmiState>({ phase: 'idle' });
  const [tare, setTare] = useState<'idle' | 'confirm' | 'sent'>('idle');
  const [tareErr, setTareErr] = useState<string | null>(null);
  const now = useNow(100);

  // kalibrace skončila, když po ní dorazí další telemetrie
  useEffect(() => {
    if (bmi.phase !== 'running') return;
    if (telemetryAt !== null && telemetryAt - bmi.startedAt > MIN_RUN_MS && telemetry?.bmiCalibrated) setBmi({ phase: 'done' });
    else if (now - bmi.startedAt > BMI_TIMEOUT_MS) setBmi({ phase: 'failed', text: null });
  }, [bmi, telemetryAt, telemetry, now]);

  const startBmi = async () => {
    const startedAt = Date.now();
    setBmi({ phase: 'running', startedAt });
    const r = await window.viridis.calibrateBmi();
    if (!r.ok) setBmi({ phase: 'failed', text: r.error });
  };

  const sendTare = async () => {
    const r = await window.viridis.tareDepth();
    if (r.ok) {
      setTare('sent');
      setTareErr(null);
    } else {
      setTare('idle');
      setTareErr(r.error);
    }
  };

  const progress = bmi.phase === 'running' ? Math.min(0.95, (now - bmi.startedAt) / BMI_EST_MS) : bmi.phase === 'done' ? 1 : 0;

  return (
    <div className="stack">
      <section className="drawer__section">
        <h3 className="label">{t('cal.bmiHeading')}</h3>
        <p className="hint">{t('cal.bmiHint')}</p>
        <p className="mono">
          {t('cal.status')}: {telemetry ? (telemetry.bmiCalibrated ? t('cal.calibrated') : t('cal.notCalibrated')) : '—'}
        </p>
        <div className="row">
          <button className="btn btn--primary" onClick={startBmi} disabled={bmi.phase === 'running'}>
            {bmi.phase === 'running' ? t('cal.calibrating') : t('cal.calibrate')}
          </button>
        </div>
        {bmi.phase !== 'idle' && (
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
            <div className="progress__bar" style={{ width: `${progress * 100}%` }} />
          </div>
        )}
        {bmi.phase === 'done' && <p className="hint">{t('cal.done')}</p>}
        {bmi.phase === 'failed' && <p className="msg msg--err">{bmi.text ?? t('cal.noResponse')}</p>}
      </section>

      {profile.supportsExternalPressure && (
        <section className="drawer__section">
          <h3 className="label">{t('cal.tareHeading')}</h3>
          <p className="mono">{t('cal.status')}: {ext ? (ext.tared ? t('cal.tared') : t('cal.notTared')) : '—'}</p>
          {tare === 'confirm' ? (
            <div className="pick">
              <div className="pick__head">{t('cal.mustBeAtSurface')}</div>
              <div className="row">
                <button className="btn btn--primary" onClick={sendTare}>
                  {t('cal.confirmTare')}
                </button>
                <button className="btn btn--ghost" onClick={() => setTare('idle')}>
                  {t('cal.cancel')}
                </button>
              </div>
            </div>
          ) : (
            <div className="row">
              <button className="btn btn--primary" onClick={() => setTare('confirm')}>
                {t('cal.tareDepth')}
              </button>
            </div>
          )}
          {tare === 'sent' && <p className="hint">{t('cal.commandSent')}</p>}
          {tareErr && <p className="msg msg--err">{tareErr}</p>}
        </section>
      )}
    </div>
  );
}
