/**
 * Emulace balastního regulátoru z firmwaru (updateBallastPid) pro simulátor. Čistá logika bez fyziky:
 * dostane příznaky z posledního rámce 0xBB, limit čerpadla a vzorek akcelerometru a vrátí PWM a směr čerpadla.
 *
 * Zdroj pravdy: ponorka_4x_v2.ino (V4, řádky ~709–793) a ponorla_v6.ino (V6, řádky ~472–566).
 * Rozdíly mezi verzemi (V4 / V6):
 *  – vertikální zrychlení: V4 = |a| − g (velikost vektoru), V6 = osa Z − g (ta z kalibrace),
 *  – deadzone: V4 na chybu (0,01 m/s²), V6 na výstup (0,05),
 *  – derivace: V4 z chyby, V6 z filtrovaného zrychlení (dolní propust α = 0,7) + anti-windup,
 *  – minimum PWM: V4 konstanta 20 (výstup pod ním = čerpadlo stojí), V6 `pumpPwmMin` se PŘIČÍTÁ k |výstupu|,
 *  – ruční i / k: obě verze mají ruční čerpání VŽDY přednost (i XOR k a limit > 0 → čerpadlo na limit).
 *    V4 to dřív dělala jen s vypnutým PID – opraveno v ponorka_4x_v2.ino (nutné přeflashovat).
 *
 * Směr: bit 6 masky (čerpadlo „FWD“) = voda VEN, bit 7 (REV) = voda DOVNITŘ (viz updateWaterLevelEstimate:
 * `pumpFwd → dir = −1`). PID: výstup > 0 → bit 6 (ven), výstup < 0 → bit 7 (dovnitř).
 */
import type { PidValues, SubmarineKind } from '../protocol';

export const G = 9.80665;
/** Odhad vody ve firmwaru: pevných 40 ml/min bez ohledu na PWM (PUMP_FLOW_ML_PER_MIN). */
export const FW_PUMP_ML_PER_MS = 40 / 60000;

const FLAG_I = 0x40;
const FLAG_K = 0x80;

const PID_INTEGRAL_LIMIT = 50;
const MANUAL_ACCEL = 0.05;
const PUMP_TIMEOUT_SEC = 5;
/** V4: PUMP_PWM_MIN. */
const V4_PUMP_PWM_MIN = 20;
const V4_DEADZONE = 0.01;
const V6_DEADZONE = 0.05;
const V6_LP_ALPHA = 0.7;
const V6_AW_GAIN = 0.3;

export type PumpDir = 'in' | 'out' | 'off';

export interface PumpOutput {
  /** 0–254, kolik PWM jde na čerpadlo. */
  pwm: number;
  dir: PumpDir;
}

/** Vzorek akcelerometru v osách firmwaru (m/s²). */
export interface AccelSample {
  x: number;
  y: number;
  z: number;
}

const OFF: PumpOutput = { pwm: 0, dir: 'off' };

/** Cílové zrychlení z příznaků: i = +0,05 (nahoru), k = −0,05 (dolů). */
export function getTargetAccel(flags: number): number {
  const i = (flags & FLAG_I) !== 0;
  const k = (flags & FLAG_K) !== 0;
  if (i && !k) return MANUAL_ACCEL;
  if (k && !i) return -MANUAL_ACCEL;
  return 0;
}

export class BallastController {
  pid: PidValues;
  /** Jen V6 (`pumpPwmMin`, rámec 0xBF). */
  pumpMin = 20;
  /** Referenční „1 g“ z kalibrace akcelerometru. */
  gravityReference = G;

  private integral = 0;
  private lastError = 0;
  private filtered = 0;
  private lastVertical = 0;
  private pumpRunS = 0;
  private readonly v6: boolean;

  constructor(
    kind: SubmarineKind,
    defaultPid: PidValues,
  ) {
    this.v6 = kind === 'V6';
    this.pid = { ...defaultPid };
  }

  /** Zastavení motorů (failsafe / kalibrace): vynuluje stav regulátoru. */
  reset(): void {
    this.integral = 0;
    this.lastError = 0;
    this.filtered = 0;
    this.lastVertical = 0;
    this.pumpRunS = 0;
  }

  /** `handlePidCommand`: nové zesílení a zapnutí/vypnutí; V6 při zapnutí navazuje filtr na aktuální zrychlení. */
  setPid(p: PidValues, accel: AccelSample): void {
    const wasEnabled = this.pid.enabled;
    this.pid = { ...p };
    this.integral = 0;
    this.lastError = 0;
    if (this.v6 && !wasEnabled && p.enabled) {
      this.filtered = accel.z - this.gravityReference;
      this.lastVertical = this.filtered;
    } else {
      this.filtered = 0;
      this.lastVertical = 0;
    }
  }

  /** `calibrateAccelerometer` po kalibraci BMI160: nová reference tíže z aktuálního vzorku. */
  calibrate(accel: AccelSample): void {
    this.gravityReference = this.v6 ? accel.z : Math.hypot(accel.x, accel.y, accel.z);
    this.reset();
  }

  /** Jedna iterace `updateBallastPid` (dt v sekundách). */
  update(dt: number, flags: number, pumpLimit: number, accel: AccelSample): PumpOutput {
    const i = (flags & FLAG_I) !== 0;
    const k = (flags & FLAG_K) !== 0;
    return this.v6 ? this.updateV6(dt, flags, pumpLimit, accel, i, k) : this.updateV4(dt, flags, pumpLimit, accel, i, k);
  }

  private updateV4(dt: number, flags: number, limit: number, a: AccelSample, i: boolean, k: boolean): PumpOutput {
    // ruční čerpání má přednost před PID (sjednoceno s V6; dřív při zapnutém PID čerpadlo na I/K nejelo)
    if (i !== k && limit > 0) {
      this.reset();
      return { pwm: limit, dir: i ? 'out' : 'in' };
    }
    if (!this.pid.enabled) {
      this.reset();
      return OFF;
    }

    const verticalAccel = Math.hypot(a.x, a.y, a.z) - this.gravityReference;
    let error = getTargetAccel(flags) - verticalAccel;
    if (Math.abs(error) < V4_DEADZONE) error = 0;
    if (error !== 0) this.integral += error * dt;
    this.integral = Math.max(-PID_INTEGRAL_LIMIT, Math.min(PID_INTEGRAL_LIMIT, this.integral));
    const derivative = (error - this.lastError) / dt;
    this.lastError = error;

    let output = this.pid.kp * error + this.pid.ki * this.integral + this.pid.kd * derivative;
    output = Math.max(-255, Math.min(255, output));

    let pwm = Math.trunc(Math.abs(output));
    if (pwm < V4_PUMP_PWM_MIN || limit === 0) {
      pwm = 0;
      this.pumpRunS = 0;
    } else {
      if (pwm > limit) pwm = limit;
      this.pumpRunS += dt;
      if (this.pumpRunS > PUMP_TIMEOUT_SEC) {
        pwm = 0;
        this.integral = 0;
        this.pumpRunS = 0;
      }
    }
    return this.out(pwm, output);
  }

  private updateV6(dt: number, flags: number, limit: number, a: AccelSample, i: boolean, k: boolean): PumpOutput {
    if (i !== k && limit > 0) {
      // ruční čerpání má vždy přednost před PID
      this.integral = 0;
      this.lastVertical = 0;
      this.filtered = 0;
      this.pumpRunS = 0;
      return { pwm: limit, dir: i ? 'out' : 'in' };
    }
    if (!this.pid.enabled) {
      this.integral = 0;
      this.lastVertical = 0;
      this.filtered = 0;
      this.pumpRunS = 0;
      return OFF;
    }

    const verticalAccel = a.z - this.gravityReference;
    this.filtered = V6_LP_ALPHA * this.filtered + (1 - V6_LP_ALPHA) * verticalAccel;
    const error = getTargetAccel(flags) - this.filtered;

    const clampI = () => {
      this.integral = Math.max(-PID_INTEGRAL_LIMIT, Math.min(PID_INTEGRAL_LIMIT, this.integral));
    };
    this.integral += error * dt;
    clampI();
    const derivative = -(this.filtered - this.lastVertical) / dt;
    this.lastVertical = this.filtered;

    const unsat = this.pid.kp * error + this.pid.ki * this.integral + this.pid.kd * derivative;
    let output = unsat;
    if (Math.abs(output) < V6_DEADZONE) output = 0;
    output = Math.max(-255, Math.min(255, output));
    this.integral += (output - unsat) * V6_AW_GAIN * dt;
    clampI();

    let pwm = 0;
    if (limit > 0 && Math.abs(output) > V6_DEADZONE) {
      pwm = this.pumpMin + Math.trunc(Math.abs(output));
      if (pwm > limit) pwm = limit;
    }
    if (pwm === 0) {
      this.pumpRunS = 0;
    } else {
      this.pumpRunS += dt;
      if (this.pumpRunS > PUMP_TIMEOUT_SEC) {
        pwm = 0;
        this.integral = 0;
      }
    }
    return this.out(pwm, output);
  }

  private out(pwm: number, output: number): PumpOutput {
    if (pwm <= 0) return OFF;
    // output > 0 → bit 6 (voda ven), output < 0 → bit 7 (voda dovnitř)
    if (output > 0) return { pwm, dir: 'out' };
    if (output < 0) return { pwm, dir: 'in' };
    return OFF;
  }
}
