import { DASH, fmt, fmtSigned } from '../lib/format';
import { useAttitude, useProfile } from '../lib/hooks';
import { useT } from '../lib/i18n';
import { useSession } from '../store/session';
import { Panel } from './Panel';

/** Plochý ukazatel horizontu (sdílí ho živý HUD a rozbor mise). */
export function Horizon({ att }: { att: { pitchDeg: number; rollDeg: number } | null }) {
  const roll = att?.rollDeg ?? 0;
  const pitch = att?.pitchDeg ?? 0;
  return (
    <svg className="horizon" viewBox="-30 -30 60 60" aria-hidden="true">
      <circle r="28" className="horizon__ring" />
      <g transform={`rotate(${-roll})`}>
        <line x1="-26" x2="26" y1={Math.max(-18, Math.min(18, pitch * 0.9))} y2={Math.max(-18, Math.min(18, pitch * 0.9))} className="horizon__line" />
      </g>
      <line x1="-8" x2="8" y1="0" y2="0" className="horizon__ref" />
    </svg>
  );
}

/** B-02 NÁKLON: pitch a roll z akcelerometru + plochý ukazatel horizontu. */
export function AttitudePanel() {
  const t = useT();
  const att = useAttitude();
  return (
    <Panel code="B-02" title={t('attitude.title')} className="readout">
      <div className="readout__row">
        <div>
          <span className="label">{t('attitude.pitch')}</span>
          <span className="readout__value">{fmtSigned(att?.pitchDeg, 0)}°</span>
        </div>
        <div>
          <span className="label">{t('attitude.roll')}</span>
          <span className="readout__value">{fmtSigned(att?.rollDeg, 0)}°</span>
        </div>
        <Horizon att={att} />
      </div>
    </Panel>
  );
}

/** B-03 TEPLOTA a B-04 NAPĚTÍ / PROUD (firmware je neměří → „—“, nikdy 0). */
export function TemperaturePanel() {
  const t = useT();
  const tel = useSession((s) => s.telemetry);
  return (
    <Panel code="B-03" title={t('temp.title')} className="readout">
      <div className="readout__row">
        <div>
          <span className="label">{t('temp.hull')}</span>
          <span className="readout__value">
            {fmt(tel?.temperatureC, 1)}
            <small> °C</small>
          </span>
        </div>
      </div>
    </Panel>
  );
}

export function PowerPanel() {
  const t = useT();
  const profile = useProfile();
  const tel = useSession((s) => s.telemetry);
  const known = profile.reportsPower && tel !== null;
  return (
    <Panel code="B-04" title={t('power.title')} className="readout">
      <div className="readout__row">
        <div>
          <span className="label">{t('power.voltage')}</span>
          <span className={`readout__value${known ? '' : ' is-unknown'}`}>
            {known ? fmt(tel.voltageV, 2) : DASH}
            <small> V</small>
          </span>
        </div>
        <div>
          <span className="label">{t('power.current')}</span>
          <span className={`readout__value${known ? '' : ' is-unknown'}`}>
            {known ? fmt(tel.currentMa / 1000, 2) : DASH}
            <small> A</small>
          </span>
        </div>
      </div>
      {!profile.reportsPower && <p className="readout__note">{t('power.note')}</p>}
    </Panel>
  );
}
