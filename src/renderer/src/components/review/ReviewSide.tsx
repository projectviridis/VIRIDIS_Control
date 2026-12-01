import { useMemo, useState } from 'react';
import { attitudeFromAccel } from '@shared/protocol';
import { cmdDrive } from '@shared/replay';
import { cardinal16, DASH, fmt, fmtHeading, fmtSigned } from '../../lib/format';
import { useT } from '../../lib/i18n';
import { nodeGlow } from '../../lib/drive';
import { useRovAsset } from '../../lib/rovModel';
import { useReplay } from '../../store/replay';
import { useSettings } from '../../store/settings';
import { BALLAST_FULL_ML } from '../BottomBar';
import { Horizon } from '../Readouts';
import { Panel } from '../Panel';
import { describePart } from '../twin/parts';
import { PlanView } from '../twin/PlanView';
import { Rov3D } from '../twin/Rov3D';
import { CourseMap } from '../sim/CourseMap';
import { courseFor } from '../../lib/simCourse';
import { fmtRunClock } from '../../lib/simText';
import { lastIndexAtOrBefore, progressFromEvents } from '../../lib/simReplay';

interface HoverState {
  part: string;
  x: number;
  y: number;
}

/** E-01 DIGITÁLNÍ DVOJČE v čase kurzoru: náklon z akcelerometru, trysky a balast podle zaznamenaného příkazu. */
export function ReviewTwin() {
  const t = useT();
  const loaded = useReplay((s) => s.loaded)!;
  const { profile } = loaded.index;
  const nodeMap = loaded.meta.settings.nodeMap;
  const mode = useSettings((s) => s.settings.twinMode);
  const updateSettings = useSettings((s) => s.update);
  const asset = useRovAsset(profile.model.file, 'full');
  const cmd = useReplay((s) => s.state?.cmd ?? null);
  const tlm = useReplay((s) => s.state?.tlm ?? null);
  const [hover, setHover] = useState<HoverState | null>(null);

  const drive = useMemo(() => cmdDrive(profile, cmd), [profile, cmd]);
  const glow = useMemo(() => nodeGlow(nodeMap, drive.intensity), [nodeMap, drive]);
  const attitude = useMemo(() => (tlm ? attitudeFromAccel(tlm.accelMps2) : null), [tlm]);
  const info = hover ? describePart(hover.part, nodeMap, t) : null;

  return (
    <Panel
      code="E-01"
      title={t('review.twin')}
      className="twin"
      actions={
        <div className="seg" role="tablist" aria-label={t('twin.view')}>
          <button role="tab" aria-selected={mode === '3d'} className={mode === '3d' ? 'is-on' : ''} onClick={() => updateSettings({ twinMode: '3d' })}>
            3D
          </button>
          <button role="tab" aria-selected={mode === 'plan'} className={mode === 'plan' ? 'is-on' : ''} onClick={() => updateSettings({ twinMode: 'plan' })}>
            {t('twin.plan')}
          </button>
        </div>
      }
    >
      <div className="twin__stage">
        {asset.status === 'loading' && <div className="twin__note">{t('twin.loading')}</div>}
        {asset.status === 'error' && <div className="twin__note twin__note--err">{t('twin.loadError', { message: asset.message })}</div>}
        {asset.status === 'ready' && mode === '3d' && (
          <Rov3D
            asset={asset.asset}
            glow={glow}
            pump={drive.pump}
            attitude={attitude}
            interactive
            xray
            hovered={hover?.part ?? null}
            onHover={(part, x, y) => setHover(part ? { part, x, y } : null)}
          />
        )}
        {asset.status === 'ready' && mode === 'plan' && asset.asset.plan && (
          <PlanView
            layout={asset.asset.plan}
            nodeByMotor={nodeMap}
            glow={glow}
            selectedNode={null}
            onHover={(node, x, y) => setHover(node ? { part: node, x, y } : null)}
            onSelect={() => undefined}
          />
        )}
      </div>
      {info && hover && (
        <div className="tooltip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
          <div className="tooltip__title">{info.title}</div>
          {info.subtitle && <div className="tooltip__sub">{info.subtitle}</div>}
        </div>
      )}
    </Panel>
  );
}

function Cell({ label, value, unit, sub }: { label: string; value: string; unit?: string; sub?: string }) {
  return (
    <div className="rv-cell">
      <span className="label">{label}</span>
      <span className={`rv-cell__value${value === DASH ? ' is-unknown' : ''}`}>
        {value}
        {unit && value !== DASH && <small> {unit}</small>}
      </span>
      {sub && <span className="rv-cell__sub">{sub}</span>}
    </div>
  );
}

/** E-02 HODNOTY v čase kurzoru: kurz, hloubka, náklon, teplota, balast. */
export function ReviewValues() {
  const t = useT();
  const loaded = useReplay((s) => s.loaded)!;
  const state = useReplay((s) => s.state);
  const hasDepth = loaded.index.profile.supportsExternalPressure;
  const tlm = state?.tlm ?? null;
  const att = state?.attitude ?? null;
  const pump = state?.pump ?? 'off';
  const pumpText = pump === 'out' ? '▲' : pump === 'in' ? '▼' : undefined;
  return (
    <Panel code="E-02" title={t('review.values')} className="readout rv-values">
      <div className="rv-values__body">
        <div className="rv-values__grid">
          <Cell label={t('review.heading')} value={tlm ? `${fmtHeading(tlm.headingDeg)}°` : DASH} unit={tlm ? cardinal16(tlm.headingDeg) : undefined} />
          {hasDepth ? (
            <Cell label={t('review.depth')} value={state?.ext ? fmt(state.ext.depthM, 2) : DASH} unit="m" sub={state?.ext && !state.ext.tared ? t('depth.untared') : undefined} />
          ) : (
            <Cell label={t('review.hullPressure')} value={tlm ? fmt(tlm.hullPressurePa / 1000, 1) : DASH} unit="kPa" />
          )}
          <Cell
            label={t('review.ballast')}
            value={tlm ? fmt(tlm.ballastWaterMl, 0) : DASH}
            unit="ml"
            sub={tlm ? `${fmt(Math.min(100, (tlm.ballastWaterMl / BALLAST_FULL_ML) * 100), 0)} %${pumpText ? ` ${pumpText}` : ''}` : pumpText}
          />
          <Cell label={t('review.pitch')} value={att ? `${fmtSigned(att.pitchDeg, 0)}°` : DASH} />
          <Cell label={t('review.roll')} value={att ? `${fmtSigned(att.rollDeg, 0)}°` : DASH} />
          <Cell label={t('review.temp')} value={tlm ? fmt(tlm.temperatureC, 1) : DASH} unit="°C" />
        </div>
        <Horizon att={att} />
      </div>
    </Panel>
  );
}

/** E-03 TRAŤ (jen záznam ze simulátoru): půdorys bazénu se stopou do kurzoru a polohou ponorky v čase kurzoru. */
export function ReviewCourse() {
  const t = useT();
  const sim = useReplay((s) => s.loaded?.sim ?? null);
  // jen index polohy a události v čase kurzoru (záznam má ~10 Hz), ne každý snímek přehrávání
  const poseIdx = useReplay((s) => (s.loaded?.sim ? lastIndexAtOrBefore(s.loaded.sim.poses, s.t) : -1));
  const evtIdx = useReplay((s) => (s.loaded?.sim ? lastIndexAtOrBefore(s.loaded.sim.evts, s.t) : -1));
  const pose = sim && poseIdx >= 0 ? sim.poses[poseIdx] : null;
  const course = useMemo(() => courseFor(pose?.courseSeed ?? null), [pose?.courseSeed]);
  const trail = useMemo(() => (sim ? sim.track.slice(0, poseIdx + 1) : []), [sim, poseIdx]);
  const progress = useMemo(() => (sim ? progressFromEvents(sim.evts, evtIdx >= 0 ? sim.evts[evtIdx].t : -1, course.plate.pucks.length) : null), [sim, evtIdx, course]);
  const rov = useMemo(() => (pose ? { pos: pose.pos, quat: pose.quat } : null), [pose]);
  if (!sim) return null;
  return (
    <Panel code="E-03" title={t('review.course')} className="rvcourse">
      <CourseMap course={course} rov={rov} trail={trail} progress={progress} />
      <div className="rvcourse__meta">
        <span>
          {t('review.course.score')} <b>{pose ? fmt(pose.score, 1) : DASH}</b> / 90
        </span>
        <span>
          {t('sim.contacts')} <b>{pose?.contacts ?? DASH}</b>
        </span>
        <span>
          {t('review.course.time')} <b>{pose ? fmtRunClock(pose.elapsedS) : DASH}</b>
        </span>
      </div>
    </Panel>
  );
}
