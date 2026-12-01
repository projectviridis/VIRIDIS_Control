/**
 * Pravidla alarmů podle DOCS/04, kap. 5. Čistá funkce – vstup je okamžitý stav, výstup seznam
 * aktivních problémů seřazený podle závažnosti. Prázdný seznam = „dark cockpit“, nic se nezobrazuje.
 */
import type { MsgKey, MsgParams } from './i18n';
import type { SubmarineProfile } from './protocol';

export type AlarmLevel = 'alarm' | 'warn';

/**
 * Text alarmu: buď klíč překladu s parametry (renderer ho přeloží), nebo hotový text,
 * který přišel zvenku (např. chyba portu z hlavního procesu). Čas v sekundách je v parametru
 * `seconds` jako číslo – formátuje ho až renderer (desetinná čárka / tečka).
 */
export type AlarmText = { key: MsgKey; params?: MsgParams } | { raw: string };

export interface Alarm {
  id: string;
  level: AlarmLevel;
  title: MsgKey;
  detail?: AlarmText;
}

export const TELEMETRY_WARN_MS = 1500;
export const TELEMETRY_ALARM_MS = 3000;
export const CRC_WINDOW_MS = 10_000;
export const CRC_RATE_LIMIT = 0.2;
/** Minimum rámců v okně, aby měl podíl chyb smysl (jinak by jedna chyba dala 100 %). */
export const CRC_MIN_SAMPLES = 5;
export const PUMP_WARN_MS = 4000;
/** Jak dlouho po ztrátě fokusu se stisknutými klávesami svítí alarm. */
export const BLUR_ALARM_MS = 5000;

/** Vzorek čítačů rámců z linky (čas v ms libovolného původu, důležité jsou jen rozdíly). */
export interface CrcSample {
  t: number;
  frames: number;
  errors: number;
}

/** Podíl chybných rámců v posledních 10 s z vzorků čítačů (čistá funkce, viz testy). */
export function crcWindowRate(samples: readonly CrcSample[], now: number): { rate: number; total: number } {
  const recent = samples.filter((s) => now - s.t <= CRC_WINDOW_MS);
  if (recent.length < 2) return { rate: 0, total: 0 };
  const first = recent[0];
  const last = recent[recent.length - 1];
  const frames = Math.max(0, last.frames - first.frames);
  const errors = Math.max(0, last.errors - first.errors);
  const total = frames + errors;
  return { rate: total > 0 ? errors / total : 0, total };
}

export interface AlarmInput {
  profile: SubmarineProfile;
  linkOpen: boolean;
  linkError: string | null;
  /** Stáří poslední platné telemetrie [ms]; před první telemetrií se počítá od začátku ponoru. */
  telemetryAgeMs: number;
  /** Podíl chybných rámců za posledních 10 s (0–1) a počet vzorků. */
  crcErrorRate: number;
  crcSamples: number;
  /** Jak dlouho už nepřetržitě běží ruční čerpadlo [ms]. */
  pumpRunMs: number;
  /** Poslední rámec externího tlakoměru (V4), null = ještě nepřišel. */
  ext: { sensorOk: boolean; tared: boolean } | null;
  /** Poslední telemetrie, null = ještě nepřišla. */
  telemetry: { bmiCalibrated: boolean } | null;
  /** Okno ztratilo fokus při stisknutých klávesách (drží se několik sekund). */
  blurWithKeys: boolean;
  /** Záznam mise se zastavil kvůli chybě zápisu (text chyby); null/undefined = záznam je v pořádku. */
  recordingError?: string | null;
}

export function computeAlarms(i: AlarmInput): Alarm[] {
  const out: Alarm[] = [];

  if (!i.linkOpen || i.linkError) {
    out.push({
      id: 'tx',
      level: 'alarm',
      title: 'alarm.tx.title',
      detail: i.linkError ? { raw: i.linkError } : { key: 'err.portClosed' },
    });
  }

  if (i.telemetryAgeMs > TELEMETRY_ALARM_MS) {
    out.push({
      id: 'telemetry',
      level: 'alarm',
      title: 'alarm.telemetryLost.title',
      detail: { key: 'alarm.telemetryLost.detail', params: { seconds: i.telemetryAgeMs / 1000 } },
    });
  } else if (i.telemetryAgeMs > TELEMETRY_WARN_MS) {
    out.push({
      id: 'telemetry',
      level: 'warn',
      title: 'alarm.telemetryDelayed.title',
      detail: { key: 'alarm.telemetryDelayed.detail', params: { seconds: i.telemetryAgeMs / 1000 } },
    });
  }

  if (i.blurWithKeys) {
    out.push({ id: 'blur', level: 'alarm', title: 'alarm.blur.title', detail: { key: 'alarm.blur.detail' } });
  }

  if (i.profile.supportsExternalPressure && i.ext && !i.ext.sensorOk) {
    out.push({ id: 'depth-sensor', level: 'alarm', title: 'alarm.depthSensor.title' });
  }

  if (i.crcSamples >= CRC_MIN_SAMPLES && i.crcErrorRate > CRC_RATE_LIMIT) {
    out.push({
      id: 'crc',
      level: 'warn',
      title: 'alarm.crc.title',
      detail: { key: 'alarm.crc.detail', params: { percent: Math.round(i.crcErrorRate * 100) } },
    });
  }

  if (i.pumpRunMs > PUMP_WARN_MS) {
    out.push({
      id: 'pump',
      level: 'warn',
      title: 'alarm.pump.title',
      detail: { key: 'alarm.pump.detail', params: { seconds: i.pumpRunMs / 1000 } },
    });
  }

  if (i.profile.supportsExternalPressure && i.ext && i.ext.sensorOk && !i.ext.tared) {
    out.push({ id: 'depth-tare', level: 'warn', title: 'alarm.depthTare.title' });
  }

  if (i.telemetry && !i.telemetry.bmiCalibrated) {
    out.push({ id: 'bmi', level: 'warn', title: 'alarm.bmi.title' });
  }

  if (i.recordingError) {
    out.push({ id: 'recording', level: 'warn', title: 'alarm.recording.title', detail: { raw: i.recordingError } });
  }

  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'alarm' ? -1 : 1));
}

/** Barva stáří telemetrie (pro stavový řádek linky). */
export function telemetryAgeLevel(ageMs: number): 'ok' | 'warn' | 'alarm' {
  if (ageMs > TELEMETRY_ALARM_MS) return 'alarm';
  if (ageMs > TELEMETRY_WARN_MS) return 'warn';
  return 'ok';
}
