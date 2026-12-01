import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Translator } from '@shared/i18n';
import type { EvtEvent, SimEvtEvent } from '@shared/missions';
import {
  downsampleMinMax,
  laneSegments,
  seriesOf,
  stateAt,
  valueAt,
  type AlarmInterval,
  type ReplayIndex,
  type Series,
} from '@shared/replay';
import { cardinal16, DASH, fmt, fmtClock, fmtHeading, fmtSigned } from '../../lib/format';
import { useElementSize } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { simEventText } from '../../lib/simText';
import { useReplay, type LoadedMission } from '../../store/replay';
import { buildLineRows, niceTimeTicks, packAlarms, type LineColor, type LineRowDef } from './rows';

const LINE_COLORS: Record<LineColor, string> = { signal: 'var(--signal)', sky: 'var(--sky)', ink: 'var(--ink-2)' };
const PAD_Y = 3;
/** Jak daleko od značky události (px) se ještě ukáže v tooltipu. */
const MARKER_HIT_PX = 7;
const NO_SIM_EVTS: readonly SimEvtEvent[] = [];

// ---------- pomocné ----------

/** Čárová dráha řady v pixelech; hodně dlouhé řady se před kreslením zhustí (min/max na pixel). */
function linePath(s: Series, row: LineRowDef, w: number, h: number, durationMs: number): { d: string; xs: number[]; ys: number[] } {
  const [lo, hi] = row.domain;
  const ds = downsampleMinMax(s, 0, durationMs, Math.max(1, Math.floor(w)));
  const xs: number[] = [];
  const ys: number[] = [];
  let d = '';
  for (let i = 0; i < ds.t.length; i++) {
    const x = durationMs > 0 ? (ds.t[i] / durationMs) * w : 0;
    const f = (ds.v[i] - lo) / (hi - lo || 1);
    const y = PAD_Y + (row.invert ? f : 1 - f) * (h - PAD_Y * 2);
    const gap = i === 0 || (row.wrap && Math.abs(ds.v[i] - ds.v[i - 1]) > 180);
    d += `${gap ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
    xs.push(x);
    ys.push(y);
  }
  return { d, xs, ys };
}

function markerColor(e: EvtEvent): string {
  if (e.ok === false) return 'var(--alarm)';
  if (e.name === 'focusLost') return 'var(--warn)';
  if (e.name === 'focusRegained') return 'var(--ink-2)';
  if (e.name === 'videoStart' || e.name === 'videoStop') return 'var(--sky)';
  return 'var(--signal)';
}

const alarmColor = (level: AlarmInterval['level']) => (level === 'alarm' ? 'var(--alarm)' : 'var(--warn)');

// ---------- jednotlivé grafy ----------

const LineChart = memo(function LineChart(props: {
  row: LineRowDef;
  data: Series[];
  durationMs: number;
  w: number;
  h: number;
  timeTicks: number[];
}) {
  const { row, data, durationMs, w, h, timeTicks } = props;
  const [lo, hi] = row.domain;
  const yOf = (v: number) => PAD_Y + (row.invert ? (v - lo) / (hi - lo || 1) : 1 - (v - lo) / (hi - lo || 1)) * (h - PAD_Y * 2);
  const paths = useMemo(() => data.map((s) => linePath(s, row, w, h, durationMs)), [data, row, w, h, durationMs]);
  const first = row.ticks[0];
  const last = row.ticks[row.ticks.length - 1];
  const baseY = yOf(lo);
  return (
    <svg className="tl__svg" width={w} height={h} role="img">
      {timeTicks.map((t) => (
        <line key={t} className="tl__vgrid" x1={(t / (durationMs || 1)) * w} x2={(t / (durationMs || 1)) * w} y1={0} y2={h} />
      ))}
      {row.ticks.map((v) => (
        <line key={v} className={v === first || v === last ? 'tl__hgrid tl__hgrid--edge' : 'tl__hgrid'} x1={0} x2={w} y1={yOf(v)} y2={yOf(v)} />
      ))}
      {row.ticks.length > 0 &&
        [first, last].map((v, i) => (
          <text key={i} className="tl__ytick" x={4} y={yOf(v) + (yOf(v) < h / 2 ? 10 : -3)}>
            {fmt(v, row.digits)}
          </text>
        ))}
      {row.fill && paths[0] && paths[0].xs.length > 1 && (
        <path
          className="tl__area"
          d={`${paths[0].d}L${paths[0].xs[paths[0].xs.length - 1].toFixed(1)} ${baseY.toFixed(1)}L${paths[0].xs[0].toFixed(1)} ${baseY.toFixed(1)}Z`}
        />
      )}
      {paths.map((p, i) => (
        <g key={row.series[i].key}>
          <path className="tl__line" d={p.d} stroke={LINE_COLORS[row.series[i].color]} />
          {p.xs.length > 0 && p.xs.length <= 150 && w / p.xs.length > 5 && p.xs.map((x, k) => <circle key={k} className="tl__dot" cx={x} cy={p.ys[k]} r={1.7} fill={LINE_COLORS[row.series[i].color]} />)}
        </g>
      ))}
    </svg>
  );
});

const LaneChart = memo(function LaneChart(props: { index: ReplayIndex; durationMs: number; w: number; h: number; timeTicks: number[] }) {
  const { index, durationMs, w, h, timeTicks } = props;
  const lanes = useMemo(() => laneSegments(index), [index]);
  const rows = lanes.motors.length + 1;
  const laneH = h / rows;
  const xOf = (t: number) => (t / (durationMs || 1)) * w;
  return (
    <svg className="tl__svg" width={w} height={h} role="img">
      {timeTicks.map((t) => (
        <line key={t} className="tl__vgrid" x1={xOf(t)} x2={xOf(t)} y1={0} y2={h} />
      ))}
      {Array.from({ length: rows }, (_, i) => (
        <line key={i} className="tl__hgrid" x1={0} x2={w} y1={(i + 1) * laneH} y2={(i + 1) * laneH} />
      ))}
      {lanes.motors.map((lane, i) =>
        lane.segments.map((s, k) => (
          <rect
            key={`${lane.motor}-${k}`}
            x={xOf(s.t0)}
            y={i * laneH + 1.5}
            width={Math.max(1.5, xOf(s.t1) - xOf(s.t0))}
            height={Math.max(1, laneH - 3)}
            fill="var(--signal)"
            fillOpacity={0.3 + 0.7 * s.level}
          />
        )),
      )}
      {lanes.pump.map((s, k) => (
        <rect
          key={`p-${k}`}
          x={xOf(s.t0)}
          y={lanes.motors.length * laneH + 1.5}
          width={Math.max(1.5, xOf(s.t1) - xOf(s.t0))}
          height={Math.max(1, laneH - 3)}
          fill={s.dir === 'in' ? 'var(--sky)' : 'var(--signal)'}
          fillOpacity={0.3 + 0.7 * s.level}
        />
      ))}
    </svg>
  );
});

const EventsChart = memo(function EventsChart(props: {
  index: ReplayIndex;
  alarms: AlarmInterval[];
  simEvts: readonly SimEvtEvent[];
  durationMs: number;
  w: number;
  h: number;
  timeTicks: number[];
}) {
  const { index, alarms, simEvts, durationMs, w, h, timeTicks } = props;
  const packed = useMemo(() => packAlarms(alarms), [alarms]);
  const laneCount = Math.max(1, ...packed.map((p) => p.lane + 1));
  const markerH = Math.min(12, Math.round(h * 0.5));
  const barArea = h - markerH - 3;
  const barH = Math.max(2, Math.floor(barArea / laneCount) - 1);
  const xOf = (t: number) => (t / (durationMs || 1)) * w;
  const cy = markerH / 2 + 1;
  return (
    <svg className="tl__svg" width={w} height={h} role="img">
      {timeTicks.map((t) => (
        <line key={t} className="tl__vgrid" x1={xOf(t)} x2={xOf(t)} y1={0} y2={h} />
      ))}
      <line className="tl__hgrid" x1={0} x2={w} y1={markerH + 1.5} y2={markerH + 1.5} />
      {packed.map(({ alarm, lane }, i) => (
        <rect
          key={i}
          x={xOf(alarm.startT)}
          y={markerH + 3 + lane * (barH + 1)}
          width={Math.max(2, xOf(alarm.endT) - xOf(alarm.startT))}
          height={barH}
          fill={alarmColor(alarm.level)}
          fillOpacity={0.85}
        />
      ))}
      {index.evt.map((e, i) => {
        const x = xOf(e.t);
        return <path key={i} d={`M${x - 3.5} ${cy}L${x} ${cy - 4}L${x + 3.5} ${cy}L${x} ${cy + 4}Z`} fill={markerColor(e)} />;
      })}
      {simEvts.map((e, i) => {
        const x = xOf(e.t);
        // dotyk překážky = červená tečka, splněný úkol = zelený kroužek, začátek/konec jízdy = čtvereček
        if (e.ev.type === 'contact') return <circle key={`s${i}`} cx={x} cy={cy} r={3.4} fill="var(--alarm)" />;
        if (e.ev.type === 'progress') return <circle key={`s${i}`} cx={x} cy={cy} r={3.2} fill="none" stroke="var(--signal)" strokeWidth={1.7} />;
        return <rect key={`s${i}`} x={x - 2.5} y={cy - 2.5} width={5} height={5} fill="var(--ink)" />;
      })}
    </svg>
  );
});

function TimeAxis({ durationMs, w, h, ticks }: { durationMs: number; w: number; h: number; ticks: number[] }) {
  return (
    <svg className="tl__svg" width={w} height={h} role="img">
      <line className="tl__hgrid tl__hgrid--edge" x1={0} x2={w} y1={0.5} y2={0.5} />
      {ticks.map((t) => {
        const x = (t / (durationMs || 1)) * w;
        return (
          <g key={t}>
            <line className="tl__tick" x1={x} x2={x} y1={0} y2={5} />
            <text className="tl__xtick" x={Math.min(Math.max(x, 14), w - 14)} y={h - 3} textAnchor="middle">
              {fmtClock(t)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ---------- levý popisný sloupec ----------

function formatRowValue(row: LineRowDef, state: ReturnType<typeof stateAt> | null): ReactNode {
  if (!state) return DASH;
  switch (row.id) {
    case 'depth':
      return state.ext ? `${fmt(state.ext.depthM, 2)} m` : DASH;
    case 'hull':
      return state.tlm ? `${fmt(state.tlm.hullPressurePa / 1000, 1)} kPa` : DASH;
    case 'heading':
      return state.tlm ? `${fmtHeading(state.tlm.headingDeg)}° ${cardinal16(state.tlm.headingDeg)}` : DASH;
    case 'attitude':
      return state.attitude ? (
        <>
          <span className="tl__v-signal">{fmtSigned(state.attitude.pitchDeg, 0)}°</span> <span className="tl__v-sky">{fmtSigned(state.attitude.rollDeg, 0)}°</span>
        </>
      ) : (
        DASH
      );
    case 'temp':
      return state.tlm ? `${fmt(state.tlm.temperatureC, 1)} °C` : DASH;
    case 'ballast':
      return state.tlm ? `${fmt(state.tlm.ballastWaterMl, 0)} ml` : DASH;
  }
}

function RowLabel({ row, line }: { row: LineRowDef; line: number }) {
  const t = useT();
  const state = useReplay((s) => s.state);
  return (
    <div className="tl__label" style={{ gridRow: line, gridColumn: 1 }}>
      <span className="tl__title">{t(row.title)}</span>
      <span className="tl__value">{formatRowValue(row, state)}</span>
    </div>
  );
}

function LaneLabel({ motor }: { motor: number }) {
  const level = useReplay((s) => s.state?.intensity[motor - 1] ?? 0);
  return <span className={`tl__lane${level > 0 ? ' is-on' : ''}`}>M{motor}</span>;
}

function PumpLabel() {
  const t = useT();
  const pump = useReplay((s) => s.state?.pump ?? 'off');
  return <span className={`tl__lane${pump !== 'off' ? ` is-on is-${pump}` : ''}`}>{t('review.pump')}</span>;
}

function Playhead({ durationMs }: { durationMs: number }) {
  const left = useReplay((s) => (durationMs > 0 ? (s.t / durationMs) * 100 : 0));
  return <div className="tl__playhead" style={{ left: `${left}%` }} />;
}

// ---------- tooltip ----------

interface Hover {
  x: number;
  t: number;
  clientX: number;
  clientY: number;
  row: string | null;
}

function tooltipFor(
  hover: Hover,
  tr: Translator,
  loaded: LoadedMission,
  lineRows: LineRowDef[],
  lineData: Series[][],
  tolMs: number,
): { title: string; lines: string[] } | null {
  const { index, alarms } = loaded;
  const clock = fmtClock(hover.t);
  const rowIdx = lineRows.findIndex((r) => r.id === hover.row);
  if (rowIdx >= 0) {
    const row = lineRows[rowIdx];
    const lines = row.series.map((s, i) => {
      const v = valueAt(lineData[rowIdx][i], hover.t);
      const name = s.label ? `${tr(s.label)} ` : '';
      if (v === null) return `${name}${DASH}`;
      if (row.id === 'heading') return `${fmtHeading(v)}° ${cardinal16(v)}`;
      const num = row.id === 'attitude' ? fmtSigned(v, row.digits) : fmt(v, row.digits);
      return `${name}${num}${row.unit === '°' ? '' : ' '}${row.unit}`;
    });
    return { title: `${tr(row.title)} · ${clock}`, lines };
  }
  if (hover.row === 'lanes') {
    const st = stateAt(index, hover.t);
    const lines = index.profile.activeMotors.map((m) => `M${m} ${fmt((st.intensity[m - 1] ?? 0) * 100, 0)} %`);
    lines.push(`${tr('review.pump')} ${st.pump === 'off' ? DASH : `${tr(st.pump === 'out' ? 'review.pumpOut' : 'review.pumpIn')} · ${fmt((st.pumpPwm / 254) * 100, 0)} %`}`);
    return { title: `${tr('review.thrusters')} · ${clock}`, lines };
  }
  if (hover.row === 'events') {
    const lines: string[] = [];
    for (const e of index.evt) {
      if (Math.abs(e.t - hover.t) > tolMs) continue;
      lines.push(`${fmtClock(e.t)} ${tr(`evt.${e.name}`)}${e.ok === false ? ` (${tr('evt.failed')})` : ''}${e.detail ? ` · ${e.detail}` : ''}`);
    }
    for (const a of alarms) {
      if (hover.t >= a.startT - tolMs && hover.t <= a.endT + tolMs) {
        lines.push(`${tr(a.title)} · ${fmtClock(a.startT)}–${fmtClock(a.endT)}`);
      }
    }
    for (const e of loaded.sim?.evts ?? []) {
      if (Math.abs(e.t - hover.t) > tolMs) continue;
      const text = simEventText(tr, e.ev);
      if (text) lines.push(`${fmtClock(e.t)} ${text}`);
    }
    return lines.length > 0 ? { title: `${tr('review.events')} · ${clock}`, lines: lines.slice(0, 6) } : { title: `${tr('review.events')} · ${clock}`, lines: [DASH] };
  }
  return { title: clock, lines: [] };
}

// ---------- celá časová osa ----------

/** Seřazené grafy na společné časové ose + stopy trysek + značky událostí; klik a tažení posouvá kurzor. */
export function Timeline() {
  const tr = useT();
  const loaded = useReplay((s) => s.loaded);
  const [overlayRef, overlay] = useElementSize<HTMLDivElement>();
  const cells = useRef(new Map<string, HTMLElement>());
  const drag = useRef<{ wasPlaying: boolean } | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);

  const register = useCallback((id: string, el: HTMLElement | null) => {
    if (el) cells.current.set(id, el);
    else cells.current.delete(id);
  }, []);

  const index = loaded?.index ?? null;
  const lineRows = useMemo(() => (index ? buildLineRows(index) : []), [index]);
  const lineData = useMemo(() => (index ? lineRows.map((r) => r.series.map((s) => seriesOf(index, s.key))) : []), [index, lineRows]);

  const durationMs = loaded?.durationMs ?? 0;
  const timeTicks = useMemo(() => niceTimeTicks(durationMs, overlay.w), [durationMs, overlay.w]);

  useEffect(() => () => setHover(null), []);

  if (!loaded || !index) return null;
  const { alarms } = loaded;
  const nLanes = index.profile.activeMotors.length + 1;
  const lanesRow = lineRows.length + 1;
  const eventsRow = lineRows.length + 2;
  const axisRow = lineRows.length + 3;

  const locate = (clientX: number) => {
    const r = overlayRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return null;
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return { t: f * durationMs, x: f * r.width, width: r.width };
  };
  const rowAt = (clientY: number): string | null => {
    for (const [id, el] of cells.current) {
      const r = el.getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom) return id;
    }
    return null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const at = locate(e.clientX);
    if (!at) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rp = useReplay.getState();
    drag.current = { wasPlaying: rp.playing };
    rp.setPlaying(false);
    rp.seek(at.t);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const at = locate(e.clientX);
    if (!at) return;
    if (drag.current) useReplay.getState().seek(at.t);
    setHover({ x: at.x, t: at.t, clientX: e.clientX, clientY: e.clientY, row: rowAt(e.clientY) });
  };
  const endDrag = (e: React.PointerEvent) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (drag.current?.wasPlaying) useReplay.getState().setPlaying(true);
    drag.current = null;
  };

  const tolMs = overlay.w > 0 ? (MARKER_HIT_PX / overlay.w) * durationMs : 0;
  const tip = hover && !drag.current ? tooltipFor(hover, tr, loaded, lineRows, lineData, tolMs) : null;

  return (
    <div className="tl">
      <div
        className="tl__grid"
        style={{
          gridTemplateRows: `repeat(${lineRows.length}, minmax(var(--chart-min), 1fr)) calc(var(--lane-h) * ${nLanes}) var(--ev-h) var(--axis-h)`,
        }}
      >
        {lineRows.map((row, i) => (
          <RowLabel key={`l-${row.id}`} row={row} line={i + 1} />
        ))}
        {lineRows.map((row, i) => (
          <div key={`p-${row.id}`} className="tl__cell" style={{ gridRow: i + 1, gridColumn: 2 }}>
            <Plot id={row.id} register={register}>
              {(w, h) => <LineChart row={row} data={lineData[i]} durationMs={durationMs} w={w} h={h} timeTicks={timeTicks} />}
            </Plot>
          </div>
        ))}

        <div className="tl__label tl__label--lanes" style={{ gridRow: lanesRow, gridColumn: 1 }}>
          {index.profile.activeMotors.map((m) => (
            <LaneLabel key={m} motor={m} />
          ))}
          <PumpLabel />
        </div>
        <div className="tl__cell" style={{ gridRow: lanesRow, gridColumn: 2 }}>
          <Plot id="lanes" register={register}>{(w, h) => <LaneChart index={index} durationMs={durationMs} w={w} h={h} timeTicks={timeTicks} />}</Plot>
        </div>

        <div className="tl__label" style={{ gridRow: eventsRow, gridColumn: 1 }}>
          <span className="tl__title">{tr('review.events')}</span>
        </div>
        <div className="tl__cell" style={{ gridRow: eventsRow, gridColumn: 2 }}>
          <Plot id="events" register={register}>
            {(w, h) => <EventsChart index={index} alarms={alarms} simEvts={loaded.sim?.evts ?? NO_SIM_EVTS} durationMs={durationMs} w={w} h={h} timeTicks={timeTicks} />}
          </Plot>
        </div>

        <div className="tl__cell" style={{ gridRow: axisRow, gridColumn: 2 }}>
          <Plot id="axis" register={register}>{(w, h) => <TimeAxis durationMs={durationMs} w={w} h={h} ticks={timeTicks} />}</Plot>
        </div>

        <div
          ref={overlayRef}
          className="tl__overlay"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onPointerLeave={() => {
            if (!drag.current) setHover(null);
          }}
        >
          {hover && <div className="tl__hoverline" style={{ left: hover.x }} />}
          <Playhead durationMs={durationMs} />
        </div>
      </div>
      {tip && hover && (
        <div className="tooltip tl__tip" style={{ left: Math.min(hover.clientX + 14, window.innerWidth - 270), top: hover.clientY - 12 }}>
          <div className="tooltip__title">{tip.title}</div>
          {tip.lines.map((l, i) => (
            <div key={i} className="tooltip__sub">
              {l}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Buňka grafu: změří se a vykreslí obsah v pixelech (ostrý text a čáry); zaregistruje se pro hledání řádku pod kurzorem. */
function Plot({ id, register, children }: { id: string; register(id: string, el: HTMLElement | null): void; children(w: number, h: number): ReactNode }) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  useEffect(() => {
    register(id, ref.current);
    return () => register(id, null);
  }, [id, register, ref]);
  return (
    <div ref={ref} className="tl__plot" data-row={id}>
      {size.w > 0 && size.h > 0 && children(size.w, size.h)}
    </div>
  );
}
