import { useMemo } from 'react';
import { DASH, fmt, localizeDecimal, MINUS } from '../lib/format';
import { useProfile } from '../lib/hooks';
import { useT } from '../lib/i18n';
import { useSession } from '../store/session';
import { useUi } from '../store/ui';
import { Panel } from './Panel';

const RANGES = [5, 10, 20, 50];

/** Rozsah stupnice [m]: nejmenší z řady, do které se hloubka s rezervou vejde. */
export function gaugeRange(depthM: number): number {
  return RANGES.find((r) => depthM * 1.15 <= r) ?? RANGES[RANGES.length - 1];
}

/** A-02 HLOUBKA (V4): svislá stupnice jako na webu – „uplavaná“ část v barvě signal a kurzor s hodnotou. */
export function DepthGauge() {
  const profile = useProfile();
  if (!profile.supportsExternalPressure) return <NoDepthSensor />;
  return <Gauge />;
}

function Gauge() {
  const t = useT();
  const ext = useSession((s) => s.ext);
  const verticalSpeed = useSession((s) => s.verticalSpeed);
  const depth = ext ? Math.max(0, ext.depthM) : null;
  const range = gaugeRange(depth ?? 0);
  const ticks = useMemo(() => Array.from({ length: 11 }, (_, i) => (range / 10) * i), [range]);
  const pct = depth === null ? 0 : Math.min(100, (depth / range) * 100);
  const untared = ext !== null && !ext.tared;

  return (
    <Panel code="A-02" title={t('depth.title')} className="gauge">
      <div className="gauge__body">
        <div className="gauge__track">
          {ticks.map((tick, i) => (
            <div key={tick} className={`gauge__tick${i % 2 === 0 ? ' gauge__tick--major' : ''}`} style={{ top: `${(tick / range) * 100}%` }}>
              {i % 2 === 0 && <span>{`${MINUS}${localizeDecimal(String(Math.round(tick * 10) / 10)).padStart(3, '0')}`}</span>}
            </div>
          ))}
          <div className="gauge__rail" />
          <div className="gauge__fill" style={{ height: `${pct}%` }} />
          <div className="gauge__cursor" style={{ top: `${pct}%` }} />
        </div>
      </div>
      <div className={`gauge__value${untared ? ' is-stale' : ''}`}>
        <span className="gauge__num">{depth === null ? DASH : `${MINUS}${fmt(depth, 2)}`}</span>
        <span className="gauge__unit">m</span>
      </div>
      <div className="gauge__vs">
        {verticalSpeed === null ? (
          <span>{DASH}</span>
        ) : (
          <span>
            <i className={`gauge__arrow${verticalSpeed < 0 ? ' is-up' : ''}`} />
            {fmt(Math.abs(verticalSpeed), 2)} m/s
          </span>
        )}
      </div>
      {untared && (
        <div className="chip chip--warn">
          <span>{t('depth.untared')}</span>
          <button className="chip__btn" onClick={() => useUi.getState().openDrawer('calibration')}>
            {t('depth.tare')}
          </button>
        </div>
      )}
    </Panel>
  );
}

function NoDepthSensor() {
  const t = useT();
  const hullPa = useSession((s) => s.telemetry?.hullPressurePa ?? null);
  return (
    <Panel code="A-02" title={t('depth.title')} className="gauge gauge--none">
      <p className="gauge__none">{t('depth.noSensor')}</p>
      <div className="gauge__diag">
        <span className="label">{t('depth.hullPressure')}</span>
        <span className="mono">{hullPa === null ? DASH : `${fmt(hullPa / 1000, 1)} kPa`}</span>
      </div>
    </Panel>
  );
}
