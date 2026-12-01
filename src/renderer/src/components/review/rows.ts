/** Definice řádků časové osy v rozboru: které veličiny se kreslí, v jakém rozsahu a jak se pojmenují. */
import type { MsgKey } from '@shared/i18n';
import { seriesOf, type AlarmInterval, type ReplayIndex, type SeriesKey } from '@shared/replay';

export type LineColor = 'signal' | 'sky' | 'ink';

export interface LineSeriesDef {
  key: SeriesKey;
  color: LineColor;
  /** Zkratka veličiny v tooltipu (u řádku s víc řadami). */
  label?: MsgKey;
}

export interface LineRowDef {
  id: 'depth' | 'hull' | 'heading' | 'attitude' | 'temp' | 'ballast';
  title: MsgKey;
  unit: string;
  digits: number;
  series: LineSeriesDef[];
  domain: [number, number];
  /** Hodnoty vodorovných vodítek (první a poslední se popisují). */
  ticks: number[];
  /** Hloubka roste směrem dolů. */
  invert?: boolean;
  /** Plocha pod čarou. */
  fill?: boolean;
  /** Kurz: čára se na přechodu 359° → 0° přeruší. */
  wrap?: boolean;
}

/** Nejbližší „hezké“ číslo (1, 2, 5 × 10^n) shora. */
export function niceCeil(x: number): number {
  if (x <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  const n = x / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

function extent(index: ReplayIndex, keys: SeriesKey[]): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const k of keys) {
    for (const v of seriesOf(index, k).v) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** Rozsah osy s rezervou; `minSpan` drží osu čitelnou i u skoro konstantní veličiny. */
function paddedDomain(ext: [number, number] | null, minSpan: number): [number, number] {
  if (!ext) return [0, minSpan];
  const [lo, hi] = ext;
  const span = Math.max(minSpan, hi - lo);
  const mid = (hi + lo) / 2;
  return [mid - span * 0.6, mid + span * 0.6];
}

/** Čárové řádky podle verze ponorky: hloubka (V4) nebo tlak v trupu (V6), kurz, náklon, teplota, balast. */
export function buildLineRows(index: ReplayIndex): LineRowDef[] {
  const rows: LineRowDef[] = [];

  if (index.profile.supportsExternalPressure) {
    const maxDepth = extent(index, ['depth'])?.[1] ?? 0;
    const hi = niceCeil(Math.max(0.5, maxDepth * 1.1));
    rows.push({
      id: 'depth',
      title: 'review.depth',
      unit: 'm',
      digits: 2,
      series: [{ key: 'depth', color: 'signal' }],
      domain: [0, hi],
      ticks: [0, hi / 2, hi],
      invert: true,
      fill: true,
    });
  } else {
    const dom = paddedDomain(extent(index, ['hullKpa']), 0.4);
    rows.push({
      id: 'hull',
      title: 'review.hullPressure',
      unit: 'kPa',
      digits: 1,
      series: [{ key: 'hullKpa', color: 'signal' }],
      domain: dom,
      ticks: [dom[0], dom[1]],
    });
  }

  rows.push({
    id: 'heading',
    title: 'review.heading',
    unit: '°',
    digits: 0,
    series: [{ key: 'heading', color: 'signal' }],
    domain: [0, 360],
    ticks: [0, 90, 180, 270, 360],
    wrap: true,
  });

  const att = extent(index, ['pitch', 'roll']);
  const m = Math.max(5, Math.ceil(Math.max(Math.abs(att?.[0] ?? 0), Math.abs(att?.[1] ?? 0)) / 5) * 5);
  rows.push({
    id: 'attitude',
    title: 'review.attitude',
    unit: '°',
    digits: 0,
    series: [
      { key: 'pitch', color: 'signal', label: 'review.pitch' },
      { key: 'roll', color: 'sky', label: 'review.roll' },
    ],
    domain: [-m, m],
    ticks: [-m, 0, m],
  });

  const temp = paddedDomain(extent(index, ['temp']), 1);
  rows.push({
    id: 'temp',
    title: 'review.temp',
    unit: '°C',
    digits: 1,
    series: [{ key: 'temp', color: 'signal' }],
    domain: temp,
    ticks: [temp[0], temp[1]],
  });

  const maxBallast = extent(index, ['ballast'])?.[1] ?? 0;
  const hi = Math.max(140, Math.ceil(maxBallast / 20) * 20);
  rows.push({
    id: 'ballast',
    title: 'review.ballast',
    unit: 'ml',
    digits: 0,
    series: [{ key: 'ballast', color: 'signal' }],
    domain: [0, hi],
    ticks: [0, hi / 2, hi],
    fill: true,
  });

  return rows;
}

const TIME_STEPS_S = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200];

/** Časové značky osy [ms]: krok se volí tak, aby popisky nebyly hustší než `minPx`. */
export function niceTimeTicks(durationMs: number, widthPx: number, minPx = 72): number[] {
  if (durationMs <= 0 || widthPx <= 0) return [0];
  const stepS = TIME_STEPS_S.find((s) => ((s * 1000) / durationMs) * widthPx >= minPx) ?? TIME_STEPS_S[TIME_STEPS_S.length - 1];
  const out: number[] = [];
  for (let t = 0; t <= durationMs; t += stepS * 1000) out.push(t);
  return out;
}

/** Rozdělí intervaly alarmů do vrstev (podřádků) tak, aby se nepřekrývaly; max `maxLanes` vrstev. */
export function packAlarms(alarms: readonly AlarmInterval[], maxLanes = 3): { alarm: AlarmInterval; lane: number }[] {
  const ends: number[] = [];
  const sorted = [...alarms].sort((a, b) => a.startT - b.startT);
  return sorted.map((alarm) => {
    let lane = ends.findIndex((e) => e < alarm.startT);
    if (lane < 0) lane = ends.length < maxLanes ? ends.length : maxLanes - 1;
    ends[lane] = Math.max(ends[lane] ?? 0, alarm.endT);
    return { alarm, lane };
  });
}
