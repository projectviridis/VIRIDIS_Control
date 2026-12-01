import { type ControlAction } from '@shared/protocol';
import { telemetryAgeLevel } from '@shared/alarms';
import { DASH, fmt, fmtAge } from '../lib/format';
import { useT } from '../lib/i18n';
import { keyLabel } from '../lib/keys';
import { useDrive, useNow, usePressedSet, useProfile, useTelemetryAge } from '../lib/hooks';
import { useSession } from '../store/session';
import { useSettings } from '../store/settings';
import { useUi } from '../store/ui';
import { PWM_MAX } from '../lib/drive';

/** Odhad plného balastu pro zobrazení (firmware kapacitu neposílá; popisek říká „odhad“). */
export const BALLAST_FULL_ML = 140;
const SEGMENTS = 16;

/** C-01 BALAST: odhad naplnění nádrže a směr čerpadla. */
export function BallastBar() {
  const ml = useSession((s) => s.telemetry?.ballastWaterMl ?? null);
  const { pump } = useDrive();
  const t = useT();
  const filled = ml === null ? 0 : Math.round(Math.min(1, ml / BALLAST_FULL_ML) * SEGMENTS);
  return (
    <div className="bar__block ballast">
      <div className="bar__head">
        <span className="panel__code">C-01</span>
        <span className="panel__title">{t('bar.ballast')}</span>
        <span className="label label--dim">{t('bar.estimate')}</span>
      </div>
      <div className="ballast__row">
        <div className="ballast__cells" aria-hidden="true">
          {Array.from({ length: SEGMENTS }, (_, i) => (
            <span key={i} className={`ballast__cell${i < filled ? ' is-on' : ''}${i < filled && pump === 'in' ? ' is-in' : ''}`} />
          ))}
        </div>
        <span className="ballast__ml">
          {fmt(ml, 0)}
          <small> ml</small>
        </span>
        <span className={`ballast__dir${pump !== 'off' ? ` is-${pump}` : ''}`}>
          {pump === 'in' && (
            <>
              <i className="tri tri--down" /> {t('bar.filling')}
            </>
          )}
          {pump === 'out' && (
            <>
              <i className="tri tri--up" /> {t('bar.draining')}
            </>
          )}
          {pump === 'off' && DASH}
        </span>
      </div>
    </div>
  );
}

const KEY_GROUPS: ControlAction[][] = [['w', 'a', 's', 'd'], ['q', 'e'], ['i', 'k']];

/** Klávesové „čepičky“ jen pro akce, které profil nabízí; svítí, když jsou stisknuté. */
export function KeyStrip() {
  const t = useT();
  const profile = useProfile();
  const bindings = useSettings((s) => s.settings.bindings);
  const pressed = usePressedSet();
  const press = useSession((s) => s.press);
  const release = useSession((s) => s.release);
  return (
    <div className="bar__block keys">
      <div className="keys__groups">
        {KEY_GROUPS.map((g) => {
          const actions = g.filter((a) => profile.controlActions.includes(a));
          if (actions.length === 0) return null;
          return (
            <div className="keys__group" key={g.join('')}>
              {actions.map((a) => (
                <button
                  key={a}
                  type="button"
                  tabIndex={-1}
                  className={`keycap${pressed.has(a) ? ' is-down' : ''}`}
                  title={t(`action.${a}`)}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    press(a);
                  }}
                  onPointerUp={() => release(a)}
                  onPointerCancel={() => release(a)}
                >
                  <span className="keycap__key">{keyLabel(bindings[a], t)}</span>
                  <span className="keycap__label">{t(`action.short.${a}`)}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** PWM motorů (hlavní posuvník nastaví všechny aktivní motory) a limit čerpadla. */
export function DriveSliders() {
  const t = useT();
  const profile = useProfile();
  const motorPwm = useSettings((s) => s.settings.motorPwm);
  const pumpLimit = useSettings((s) => s.settings.pumpLimit);
  const update = useSettings((s) => s.update);
  const active = profile.activeMotors.map((m) => motorPwm[m - 1]);
  const mean = Math.round(active.reduce((a, b) => a + b, 0) / Math.max(1, active.length));
  const uniform = active.every((v) => v === active[0]);

  const setAll = (v: number) => {
    const next = [...motorPwm];
    for (const m of profile.activeMotors) next[m - 1] = v;
    update({ motorPwm: next });
  };

  return (
    <div className="bar__block sliders">
      <label className="slider">
        <span className="label">{t('bar.motorPwm')}</span>
        <input type="range" min={0} max={PWM_MAX} value={mean} onChange={(e) => setAll(Number(e.target.value))} tabIndex={-1} />
        <span className="slider__value">{uniform ? mean : `~${mean}`}</span>
      </label>
      <label className="slider">
        <span className="label">{t('bar.pumpLimit')}</span>
        <input type="range" min={0} max={PWM_MAX} value={pumpLimit} onChange={(e) => update({ pumpLimit: Number(e.target.value) })} tabIndex={-1} />
        <span className="slider__value">{pumpLimit}</span>
      </label>
    </div>
  );
}

/** Linka: port, baud, TX Hz, stáří telemetrie (žlutě > 1,5 s, červeně > 3 s) a počet CRC chyb. */
export function LinkReadout() {
  const t = useT();
  const link = useSession((s) => s.link);
  const kind = useSession((s) => s.kind);
  const now = useNow(250);
  const age = useTelemetryAge(now);
  const level = telemetryAgeLevel(age);
  const received = useSession((s) => s.telemetryAt) !== null;
  return (
    <div className="bar__block linkro">
      <div className="linkro__line">
        <span className="linkro__port">{link.simulated ? t('common.simulator') : (link.port ?? DASH)}</span>
        {link.baud && <span className="linkro__dim">{link.baud} Bd</span>}
        <span className="linkro__dim">{kind ?? ''}</span>
      </div>
      <div className="linkro__line">
        <span>
          <span className="label">TX</span> <b>{fmt(link.txHz, link.txHz % 1 === 0 ? 0 : 1)}</b> Hz
        </span>
        <span className={`linkro__rx is-${level}`}>
          <span className="label">RX</span> <b>{received ? fmtAge(age) : DASH}</b>
        </span>
        <span className={link.checksumErrors > 0 ? 'linkro__crc is-warn' : 'linkro__crc'}>
          <span className="label">CRC</span> <b>{link.checksumErrors}</b>
        </span>
      </div>
    </div>
  );
}

export function BottomBar() {
  const t = useT();
  const toggleDrawer = useUi((s) => s.toggleDrawer);
  const setHelp = useUi((s) => s.setHelp);
  const drawerOpen = useUi((s) => s.drawerOpen);
  return (
    <footer className="bottombar">
      <BallastBar />
      <KeyStrip />
      <DriveSliders />
      <LinkReadout />
      <div className="bar__block bar__buttons">
        <button className={`iconbtn${drawerOpen ? ' is-on' : ''}`} onClick={toggleDrawer} title={t('bar.panelTitle')} aria-label={t('bar.panel')}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M3 5h14M3 10h14M3 15h14" />
          </svg>
        </button>
        <button className="iconbtn" onClick={() => setHelp(true)} title={t('bar.helpTitle')} aria-label={t('bar.help')}>
          <span>?</span>
        </button>
      </div>
    </footer>
  );
}
