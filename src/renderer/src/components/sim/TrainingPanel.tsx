import { useEffect, useMemo, useState } from 'react';
import type { MsgKey } from '@shared/i18n';
import { ROBO2027 } from '@shared/sim/course';
import type { RunPhase, SimState } from '@shared/sim/types';
import { DASH, fmt } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { courseFor } from '../../lib/simCourse';
import { END_KEYS, fmtRunClock, simEventText } from '../../lib/simText';
import { SIM_VIEWS, simActions, useSim, type SimView } from '../../store/sim';
import { Panel } from '../Panel';
import { CourseMap } from './CourseMap';

const MAX_SCORE = 90;
const DOCK_HOLD_S = ROBO2027.rules.dockHoldS;
const VIEW_KEYS: Record<SimView, MsgKey> = { onboard: 'sim.view.onboard', chase: 'sim.view.chase', top: 'sim.view.top' };
const PHASE_KEYS: Record<RunPhase, MsgKey> = { free: 'sim.phase.free', ready: 'sim.phase.ready', running: 'sim.phase.running', finished: 'sim.phase.finished' };

type Mark = 'todo' | 'partial' | 'done';

function Row({ mark, label, value, sub, children }: { mark: Mark; label: string; value?: string; sub?: string; children?: React.ReactNode }) {
  return (
    <li className={`chk chk--${mark}`}>
      <i className="chk__mark" aria-hidden="true" />
      <span className="chk__body">
        <span className="chk__label">{label}</span>
        {sub && <span className="chk__sub">{sub}</span>}
        {children}
      </span>
      {value && <span className="chk__value">{value}</span>}
    </li>
  );
}

function Checklist({ run }: { run: SimState['run'] | null }) {
  const t = useT();
  const p = run?.progress ?? null;
  const objects = p ? p.objectsInTarget.filter(Boolean).length : 0;
  const objectsTotal = p ? p.objectsInTarget.length : 3;
  const dockHold = p?.dockHoldS ?? 0;
  const slalomMark: Mark = p?.slalom.done ? 'done' : p && (p.slalom.entry || p.slalom.polesDone > 0) ? 'partial' : 'todo';
  const yn = (v: boolean | undefined) => (v ? '✓' : '·');
  return (
    <ul className="chklist">
      <Row mark={p?.startGate ? 'done' : 'todo'} label={t('sim.item.startGate')} value={p?.startGate ? '10' : DASH} />
      <Row
        mark={slalomMark}
        label={t('sim.item.slalom')}
        value={p ? `${p.slalom.polesDone}/${p.slalom.polesTotal}` : DASH}
        sub={`${t('sim.item.slalomIn')} ${yn(p?.slalom.entry)} · ${t('sim.item.slalomOut')} ${yn(p?.slalom.exit)}`}
      />
      <Row mark={p?.tunnel ? 'done' : 'todo'} label={t('sim.item.tunnel')} value={p?.tunnel ? '10' : DASH} />
      <Row mark={objects === objectsTotal ? 'done' : objects > 0 ? 'partial' : 'todo'} label={t('sim.item.objects')} value={`${objects}/${objectsTotal}`} />
      <Row
        mark={p?.dock ? 'done' : dockHold > 0 ? 'partial' : 'todo'}
        label={t('sim.item.dock')}
        value={p?.dockInside && !p.dock && dockHold < 0.5 ? t('sim.dock.hold') : `${fmt(Math.min(dockHold, DOCK_HOLD_S), 0)}/${DOCK_HOLD_S} s`}
      >
        <span className="chk__bar">
          <i style={{ width: `${Math.min(100, (dockHold / DOCK_HOLD_S) * 100)}%` }} />
        </span>
      </Row>
    </ul>
  );
}

/** Přepínač pohledu kamery (stejný stav jako klávesa C). */
export function ViewSwitch() {
  const t = useT();
  const view = useSim((s) => s.view);
  const setView = useSim((s) => s.setView);
  return (
    <div className="seg" role="tablist" aria-label={t('sim.view.label')}>
      {SIM_VIEWS.map((v) => (
        <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'is-on' : ''} onClick={() => setView(v)}>
          {t(VIEW_KEYS[v])}
        </button>
      ))}
    </div>
  );
}

/** C-02 TRÉNINK: hodiny jízdy, úkoly podle pravidel, penalizace a odhad skóre, minimapa se stopou. */
export function TrainingPanel() {
  const t = useT();
  const st = useSim((s) => s.state);
  const trail = useSim((s) => s.trail);
  const [map, setMap] = useState(() => window.innerHeight >= 860);
  const run = st?.run ?? null;
  const phase: RunPhase = run?.phase ?? 'free';
  const active = phase === 'running' || phase === 'ready';
  const elapsed = run?.elapsedS ?? 0;
  const limit = run?.limitS ?? 600;
  const clockCls = phase === 'running' && elapsed >= limit ? ' is-alarm' : phase === 'running' && elapsed >= limit - 60 ? ' is-warn' : '';
  const course = useMemo(() => courseFor(st?.courseSeed ?? null), [st?.courseSeed]);
  const jitter = (st?.courseSeed ?? null) !== null;

  return (
    <Panel code="C-02" title={t('sim.title')} className="train">
      <div className="train__top">
        <span className={`train__phase train__phase--${phase}`}>{t(PHASE_KEYS[phase])}</span>
        <span className={`train__clock${clockCls}`}>
          {fmtRunClock(elapsed)}
          <small> / {fmtRunClock(limit)}</small>
        </span>
      </div>
      {phase === 'ready' && <p className="train__hint">{t('sim.readyHint')}</p>}

      <Checklist run={run} />

      <div className="train__score">
        <div>
          <span className="label">{t('sim.score')}</span>
          <span className="train__scoreval">
            {run ? fmt(run.score, 1) : DASH}
            <small> / {MAX_SCORE}</small>
          </span>
        </div>
        <div className="train__subscores">
          <span>
            {t('sim.contacts')} <b className={run && run.contacts > 0 ? 'is-warn' : ''}>{run?.contacts ?? 0}×</b> <small>−{fmt(run?.penalty ?? 0, 0)} {t('sim.pointsShort')}</small>
          </span>
          <span>
            {t('sim.compactness')} <b>{run ? fmt(run.scoreBreakdown.compactness, 1) : DASH}</b>
          </span>
        </div>
      </div>

      <div className="train__buttons">
        <button className="btn btn--primary" onClick={simActions.startRun}>
          {t(phase === 'finished' ? 'sim.runAgain' : 'sim.startRun')}
        </button>
        <button className="btn" onClick={simActions.stopRun} disabled={!active}>
          {t('sim.giveUp')}
        </button>
        <button className="btn btn--ghost" onClick={simActions.reset}>
          {t('sim.backToStart')}
        </button>
      </div>

      <label className="check train__jitter" title={t('sim.jitterHint')}>
        <input type="checkbox" checked={jitter} onChange={(e) => simActions.setJitter(e.target.checked)} />
        <span>{t('sim.jitter')}</span>
      </label>

      <div className="train__view">
        <span className="label">
          {t('sim.view.label')} <kbd>C</kbd>
        </span>
        <ViewSwitch />
      </div>

      <button className="train__mapbtn label" onClick={() => setMap((v) => !v)} aria-expanded={map}>
        {t('sim.map')} {map ? '▾' : '▸'}
      </button>
      {map && <CourseMap className="train__map" course={course} rov={st?.rov ?? null} trail={trail} pucks={st?.pucks ?? null} progress={run?.progress ?? null} />}
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------
// výsledky jízdy
// ---------------------------------------------------------------------------------------------

const BREAKDOWN: { key: keyof SimState['run']['scoreBreakdown']; label: MsgKey; max: number }[] = [
  { key: 'startGate', label: 'sim.item.startGate', max: 10 },
  { key: 'slalom', label: 'sim.item.slalom', max: 10 },
  { key: 'tunnel', label: 'sim.item.tunnel', max: 10 },
  { key: 'objects', label: 'sim.item.objects', max: 30 },
  { key: 'dock', label: 'sim.item.dock', max: 15 },
  { key: 'compactness', label: 'sim.compactness', max: 15 },
];

/** Karta s výsledkem po dokončené jízdě: rozpis bodů, čas, důvod ukončení, „Znovu“. */
export function RunResults() {
  const t = useT();
  const st = useSim((s) => s.state);
  const dismissed = useSim((s) => s.resultsDismissed);
  const dismiss = useSim((s) => s.dismissResults);
  const run = st?.run;
  if (!run || run.phase !== 'finished' || dismissed) return null;
  const b = run.scoreBreakdown;
  return (
    <div className="results" role="dialog" aria-label={t('sim.results.title')}>
      <div className="panel__head">
        <span className="panel__code">C-03</span>
        <span className="panel__title">{t('sim.results.title')}</span>
      </div>
      <table className="results__table">
        <tbody>
          {BREAKDOWN.map((r) => (
            <tr key={r.key}>
              <td>{t(r.label)}</td>
              <td className="num">
                {fmt(b[r.key], r.key === 'compactness' ? 1 : 0)} <small>/ {r.max}</small>
              </td>
            </tr>
          ))}
          <tr className={b.penalty > 0 ? 'is-warn' : ''}>
            <td>
              {t('sim.results.penalty')} <small>({run.contacts}×)</small>
            </td>
            <td className="num">−{fmt(b.penalty, 0)}</td>
          </tr>
          <tr className="results__total">
            <td>{t('sim.results.total')}</td>
            <td className="num">
              {fmt(run.score, 1)} <small>/ {MAX_SCORE}</small>
            </td>
          </tr>
        </tbody>
      </table>
      <p className="results__meta">
        {t('sim.results.time')}: <b>{fmtRunClock(run.elapsedS)}</b> · {run.endReason ? t(END_KEYS[run.endReason]) : DASH}
      </p>
      <p className="results__note">{t('sim.results.note')}</p>
      <div className="row">
        <button className="btn btn--primary" onClick={simActions.startRun}>
          {t('sim.results.again')}
        </button>
        <button className="btn btn--ghost" onClick={dismiss}>
          {t('sim.results.close')}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// toasty
// ---------------------------------------------------------------------------------------------

const TOAST_MS = 3200;

/** Krátká oznámení o splněných úkolech a dotycích (dole uprostřed). */
export function SimToasts() {
  const t = useT();
  const toasts = useSim((s) => s.toasts);
  const [tick, setTick] = useState(0);
  // překreslí se ve chvíli, kdy vyprší nejstarší zobrazený toast
  useEffect(() => {
    const t0 = Date.now();
    const expiries = toasts.map((x) => x.at + TOAST_MS - t0).filter((ms) => ms > 0);
    if (expiries.length === 0) return;
    const id = setTimeout(() => setTick((n) => n + 1), Math.min(...expiries) + 30);
    return () => clearTimeout(id);
  }, [toasts, tick]);
  const now = Date.now();
  const shown = toasts.filter((x) => now - x.at < TOAST_MS);
  if (shown.length === 0) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {shown.map((x) => {
        const text = simEventText(t, x.ev);
        return text ? (
          <div key={x.id} className={`toast${x.ev.type === 'contact' ? ' toast--contact' : ''}`}>
            {text}
          </div>
        ) : null;
      })}
    </div>
  );
}
