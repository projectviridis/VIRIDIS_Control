/**
 * Záznam mise: typy souborů `mission.json` a `events.ndjson`, validace id, čtečka NDJSON,
 * souhrn a export do CSV. Čistá logika bez závislosti na Electronu (sdílí ji main i renderer, jde testovat).
 * Specifikace: DOCS/07-zaznam-a-rozbor-mise.md
 */
import { attitudeFromAccel, type InboundFrame, type MotorId, type SubmarineKind } from './protocol';
import type { RunPhase, RunState, SimEvent } from './sim/types';

// ---------- id mise a názvy souborů ----------

/** `YYYYMMDD-HHMMSS` a volitelně `-<slug>` (ascii, malá písmena, číslice a pomlčky). */
export const MISSION_ID_RE = /^[0-9]{8}-[0-9]{6}(-[a-z0-9-]{1,40})?$/;
export const VIDEO_FILE_RE = /^video-\d+\.webm$/;
export const MISSION_FILE = 'mission.json';
export const EVENTS_FILE = 'events.ndjson';

export const isMissionId = (v: unknown): v is string => typeof v === 'string' && v.length <= 60 && MISSION_ID_RE.test(v);
export const isVideoFile = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && VIDEO_FILE_RE.test(v);

/** Název mise → ascii slug (max 40 znaků, prázdný název → `mise`). */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  return slug || 'mise';
}

const p2 = (n: number) => String(n).padStart(2, '0');

/** `20261201-101530-prehrada-03` z místního času a názvu. `suffix` řeší kolizi dvou misí v jedné vteřině. */
export function makeMissionId(date: Date, name: string, suffix = 0): string {
  const stamp = `${date.getFullYear()}${p2(date.getMonth() + 1)}${p2(date.getDate())}-${p2(date.getHours())}${p2(date.getMinutes())}${p2(date.getSeconds())}`;
  const slug = slugify(name);
  if (suffix <= 0) return `${stamp}-${slug}`;
  const tail = `-${suffix + 1}`;
  return `${stamp}-${slug.slice(0, 40 - tail.length).replace(/-+$/, '')}${tail}`;
}

// ---------- mission.json ----------

export interface MissionVideoSegment {
  file: string;
  /** Začátek segmentu v ms od začátku mise. */
  startT: number;
  /** Konec segmentu; null = nedokončený (pád aplikace). */
  endT: number | null;
}

export interface MissionSettings {
  motorPwm: number[];
  pumpLimit: number;
  sendRateHz: number;
  /** Přiřazení motor → uzel 3D modelu v době ponoru (výchozí + přepsání uživatelem). */
  nodeMap: Partial<Record<MotorId, string>>;
}

export interface MissionSummary {
  durationMs: number;
  /** Jen V4 (externí hloubkoměr), jinak null. */
  maxDepthM: number | null;
  minTempC: number | null;
  maxTempC: number | null;
  tlmFrames: number;
  extFrames: number;
  crcErrors: number;
  linkDrops: number;
  cmdChanges: number;
}

export interface MissionMeta {
  version: 1;
  id: string;
  name: string;
  kind: SubmarineKind;
  simulated: boolean;
  port: string | null;
  baud: number | null;
  /** ISO čas začátku. */
  startedAt: string;
  /** ISO čas konce; null = mise neskončila řádně (pád). */
  endedAt: string | null;
  appVersion: string;
  settings: MissionSettings;
  video: MissionVideoSegment[];
  summary: MissionSummary | null;
  /** Jen simulovaná mise s bazénem: trať a poslední dokončená hodnocená jízda. */
  sim?: MissionSimInfo;
}

export interface MissionSimInfo {
  courseId: string;
  /** Seed posunu překážek při záznamu (null = přesně podle výkresu). */
  jitterSeed: number | null;
  /** Poslední dokončená hodnocená jízda v misi (null = žádná). */
  result: RunState | null;
}

// ---------- events.ndjson ----------

type Num3 = [number, number, number];

export interface TlmEvent {
  t: number;
  k: 'tlm';
  headingDeg: number;
  temperatureC: number;
  hullPressurePa: number;
  voltageV: number;
  currentMa: number;
  ballastWaterMl: number;
  status: number;
  motorsActive: boolean;
  calibFlags: number;
  bmiCalibrated: boolean;
  gyroDps: Num3;
  accelMps2: Num3;
  compassRaw: Num3;
}

export interface ExtEvent {
  t: number;
  k: 'ext';
  sensorVoltageMv: number;
  gaugePressurePa: number;
  depthM: number;
  sensorOk: boolean;
  tared: boolean;
}

export interface PidEvent {
  t: number;
  k: 'pid';
  enabled: boolean;
  kp: number;
  ki: number;
  kd: number;
}

/** Efektivně odeslaný řídicí příkaz (po zohlednění fokusu a heartbeatu). */
export interface CmdEvent {
  t: number;
  k: 'cmd';
  flags: number;
  /** PWM motorů 1..6 přesně tak, jak šlo do rámce. */
  pwm: number[];
  pump: number;
  /** Hlavní proces stisknuté klávesy ignoroval (okno bez fokusu / ticho z rendereru). */
  gated: boolean;
}

export interface LinkEvent {
  t: number;
  k: 'link';
  open: boolean;
  linkError: string | null;
  controlGated: boolean;
  rx: number;
  crc: number;
  dropped: number;
  txHz: number;
}

export type EvtName =
  | 'connect'
  | 'disconnect'
  | 'calibrateBmi'
  | 'tareDepth'
  | 'setPid'
  | 'readPid'
  | 'setPumpMin'
  | 'setSendRate'
  | 'focusLost'
  | 'focusRegained'
  | 'videoStart'
  | 'videoStop';

export interface EvtEvent {
  t: number;
  k: 'evt';
  name: EvtName;
  ok?: boolean;
  detail?: string;
}

/** Simulátor: skutečná poloha ponorky v bazénu (~10 Hz) a stav hodnocené jízdy. */
export interface SimPoseEvent {
  t: number;
  k: 'sim';
  /** Svět simulátoru [m] (viz src/shared/sim/course.ts). */
  pos: Num3;
  /** Kvaternion [x, y, z, w]. */
  quat: [number, number, number, number];
  ballastMl: number;
  phase: RunPhase;
  elapsedS: number;
  score: number;
  contacts: number;
  courseSeed: number | null;
}

/** Simulátor: událost trati (dotyk, splněný úkol, začátek/konec jízdy). */
export interface SimEvtEvent {
  t: number;
  k: 'simEvt';
  ev: SimEvent;
}

export type MissionEvent = TlmEvent | ExtEvent | PidEvent | CmdEvent | LinkEvent | EvtEvent | SimPoseEvent | SimEvtEvent;

const copy3 = (a: readonly number[]): Num3 => [a[0], a[1], a[2]];

/** Dekódovaný rámec z ponorky → záznam (bez surových bajtů). */
export function frameToEvent(t: number, f: InboundFrame): MissionEvent {
  switch (f.type) {
    case 'telemetry':
      return {
        t,
        k: 'tlm',
        headingDeg: f.headingDeg,
        temperatureC: f.temperatureC,
        hullPressurePa: f.hullPressurePa,
        voltageV: f.voltageV,
        currentMa: f.currentMa,
        ballastWaterMl: f.ballastWaterMl,
        status: f.status,
        motorsActive: f.motorsActive,
        calibFlags: f.calibFlags,
        bmiCalibrated: f.bmiCalibrated,
        gyroDps: copy3(f.gyroDps),
        accelMps2: copy3(f.accelMps2),
        compassRaw: copy3(f.compassRaw),
      };
    case 'extPressure':
      return {
        t,
        k: 'ext',
        sensorVoltageMv: f.sensorVoltageMv,
        gaugePressurePa: f.gaugePressurePa,
        depthM: f.depthM,
        sensorOk: f.sensorOk,
        tared: f.tared,
      };
    case 'pid':
      return { t, k: 'pid', enabled: f.enabled, kp: f.kp, ki: f.ki, kd: f.kd };
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isNumArray = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every(isNum);

/** Ověří tvar záznamu (poškozený, ale parsovatelný řádek se zahodí, ať nerozbije přehrávání). */
export function isMissionEvent(o: unknown): o is MissionEvent {
  if (typeof o !== 'object' || o === null) return false;
  const e = o as Record<string, unknown>;
  if (!isNum(e.t) || e.t < 0) return false;
  switch (e.k) {
    case 'tlm':
      return (
        isNum(e.headingDeg) &&
        isNum(e.temperatureC) &&
        isNum(e.hullPressurePa) &&
        isNum(e.ballastWaterMl) &&
        isBool(e.bmiCalibrated) &&
        isNumArray(e.accelMps2, 3) &&
        isNumArray(e.gyroDps, 3)
      );
    case 'ext':
      return isNum(e.depthM) && isBool(e.sensorOk) && isBool(e.tared);
    case 'pid':
      return isBool(e.enabled) && isNum(e.kp) && isNum(e.ki) && isNum(e.kd);
    case 'cmd':
      return isNum(e.flags) && isNumArray(e.pwm, 6) && isNum(e.pump) && isBool(e.gated);
    case 'link':
      return isBool(e.open) && isBool(e.controlGated) && (e.linkError === null || typeof e.linkError === 'string');
    case 'evt':
      return typeof e.name === 'string';
    case 'sim':
      return isNumArray(e.pos, 3) && isNumArray(e.quat, 4) && isNum(e.ballastMl) && typeof e.phase === 'string' && isNum(e.elapsedS) && isNum(e.score) && isNum(e.contacts);
    case 'simEvt':
      return typeof e.ev === 'object' && e.ev !== null && typeof (e.ev as Record<string, unknown>).type === 'string';
    default:
      return false;
  }
}

/**
 * Přečte NDJSON. Neplatný nebo useknutý řádek (typicky poslední po pádu) se zahodí;
 * `dropped` je počet zahozených řádků.
 */
export function parseEventsNdjson(text: string): { events: MissionEvent[]; dropped: number } {
  const events: MissionEvent[] = [];
  let dropped = 0;
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try {
      const o: unknown = JSON.parse(s);
      if (isMissionEvent(o)) events.push(o);
      else dropped++;
    } catch {
      dropped++;
    }
  }
  return { events, dropped };
}

// ---------- souhrn ----------

/** Průběžný souhrn: rekordér ho plní za běhu, čtečka ho dopočítá z událostí (mise po pádu). */
export class SummaryAccumulator {
  private maxDepthM: number | null = null;
  private minTempC: number | null = null;
  private maxTempC: number | null = null;
  private tlmFrames = 0;
  private extFrames = 0;
  private crcErrors = 0;
  private linkDrops = 0;
  private cmdChanges = 0;
  private lastOpen: boolean | null = null;

  constructor(private readonly kind: SubmarineKind) {}

  add(e: MissionEvent): void {
    switch (e.k) {
      case 'tlm':
        this.tlmFrames++;
        this.minTempC = this.minTempC === null ? e.temperatureC : Math.min(this.minTempC, e.temperatureC);
        this.maxTempC = this.maxTempC === null ? e.temperatureC : Math.max(this.maxTempC, e.temperatureC);
        break;
      case 'ext':
        this.extFrames++;
        if (this.kind === 'V4') this.maxDepthM = this.maxDepthM === null ? e.depthM : Math.max(this.maxDepthM, e.depthM);
        break;
      case 'cmd':
        this.cmdChanges++;
        break;
      case 'link':
        this.crcErrors = Math.max(this.crcErrors, e.crc);
        if (this.lastOpen === true && !e.open) this.linkDrops++;
        this.lastOpen = e.open;
        break;
      default:
        break;
    }
  }

  result(durationMs: number): MissionSummary {
    return {
      durationMs: Math.max(0, Math.round(durationMs)),
      maxDepthM: this.maxDepthM,
      minTempC: this.minTempC,
      maxTempC: this.maxTempC,
      tlmFrames: this.tlmFrames,
      extFrames: this.extFrames,
      crcErrors: this.crcErrors,
      linkDrops: this.linkDrops,
      cmdChanges: this.cmdChanges,
    };
  }
}

export function summarize(kind: SubmarineKind, events: readonly MissionEvent[], durationMs: number): MissionSummary {
  const acc = new SummaryAccumulator(kind);
  for (const e of events) acc.add(e);
  return acc.result(durationMs);
}

// ---------- rozhraní main ↔ renderer ----------

export interface MissionListItem {
  id: string;
  /** null = poškozený / nečitelný `mission.json`. */
  meta: MissionMeta | null;
  sizeBytes: number;
  hasVideo: boolean;
  /** Délka mise; u mise po pádu odhad z posledního záznamu. */
  durationMs: number | null;
  maxDepthM: number | null;
}

export interface MissionData {
  meta: MissionMeta;
  events: MissionEvent[];
  /** Kolik řádků v `events.ndjson` bylo poškozených a zahozených. */
  droppedLines: number;
}

// ---------- export CSV ----------

export const CSV_COLUMNS = [
  't_ms',
  'source',
  'heading_deg',
  'temp_c',
  'hull_pressure_pa',
  'ballast_ml',
  'motors_active',
  'bmi_calibrated',
  'pitch_deg',
  'roll_deg',
  'accel_x',
  'accel_y',
  'accel_z',
  'gyro_x',
  'gyro_y',
  'gyro_z',
  'depth_m',
  'gauge_pressure_pa',
  'sensor_ok',
  'tared',
] as const;

const r2 = (n: number) => String(Math.round(n * 100) / 100);
const b01 = (b: boolean) => (b ? '1' : '0');

/**
 * Telemetrie a externí tlakoměr sloučené v čase: jeden řádek na každý rámec `tlm` nebo `ext`
 * (sloupec `source`), hodnoty z druhého proudu se drží z posledního rámce (před prvním jsou prázdné).
 * Desetinná tečka, oddělovač čárka.
 */
export function buildCsv(events: readonly MissionEvent[]): string {
  const rows: string[] = [CSV_COLUMNS.join(',')];
  let tlm: TlmEvent | null = null;
  let ext: ExtEvent | null = null;
  for (const e of events) {
    if (e.k === 'tlm') tlm = e;
    else if (e.k === 'ext') ext = e;
    else continue;
    const att = tlm ? attitudeFromAccel(tlm.accelMps2) : null;
    const cells: string[] = [
      String(Math.round(e.t)),
      e.k,
      tlm ? r2(tlm.headingDeg) : '',
      tlm ? r2(tlm.temperatureC) : '',
      tlm ? String(Math.round(tlm.hullPressurePa)) : '',
      tlm ? String(Math.round(tlm.ballastWaterMl)) : '',
      tlm ? b01(tlm.motorsActive) : '',
      tlm ? b01(tlm.bmiCalibrated) : '',
      att ? r2(att.pitchDeg) : '',
      att ? r2(att.rollDeg) : '',
      tlm ? r2(tlm.accelMps2[0]) : '',
      tlm ? r2(tlm.accelMps2[1]) : '',
      tlm ? r2(tlm.accelMps2[2]) : '',
      tlm ? r2(tlm.gyroDps[0]) : '',
      tlm ? r2(tlm.gyroDps[1]) : '',
      tlm ? r2(tlm.gyroDps[2]) : '',
      ext ? r2(ext.depthM) : '',
      ext ? String(Math.round(ext.gaugePressurePa)) : '',
      ext ? b01(ext.sensorOk) : '',
      ext ? b01(ext.tared) : '',
    ];
    rows.push(cells.join(','));
  }
  return rows.join('\n') + '\n';
}
