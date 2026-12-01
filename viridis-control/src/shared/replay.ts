/**
 * Rekonstrukce stavu mise ze záznamu (čistá logika, bez Reactu): index událostí podle typu,
 * `stateAt` (půlení intervalu), alarmy stejnou funkcí jako živý HUD, stopy trysek a série pro grafy.
 * Specifikace: DOCS/07-zaznam-a-rozbor-mise.md
 */
import { BLUR_ALARM_MS, computeAlarms, CRC_WINDOW_MS, crcWindowRate, type Alarm, type AlarmLevel, type CrcSample } from './alarms';
import type { MsgKey } from './i18n';
import type {
  CmdEvent,
  EvtEvent,
  ExtEvent,
  LinkEvent,
  MissionEvent,
  MissionVideoSegment,
  PidEvent,
  SimEvtEvent,
  SimPoseEvent,
  TlmEvent,
} from './missions';
import {
  ALL_ACTIONS,
  attitudeFromAccel,
  FLAG_BITS,
  mixMotors,
  PROFILES,
  type ControlAction,
  type MotorId,
  type PumpDirection,
  type SubmarineKind,
  type SubmarineProfile,
} from './protocol';

/** Plné PWM (stejné jako v živém dvojčeti, `renderer/lib/drive.ts`). */
const PWM_MAX = 254;

export interface CmdSample extends CmdEvent {
  /** Od kdy nepřetržitě běží ruční čerpadlo (i / k); null = neběží. */
  pumpSince: number | null;
}

export interface ReplayIndex {
  kind: SubmarineKind;
  profile: SubmarineProfile;
  durationMs: number;
  tlm: TlmEvent[];
  ext: ExtEvent[];
  pid: PidEvent[];
  cmd: CmdSample[];
  link: LinkEvent[];
  evt: EvtEvent[];
  /** Časy ztráty fokusu okna při stisknutých klávesách (z nich se skládá alarm „blur“). */
  blurs: number[];
}

// ---------- hledání v seřazených polích ----------

/** Index posledního prvku s `t <= time`, nebo -1. */
export function lastIndexAtOrBefore(arr: readonly { t: number }[], time: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].t <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Index prvního prvku s `t >= time` (arr.length, když žádný). */
export function firstIndexAtOrAfter(arr: readonly { t: number }[], time: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].t < time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function lastAtOrBefore<T extends { t: number }>(arr: readonly T[], time: number): T | null {
  const i = lastIndexAtOrBefore(arr, time);
  return i >= 0 ? arr[i] : null;
}

const byTime = (a: { t: number }, b: { t: number }) => a.t - b.t;

function sortedByTime<T extends { t: number }>(arr: T[]): T[] {
  for (let i = 1; i < arr.length; i++) {
    if (arr[i].t < arr[i - 1].t) return arr.sort(byTime);
  }
  return arr;
}

// ---------- příkazy → motory ----------

const flagActions = (flags: number): Set<ControlAction> => new Set(ALL_ACTIONS.filter((a) => (flags & FLAG_BITS[a]) !== 0));

/**
 * Intenzity motorů 0..1 (index 0 = motor 1) a směr čerpadla z odeslaného příkazu: stejné míchání jako živé
 * dvojče (`mixMotors` = kopie firmwaru), výkon podle PWM, které skutečně šlo do rámce.
 */
export function cmdDrive(
  profile: SubmarineProfile,
  cmd: { flags: number; pwm: readonly number[] } | null,
): { intensity: number[]; pump: PumpDirection } {
  if (!cmd) return { intensity: [0, 0, 0, 0, 0, 0], pump: 'off' };
  const mix = mixMotors(profile, flagActions(cmd.flags));
  const intensity = mix.on.map((on, i) => (on ? Math.min(1, Math.max(0, (cmd.pwm[i] ?? 0) / PWM_MAX)) : 0));
  return { intensity, pump: mix.pump };
}

const pumpActive = (flags: number): boolean => ((flags & FLAG_BITS.i) !== 0) !== ((flags & FLAG_BITS.k) !== 0);

// ---------- index ----------

export function buildIndex(kind: SubmarineKind, events: readonly MissionEvent[], durationMs?: number): ReplayIndex {
  const tlm: TlmEvent[] = [];
  const ext: ExtEvent[] = [];
  const pid: PidEvent[] = [];
  const cmdRaw: CmdEvent[] = [];
  const link: LinkEvent[] = [];
  const evt: EvtEvent[] = [];
  let last = 0;
  for (const e of events) {
    last = Math.max(last, e.t);
    switch (e.k) {
      case 'tlm':
        tlm.push(e);
        break;
      case 'ext':
        ext.push(e);
        break;
      case 'pid':
        pid.push(e);
        break;
      case 'cmd':
        cmdRaw.push(e);
        break;
      case 'link':
        link.push(e);
        break;
      case 'evt':
        evt.push(e);
        break;
    }
  }
  sortedByTime(cmdRaw);
  let pumpSince: number | null = null;
  const cmd: CmdSample[] = cmdRaw.map((c) => {
    const on = !c.gated && pumpActive(c.flags);
    pumpSince = on ? (pumpSince ?? c.t) : null;
    return { ...c, pumpSince };
  });

  sortedByTime(evt);
  const blurs: number[] = [];
  for (const e of evt) {
    if (e.name !== 'focusLost') continue;
    const c = lastAtOrBefore(cmd, e.t);
    if (c && !c.gated && c.flags !== 0) blurs.push(e.t);
  }

  return {
    kind,
    profile: PROFILES[kind],
    durationMs: Math.max(durationMs ?? 0, last),
    tlm: sortedByTime(tlm),
    ext: sortedByTime(ext),
    pid: sortedByTime(pid),
    cmd,
    link: sortedByTime(link),
    evt,
    blurs,
  };
}

// ---------- stav v čase ----------

export interface ReplayState {
  t: number;
  tlm: TlmEvent | null;
  ext: ExtEvent | null;
  pid: PidEvent | null;
  cmd: CmdSample | null;
  link: LinkEvent | null;
  /** Stáří poslední telemetrie; před první telemetrií se počítá od začátku mise (jako živý HUD). */
  telemetryAgeMs: number;
  attitude: { pitchDeg: number; rollDeg: number } | null;
  /** Intenzity motorů 1..6 (index 0 = motor 1). */
  intensity: number[];
  pump: PumpDirection;
  /** PWM čerpadla z posledního příkazu (0–254). */
  pumpPwm: number;
}

export function stateAt(idx: ReplayIndex, t: number): ReplayState {
  const tlm = lastAtOrBefore(idx.tlm, t);
  const cmd = lastAtOrBefore(idx.cmd, t);
  const drive = cmdDrive(idx.profile, cmd);
  return {
    t,
    tlm,
    ext: lastAtOrBefore(idx.ext, t),
    pid: lastAtOrBefore(idx.pid, t),
    cmd,
    link: lastAtOrBefore(idx.link, t),
    telemetryAgeMs: Math.max(0, t - (tlm?.t ?? 0)),
    attitude: tlm ? attitudeFromAccel(tlm.accelMps2) : null,
    intensity: drive.intensity,
    pump: drive.pump,
    pumpPwm: cmd ? cmd.pump : 0,
  };
}

// ---------- alarmy ----------

/** Alarmy v čase `t`: tatáž funkce `computeAlarms` jako živý HUD, vstup poskládaný ze záznamu. */
export function alarmsAt(idx: ReplayIndex, t: number): Alarm[] {
  const tlm = lastAtOrBefore(idx.tlm, t);
  const ext = lastAtOrBefore(idx.ext, t);
  const link = lastAtOrBefore(idx.link, t);
  const cmd = lastAtOrBefore(idx.cmd, t);

  // vzorky čítačů v okně pro podíl CRC (záznam `link` je řidší než živé stavy, ale stačí na ≥ 2 vzorky)
  const from = firstIndexAtOrAfter(idx.link, t - CRC_WINDOW_MS);
  const to = lastIndexAtOrBefore(idx.link, t);
  const samples: CrcSample[] = [];
  for (let i = from; i <= to; i++) samples.push({ t: idx.link[i].t, frames: idx.link[i].rx, errors: idx.link[i].crc });
  const crc = crcWindowRate(samples, t);

  let blurT = -1;
  for (let lo = 0, hi = idx.blurs.length; lo < hi; ) {
    const mid = (lo + hi) >>> 1;
    if (idx.blurs[mid] <= t) {
      blurT = idx.blurs[mid];
      lo = mid + 1;
    } else hi = mid;
  }
  return computeAlarms({
    profile: idx.profile,
    linkOpen: link?.open ?? true,
    linkError: link?.linkError ?? null,
    telemetryAgeMs: Math.max(0, t - (tlm?.t ?? 0)),
    crcErrorRate: crc.rate,
    crcSamples: crc.total,
    pumpRunMs: cmd?.pumpSince != null ? t - cmd.pumpSince : 0,
    ext: ext ? { sensorOk: ext.sensorOk, tared: ext.tared } : null,
    telemetry: tlm ? { bmiCalibrated: tlm.bmiCalibrated } : null,
    blurWithKeys: blurT >= 0 && t - blurT < BLUR_ALARM_MS,
    recordingError: null,
  });
}

export interface AlarmInterval {
  id: string;
  level: AlarmLevel;
  title: MsgKey;
  startT: number;
  endT: number;
}

/** Intervaly alarmů v celé misi: stav se vzorkuje po `stepMs` a souvislé úseky se slučují. */
export function alarmTimeline(idx: ReplayIndex, stepMs = 250): AlarmInterval[] {
  const out: AlarmInterval[] = [];
  const open = new Map<string, AlarmInterval>();
  const end = idx.durationMs;
  const step = Math.max(1, stepMs);
  const sample = (t: number) => {
    const seen = new Set<string>();
    for (const a of alarmsAt(idx, t)) {
      seen.add(a.id);
      const cur = open.get(a.id);
      if (cur && cur.level === a.level) {
        cur.endT = t;
        continue;
      }
      if (cur) cur.endT = t;
      const next: AlarmInterval = { id: a.id, level: a.level, title: a.title, startT: t, endT: t };
      open.set(a.id, next);
      out.push(next);
    }
    for (const id of [...open.keys()]) {
      if (!seen.has(id)) open.delete(id);
    }
  };
  for (let t = 0; t < end; t += step) sample(t);
  sample(end);
  return out;
}

// ---------- série pro grafy ----------

export interface Series {
  t: number[];
  v: number[];
}

export type SeriesKey = 'depth' | 'hullKpa' | 'heading' | 'pitch' | 'roll' | 'temp' | 'ballast';

const seriesCache = new WeakMap<ReplayIndex, Map<SeriesKey, Series>>();

/** Celá časová řada jedné veličiny (kešuje se na index). */
export function seriesOf(idx: ReplayIndex, key: SeriesKey): Series {
  let perIdx = seriesCache.get(idx);
  if (!perIdx) seriesCache.set(idx, (perIdx = new Map()));
  const hit = perIdx.get(key);
  if (hit) return hit;
  const s: Series = { t: [], v: [] };
  if (key === 'depth') {
    for (const e of idx.ext) {
      s.t.push(e.t);
      s.v.push(e.depthM);
    }
  } else {
    for (const e of idx.tlm) {
      s.t.push(e.t);
      switch (key) {
        case 'hullKpa':
          s.v.push(e.hullPressurePa / 1000);
          break;
        case 'heading':
          s.v.push(e.headingDeg);
          break;
        case 'pitch':
          s.v.push(attitudeFromAccel(e.accelMps2).pitchDeg);
          break;
        case 'roll':
          s.v.push(attitudeFromAccel(e.accelMps2).rollDeg);
          break;
        case 'temp':
          s.v.push(e.temperatureC);
          break;
        case 'ballast':
          s.v.push(e.ballastWaterMl);
          break;
      }
    }
  }
  perIdx.set(key, s);
  return s;
}

/** Poslední hodnota řady v čase `t` (null před první hodnotou). */
export function valueAt(s: Series, t: number): number | null {
  let lo = 0;
  let hi = s.t.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (s.t[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 ? s.v[lo - 1] : null;
}

/**
 * Zhušťování pro vykreslení: řada se rozdělí na `buckets` stejně širokých úseků času (typicky 1 px)
 * a z každého zůstane první, minimum, maximum a poslední bod v časovém pořadí. Hodina záznamu se tak
 * kreslí stejně rychle jako minuta a špičky se neztratí. Řady, které se vejdou, se vrací beze změny.
 */
export function downsampleMinMax(s: Series, t0: number, t1: number, buckets: number): Series {
  const n = s.t.length;
  if (buckets < 1 || n <= buckets * 2) return s;
  const span = Math.max(1e-9, t1 - t0);
  const bucketOf = (t: number) => Math.min(buckets - 1, Math.max(0, Math.floor(((t - t0) / span) * buckets)));
  const out: Series = { t: [], v: [] };
  let i = 0;
  while (i < n) {
    const b = bucketOf(s.t[i]);
    let minI = i;
    let maxI = i;
    let j = i + 1;
    while (j < n && bucketOf(s.t[j]) === b) {
      if (s.v[j] < s.v[minI]) minI = j;
      if (s.v[j] > s.v[maxI]) maxI = j;
      j++;
    }
    const keep = [...new Set([i, minI, maxI, j - 1])].sort((a, c) => a - c);
    for (const k of keep) {
      out.t.push(s.t[k]);
      out.v.push(s.v[k]);
    }
    i = j;
  }
  return out;
}

// ---------- stopy trysek ----------

export interface LaneSegment {
  t0: number;
  t1: number;
  /** 0..1 podle PWM. */
  level: number;
}

export interface PumpSegment extends LaneSegment {
  dir: 'out' | 'in';
}

export interface Lanes {
  motors: { motor: MotorId; segments: LaneSegment[] }[];
  pump: PumpSegment[];
}

const lanesCache = new WeakMap<ReplayIndex, Lanes>();

/** Kdy která tryska běžela (jen motory, které profil má) a kdy běželo ruční čerpadlo. */
export function laneSegments(idx: ReplayIndex): Lanes {
  const hit = lanesCache.get(idx);
  if (hit) return hit;
  const motors = idx.profile.activeMotors.map((motor) => ({ motor, segments: [] as LaneSegment[] }));
  const pump: PumpSegment[] = [];
  const round = (x: number) => Math.round(x * 1000) / 1000;
  for (let i = 0; i < idx.cmd.length; i++) {
    const c = idx.cmd[i];
    const t0 = c.t;
    const t1 = i + 1 < idx.cmd.length ? idx.cmd[i + 1].t : idx.durationMs;
    if (t1 <= t0) continue;
    const drive = cmdDrive(idx.profile, c);
    for (const lane of motors) {
      const level = round(drive.intensity[lane.motor - 1] ?? 0);
      if (level <= 0) continue;
      const prev = lane.segments[lane.segments.length - 1];
      if (prev && prev.t1 === t0 && prev.level === level) prev.t1 = t1;
      else lane.segments.push({ t0, t1, level });
    }
    if (drive.pump !== 'off') {
      const dir = drive.pump;
      const level = round(Math.min(1, c.pump / PWM_MAX));
      const prev = pump[pump.length - 1];
      if (prev && prev.t1 === t0 && prev.dir === dir && prev.level === level) prev.t1 = t1;
      else pump.push({ t0, t1, level, dir });
    }
  }
  const lanes = { motors, pump };
  lanesCache.set(idx, lanes);
  return lanes;
}

// ---------- video ----------

/** Segment videa, který pokrývá čas `t` (nedokončený segment se tahá do konce mise). */
export function videoSegmentAt(
  segments: readonly MissionVideoSegment[],
  t: number,
  durationMs: number,
): MissionVideoSegment | null {
  for (const s of segments) {
    if (t >= s.startT && t < (s.endT ?? durationMs)) return s;
  }
  return null;
}

// ---------- simulátor (bazén) ----------

/** Bod stopy ponorky v bazénu: svět simulátoru [m] a kvaternion [x, y, z, w]. */
export interface SimTrackPoint {
  t: number;
  pos: SimPoseEvent['pos'];
  quat: SimPoseEvent['quat'];
}

/** Stopa ponorky v bazénu ze záznamů `sim`, seřazená podle času mise (pro rozbor jízdy). */
export function simTrack(events: readonly MissionEvent[]): SimTrackPoint[] {
  const out: SimTrackPoint[] = [];
  for (const e of events) {
    if (e.k === 'sim') out.push({ t: e.t, pos: e.pos, quat: e.quat });
  }
  return sortedByTime(out);
}

/** Události trati (dotyky, splněné úkoly, začátek a konec jízdy) seřazené podle času mise; `ev.t` je čas simulace [s]. */
export function simEvents(events: readonly MissionEvent[]): SimEvtEvent[] {
  const out: SimEvtEvent[] = [];
  for (const e of events) {
    if (e.k === 'simEvt') out.push(e);
  }
  return sortedByTime(out);
}
