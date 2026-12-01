/**
 * Kódování a dekódování rámců protokolu VIRIDIS.
 * Rozložení přesně podle struktur `TelemetryFrame` / `ExtPressureFrame` a parserů v loop()
 * ve firmwarech ponorka_4x_v2.ino a ponorla_v6.ino. Specifikace: DOCS/02-protokol-V4-vs-V6.md
 */
import { crc16 } from './crc16';
import { buildFlags, type ControlAction, type PidValues, type SubmarineProfile } from './profiles';

// ---------- konstanty ----------
export const FRAME_HEADER = 0xaa;
export const FRAME_TYPE_TELEMETRY = 0x01;
export const FRAME_TYPE_EXT_PRESSURE = 0x02;
export const TELEMETRY_FRAME_SIZE = 38;
export const EXT_PRESSURE_FRAME_SIZE = 13;

export const CMD_MARKER = 0xbb;
export const CMD_FRAME_SIZE = 10;
export const CAL_MARKER = 0xbc;
export const CAL_FRAME_SIZE = 4;
export const PID_MARKER = 0xbd;
export const PID_FRAME_SIZE = 9;
export const PID_READ_MARKER = 0xbe;
export const PID_READ_CMD = 0x01;
export const PUMP_MIN_MARKER = 0xbf;
export const PID_SCALE = 10;

export const CAL_CMD_BMI160 = 0x01;
/** Jen V4: vynulování externího tlakoměru (hloubka 0 na hladině). */
export const CAL_CMD_EXT_PRESSURE_TARE = 0x02;

// ---------- typy ----------
export interface TelemetryFrame {
  type: 'telemetry';
  /** Kurz 0–359.99° z magnetometru (bez náklonové kompenzace). */
  headingDeg: number;
  /** BME280 uvnitř trupu. */
  temperatureC: number;
  /** BME280 uvnitř trupu [Pa] – NENÍ to hloubka. */
  hullPressurePa: number;
  /** Firmware zatím posílá 0 (viz profile.reportsPower). */
  voltageV: number;
  currentMa: number;
  /** Odhad z doby běhu čerpadla, celé ml. */
  ballastWaterMl: number;
  status: number;
  motorsActive: boolean;
  calibFlags: number;
  bmiCalibrated: boolean;
  /** °/s */
  gyroDps: [number, number, number];
  /** m/s² */
  accelMps2: [number, number, number];
  compassRaw: [number, number, number];
  raw: Uint8Array;
}

export interface ExtPressureFrame {
  type: 'extPressure';
  sensorVoltageMv: number;
  /** Přetlak vůči hladině [Pa]. */
  gaugePressurePa: number;
  depthM: number;
  sensorOk: boolean;
  tared: boolean;
  raw: Uint8Array;
}

export interface PidFrame extends PidValues {
  type: 'pid';
  raw: Uint8Array;
}

export type InboundFrame = TelemetryFrame | ExtPressureFrame | PidFrame;

// ---------- pomocné ----------
const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const xor = (bytes: ArrayLike<number>, from: number, to: number) => {
  let c = 0;
  for (let i = from; i < to; i++) c ^= bytes[i];
  return c;
};

// ---------- PC -> ponorka ----------

/**
 * Řídicí rámec [0xBB][flags][pwm1..pwm6][pwmPump][chk], chk = XOR bajtů 1..8.
 * PWM motorů, které profil nemá, se posílá jako 0. PWM se v aplikaci drží v 0–254 (jako dřív).
 */
export function encodeCommand(
  profile: SubmarineProfile,
  pressed: Iterable<ControlAction>,
  motorPwm: readonly number[],
  pumpLimit: number,
): Uint8Array {
  const f = new Uint8Array(CMD_FRAME_SIZE);
  f[0] = CMD_MARKER;
  f[1] = buildFlags(profile, pressed);
  for (let i = 0; i < 6; i++) {
    const active = profile.activeMotors.includes((i + 1) as 1 | 2 | 3 | 4 | 5 | 6);
    f[2 + i] = active ? Math.min(254, clampByte(motorPwm[i] ?? 0)) : 0;
  }
  f[8] = Math.min(254, clampByte(pumpLimit));
  f[9] = xor(f, 1, 9);
  return f;
}

/** Bezpečný „stop“ rámec: žádná akce, všechna PWM 0. */
export function encodeStop(): Uint8Array {
  return new Uint8Array([CMD_MARKER, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
}

/** PID: [0xBD][flags][kpH][kpL][kiH][kiL][kdH][kdL][chk], hodnoty int16 big-endian ×10, chk = XOR 1..7. */
export function encodePid(p: PidValues): Uint8Array {
  const to10 = (v: number) => Math.max(0, Math.min(0x7fff, Math.round(v * PID_SCALE)));
  const kp = to10(p.kp);
  const ki = to10(p.ki);
  const kd = to10(p.kd);
  const f = new Uint8Array(PID_FRAME_SIZE);
  f[0] = PID_MARKER;
  f[1] = p.enabled ? 0x01 : 0x00;
  f[2] = (kp >> 8) & 0xff;
  f[3] = kp & 0xff;
  f[4] = (ki >> 8) & 0xff;
  f[5] = ki & 0xff;
  f[6] = (kd >> 8) & 0xff;
  f[7] = kd & 0xff;
  f[8] = xor(f, 1, 8);
  return f;
}

/** Žádost o aktuální PID: firmware odpoví rámcem 0xBD. */
export function encodePidRead(): Uint8Array {
  return new Uint8Array([PID_READ_MARKER, PID_READ_CMD, PID_READ_MARKER ^ PID_READ_CMD]);
}

/** Jen V6: minimum PWM čerpadla pro PID. */
export function encodePumpMin(min: number): Uint8Array {
  const v = Math.min(254, clampByte(min));
  return new Uint8Array([PUMP_MIN_MARKER, v, PUMP_MIN_MARKER ^ v]);
}

/** Kalibrace: [0xBC][cmd][arg][0xBC^cmd^arg]. */
export function encodeCalibration(cmd: number, arg = 0): Uint8Array {
  return new Uint8Array([CAL_MARKER, cmd & 0xff, arg & 0xff, (CAL_MARKER ^ cmd ^ arg) & 0xff]);
}

// ---------- ponorka -> PC: dekódování ----------

function view(raw: Uint8Array) {
  return new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
}

function crcOk(raw: Uint8Array): boolean {
  const n = raw.length;
  const received = raw[n - 2] | (raw[n - 1] << 8);
  return crc16(raw, n - 2) === received;
}

/** Vrátí null, pokud nesedí hlavička nebo CRC. `raw` musí mít přesně 38 B. */
export function decodeTelemetry(raw: Uint8Array): TelemetryFrame | null {
  if (raw.length !== TELEMETRY_FRAME_SIZE || raw[0] !== FRAME_HEADER || raw[1] !== FRAME_TYPE_TELEMETRY) return null;
  if (!crcOk(raw)) return null;
  const v = view(raw);
  const status = v.getUint8(16);
  const calibFlags = v.getUint8(17);
  return {
    type: 'telemetry',
    headingDeg: (v.getUint16(2, true) / 100) % 360,
    temperatureC: v.getInt16(4, true) / 100,
    hullPressurePa: v.getUint32(6, true),
    voltageV: v.getUint16(10, true) / 100,
    currentMa: v.getInt16(12, true),
    ballastWaterMl: v.getUint16(14, true),
    status,
    motorsActive: (status & 0x10) !== 0,
    calibFlags,
    bmiCalibrated: (calibFlags & 0x01) !== 0,
    gyroDps: [v.getInt16(18, true), v.getInt16(20, true), v.getInt16(22, true)],
    accelMps2: [v.getInt16(24, true) / 100, v.getInt16(26, true) / 100, v.getInt16(28, true) / 100],
    compassRaw: [v.getInt16(30, true), v.getInt16(32, true), v.getInt16(34, true)],
    raw: raw.slice(),
  };
}

/** Jen V4. `raw` musí mít přesně 13 B. */
export function decodeExtPressure(raw: Uint8Array): ExtPressureFrame | null {
  if (raw.length !== EXT_PRESSURE_FRAME_SIZE || raw[0] !== FRAME_HEADER || raw[1] !== FRAME_TYPE_EXT_PRESSURE) return null;
  if (!crcOk(raw)) return null;
  const v = view(raw);
  const flags = v.getUint8(10);
  return {
    type: 'extPressure',
    sensorVoltageMv: v.getUint16(2, true),
    gaugePressurePa: v.getInt32(4, true),
    depthM: v.getInt16(8, true) / 100,
    sensorOk: (flags & 0x01) !== 0,
    tared: (flags & 0x02) !== 0,
    raw: raw.slice(),
  };
}

/** Odpověď na 0xBE (stejný formát jako encodePid). */
export function decodePid(raw: Uint8Array): PidFrame | null {
  if (raw.length !== PID_FRAME_SIZE || raw[0] !== PID_MARKER) return null;
  if (xor(raw, 1, 8) !== raw[8]) return null;
  const v = view(raw);
  return {
    type: 'pid',
    enabled: (raw[1] & 0x01) !== 0,
    kp: Math.max(0, v.getInt16(2, false) / PID_SCALE),
    ki: Math.max(0, v.getInt16(4, false) / PID_SCALE),
    kd: Math.max(0, v.getInt16(6, false) / PID_SCALE),
    raw: raw.slice(),
  };
}

// ---------- ponorka -> PC: kódování (pro simulátor a testy) ----------

export interface TelemetryInput {
  headingDeg: number;
  temperatureC: number;
  hullPressurePa: number;
  ballastWaterMl: number;
  motorsActive: boolean;
  bmiCalibrated: boolean;
  gyroDps: [number, number, number];
  accelMps2: [number, number, number];
  compassRaw: [number, number, number];
}

export function encodeTelemetry(t: TelemetryInput): Uint8Array {
  const raw = new Uint8Array(TELEMETRY_FRAME_SIZE);
  const v = view(raw);
  const i16 = (x: number) => Math.max(-32768, Math.min(32767, Math.round(x)));
  raw[0] = FRAME_HEADER;
  raw[1] = FRAME_TYPE_TELEMETRY;
  // firmware: azimut = celé stupně × 100
  v.setUint16(2, (Math.round(((t.headingDeg % 360) + 360) % 360) % 360) * 100, true);
  v.setInt16(4, i16(t.temperatureC * 100), true);
  v.setUint32(6, Math.max(0, Math.round(t.hullPressurePa)), true);
  v.setUint16(10, 0, true);
  v.setInt16(12, 0, true);
  v.setUint16(14, Math.max(0, Math.min(0xffff, Math.round(t.ballastWaterMl))), true);
  v.setUint8(16, t.motorsActive ? 0x10 : 0);
  v.setUint8(17, t.bmiCalibrated ? 0x01 : 0);
  t.gyroDps.forEach((g, i) => v.setInt16(18 + i * 2, i16(g), true));
  t.accelMps2.forEach((a, i) => v.setInt16(24 + i * 2, i16(a * 100), true));
  t.compassRaw.forEach((c, i) => v.setInt16(30 + i * 2, i16(c), true));
  v.setUint16(36, crc16(raw, 36), true);
  return raw;
}

export interface ExtPressureInput {
  sensorVoltageMv: number;
  gaugePressurePa: number;
  depthM: number;
  sensorOk: boolean;
  tared: boolean;
}

export function encodeExtPressure(p: ExtPressureInput): Uint8Array {
  const raw = new Uint8Array(EXT_PRESSURE_FRAME_SIZE);
  const v = view(raw);
  raw[0] = FRAME_HEADER;
  raw[1] = FRAME_TYPE_EXT_PRESSURE;
  v.setUint16(2, Math.max(0, Math.min(0xffff, Math.round(p.sensorVoltageMv))), true);
  v.setInt32(4, Math.round(p.gaugePressurePa), true);
  v.setInt16(8, Math.max(-32768, Math.min(32767, Math.round(p.depthM * 100))), true);
  v.setUint8(10, (p.sensorOk ? 0x01 : 0) | (p.tared ? 0x02 : 0));
  v.setUint16(11, crc16(raw, 11), true);
  return raw;
}

/** Odhad náklonu z akcelerometru (v klidu). Osy podle montáže BMI160 – OVĚŘIT na ponorce. */
export function attitudeFromAccel([ax, ay, az]: readonly number[]): { pitchDeg: number; rollDeg: number } {
  const rad = 180 / Math.PI;
  return {
    pitchDeg: Math.atan2(-ax, Math.hypot(ay, az)) * rad,
    rollDeg: Math.atan2(ay, az) * rad,
  };
}
