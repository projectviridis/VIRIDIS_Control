/**
 * Simulátor ponorky na úrovni bajtů. Přijímá stejné rámce jako firmware a vysílá stejné rámce zpět,
 * takže přes něj jde celý řetězec aplikace (parser, UI, záznam) bez hardwaru.
 *
 * Firmware (věrně): formát rámců, perioda telemetrie 500 ms, failsafe podle profilu, maska motorů
 * (mixMotors), čerpadlo balastu (ruční režim i PID – `sim/firmware.ts`), odhad vody 40 ml/min bez ohledu na PWM,
 * odpověď na čtení PID, nulování hloubky (V4), ignorování 0xBF na V4, doba kalibrace.
 * Fyzika: 6DOF těleso v soutěžním bazénu (`sim/physics.ts`), krok 10 ms s akumulátorem, hodnocení jízdy
 * (`sim/scoring.ts`). Senzory se počítají ze stavu fyziky (kurz, akcelerometr, gyro, tlak).
 *
 * Osy snímačů (BMI160) vůči tělesové soustavě modelu (příď −Z, pravobok +X, nahoru +Y), tak aby
 * `attitudeFromAccel` na telemetrii dal stejné klopení a náklon jako skutečná poloha:
 *   ax = f_z,  ay = −f_x,  az = f_y   (f = měrná síla v tělesové soustavě; v klidu a vodorovně az = +g)
 * Gyro: stejné osy; zrcadlení (det = −1) obrací znaménko pseudovektoru, takže gz > 0 = zatáčení doprava.
 */
import {
  CAL_CMD_BMI160,
  CAL_CMD_EXT_PRESSURE_TARE,
  CAL_MARKER,
  CMD_MARKER,
  encodeExtPressure,
  encodePid,
  encodeTelemetry,
  PID_MARKER,
  PID_READ_CMD,
  PID_READ_MARKER,
  PID_SCALE,
  PUMP_MIN_MARKER,
} from './frames';
import {
  ALL_ACTIONS,
  FLAG_BITS,
  mixMotors,
  PROFILES,
  type ControlAction,
  type PidValues,
  type SubmarineKind,
  type SubmarineProfile,
} from './profiles';
import { isPenalized, jitterCourse, ROBO2027, type Course, type Vec3 } from '../sim/course';
import { BallastController, FW_PUMP_ML_PER_MS, type AccelSample, type PumpOutput } from '../sim/firmware';
import { DEFAULT_SIM_PARAMS, type SimParams } from '../sim/params';
import { mergeSimParams } from '../sim/paramsMerge';
import { G, RovPhysics, RHO } from '../sim/physics';
import { RunScorer } from '../sim/scoring';
import type { RunState, SimEvent, SimState } from '../sim/types';
import { headingDegOf, pitchRollDegOf } from '../sim/vec';

const TELEMETRY_PERIOD_MS = 500;
/** Pevný krok fyziky; `step(dtMs)` z linky (na Windows hrubší) se skládá z těchto kroků. */
const TICK_MS = 10;
const TICK_S = TICK_MS / 1000;
/** Z jednoho volání `step` se zpracuje nejvýše tolik času (zpožděný časovač nesmí zaseknout smyčku). */
const MAX_STEP_MS = 1000;
/** Šum akcelerometru [m/s²]: ~2 LSB BMI160. Víc by při derivační složce PID (V4) rozkmitalo čerpadlo. */
const ACCEL_NOISE = 0.001;
/** Rozsah tlakoměru ve firmwaru V4 (EXT_P_FULL_SCALE_PA / 4 V). */
const EXT_P_PA_PER_V = 1_200_000 / 4;
const RAD2DEG = 180 / Math.PI;
/** Za jak dlouho po příkazu 0xBC/0x01 firmware zase vysílá (blokující kalibrace BMI160). */
const BMI_CALIBRATION_MS = 1200;
/** Počáteční hloubku (ukázky, snímky) držet aspoň tolik od hladiny a dna [m]. */
const MAX_PRESET_MARGIN_M = 0.1;

export interface SimulatorState {
  headingDeg: number;
  /** Hloubka středu trupu [m]. */
  depthM: number;
  verticalSpeedMps: number;
  /** Skutečná voda v balastu [ml] (v telemetrii je odhad firmwaru). */
  ballastMl: number;
  /** Odhad vody z firmwaru (to, co jde do telemetrie) [ml]. */
  waterEstimateMl: number;
  pitchDeg: number;
  rollDeg: number;
  failsafe: boolean;
}

export interface SimulatorOptions {
  /** Přepsání výchozích fyzikálních parametrů (z nastavení). */
  params?: Partial<SimParams>;
  /** Seed posunu překážek (null = přesně podle výkresu). */
  jitterSeed?: number | null;
  /** Počáteční hloubka středu trupu [m] – jen pro ukázky a snímky. */
  startDepthM?: number;
}

/** Měrná síla v tělesové soustavě → osy akcelerometru firmwaru. */
export const bodyToSensorAccel = (f: Vec3): Vec3 => [f[2], -f[0], f[1]];
/** Úhlová rychlost v tělesové soustavě [rad/s] → gyro firmwaru [°/s]. */
export const bodyToSensorGyro = (w: Vec3): Vec3 => [-w[2] * RAD2DEG, w[0] * RAD2DEG, -w[1] * RAD2DEG];

const NO_PUMP: PumpOutput = { pwm: 0, dir: 'off' };

export class SubmarineSimulator {
  readonly profile: SubmarineProfile;
  readonly physics: RovPhysics;
  readonly scorer: RunScorer;
  /** Emulace regulátoru balastu z firmwaru. */
  readonly ballast: BallastController;

  private params: SimParams;
  private baseCourse: Course = ROBO2027;
  private jitterSeed: number | null;
  private rx: number[] = [];
  private pressed = new Set<ControlAction>();
  private flags = 0;
  private motorPwm = [0, 0, 0, 0, 0, 0];
  private pumpLimit = 0;
  private bmiCalibrated = false;
  private depthOffsetM = 0;
  private tared = false;
  private sinceCommandMs = Infinity;
  private sinceTelemetryMs = 0;
  private timeMs = 0;
  private busyMs = 0;
  private seed = 1;
  private acc = 0;
  private ticks = 0;
  private failsafe = true;
  private pump: PumpOutput = NO_PUMP;
  private duty = [0, 0, 0, 0, 0, 0];
  /** Odhad vody ve firmwaru: pevných 40 ml/min, od nuly při startu, nikdy záporný. */
  private estimateMl = 0;
  private imu: AccelSample = { x: 0, y: 0, z: G };
  private events: SimEvent[] = [];
  private finished: RunState | null = null;
  private pumpMin = 20;

  constructor(
    kind: SubmarineKind,
    private readonly emit: (bytes: Uint8Array) => void,
    opts: SimulatorOptions = {},
  ) {
    this.profile = PROFILES[kind];
    this.params = mergeSimParams(DEFAULT_SIM_PARAMS[kind], opts.params ?? {});
    this.jitterSeed = opts.jitterSeed ?? null;
    const course = this.buildCourse();
    this.physics = new RovPhysics(this.params, course);
    this.scorer = new RunScorer(course, Math.round(Math.max(...this.params.envelope) * 1000));
    this.ballast = new BallastController(kind, this.profile.defaultPid);
    if (opts.startDepthM !== undefined && Number.isFinite(opts.startDepthM)) {
      const max = course.pool.depth - MAX_PRESET_MARGIN_M;
      this.physics.pos[1] = -Math.max(MAX_PRESET_MARGIN_M, Math.min(max, opts.startDepthM));
    }
    this.imu = this.sampleImu();
    // kalibrace akcelerometru při startu (calibrateAccelerometer v setup())
    this.ballast.calibrate(this.imu);
  }

  // ---------- řízení simulace (IPC z rendereru) ----------

  get currentParams(): SimParams {
    return this.params;
  }

  get course(): Course {
    return this.physics.currentCourse;
  }

  get courseSeed(): number | null {
    return this.jitterSeed;
  }

  /** Poslední dokončená hodnocená jízda (kopie stavu v okamžiku konce). */
  get lastFinishedRun(): RunState | null {
    return this.finished;
  }

  private buildCourse(): Course {
    return this.jitterSeed === null ? this.baseCourse : jitterCourse(this.baseCourse, this.jitterSeed);
  }

  private applyCourse(): void {
    const c = this.buildCourse();
    this.physics.setCourse(c);
    this.scorer.setCourse(c);
  }

  private push(ev: SimEvent[]): void {
    for (const e of ev) {
      this.events.push(e);
      if (e.type === 'run' && e.phase === 'finished') this.finished = structuredClone(this.scorer.state);
    }
    if (this.events.length > 2000) this.events.splice(0, this.events.length - 2000);
  }

  /**
   * Ponorka zpět na start s výchozím balastem. Firmware se přitom chová jako po zapnutí: odhad vody od nuly
   * a čistý regulátor – jinak by telemetrie dál hlásila vodu, která už v nádrži není.
   */
  private placeAtStart(): void {
    this.physics.reset();
    this.estimateMl = 0;
    this.pump = NO_PUMP;
    this.ballast.reset();
  }

  /** Postaví ponorku na start a připraví hodnocenou jízdu (hodiny se spustí prvním pohybem). */
  startRun(): void {
    this.applyCourse();
    this.placeAtStart();
    this.push(this.scorer.startRun(this.jitterSeed));
  }

  /** Tým jízdu vzdává. */
  stopRun(): void {
    this.push(this.scorer.stop('stopped'));
  }

  /** Zpět na start bez hodnocení. */
  reset(): void {
    this.placeAtStart();
    this.push(this.scorer.setFree(this.jitterSeed));
  }

  /** Posun překážek v toleranci ±100 mm (null = podle výkresu); ponorka se vrátí na start ve volném režimu. */
  setJitter(seed: number | null): void {
    this.jitterSeed = seed;
    this.applyCourse();
    this.placeAtStart();
    this.push(this.scorer.setFree(seed));
  }

  /** Sloučí fyzikální parametry a použije je okamžitě; vrací platné parametry. */
  setParams(patch: Partial<SimParams>): SimParams {
    this.params = mergeSimParams(this.params, patch);
    this.physics.setParams(this.params);
    this.scorer.setDMax(Math.round(Math.max(...this.params.envelope) * 1000));
    return this.params;
  }

  /** Události od minulého volání. */
  drainEvents(): SimEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /** Stav pro renderer (~30 Hz); odebere nahromaděné události. */
  snapshot(): SimState {
    const p = this.physics;
    let touching: SimState['touching'] = null;
    let best = 0;
    for (const [owner, force] of p.contacts) {
      if (isPenalized(owner) && force > best) {
        best = force;
        touching = owner;
      }
    }
    return {
      t: p.t,
      kind: this.profile.kind,
      rov: { pos: [...p.pos], quat: [...p.q] },
      vel: [...p.vel],
      angVel: [...p.w],
      thrust: [0, 1, 2, 3, 4, 5].map((i) => p.thrustNorm(i)),
      ballastMl: p.ballastMl,
      pumping: this.pump.pwm > 0 ? this.pump.dir : 'off',
      failsafe: this.failsafe,
      pucks: p.pucks.map((pk) => ({ pos: [...pk.pos], quat: [0, 0, 0, 1] })),
      touching,
      run: this.scorer.state,
      events: this.drainEvents(),
      courseSeed: this.jitterSeed,
    };
  }

  /** Zjednodušený pohled na stav (testy, ladění). */
  get state(): SimulatorState {
    const { pitchDeg, rollDeg } = pitchRollDegOf(this.physics.q);
    return {
      headingDeg: headingDegOf(this.physics.q),
      depthM: -this.physics.pos[1],
      verticalSpeedMps: this.physics.vel[1],
      ballastMl: this.physics.ballastMl,
      waterEstimateMl: this.estimateMl,
      pitchDeg,
      rollDeg,
      failsafe: this.failsafe,
    };
  }

  // ---------- běh ----------

  /** Data z PC do ponorky. */
  write(bytes: ArrayLike<number>): void {
    for (let i = 0; i < bytes.length; i++) this.rx.push(bytes[i]);
    this.parseRx();
  }

  /** Posune simulaci o dt milisekund (volat např. každých 20–50 ms); fyzika běží v krocích po 10 ms. */
  step(dtMs: number): void {
    if (!(dtMs > 0)) return;
    this.acc += Math.min(dtMs, MAX_STEP_MS);
    while (this.acc >= TICK_MS) {
      this.acc -= TICK_MS;
      this.tick();
    }
  }

  private sampleImu(): AccelSample {
    const sn = this.params.sensorNoise;
    const [x, y, z] = bodyToSensorAccel(this.physics.specificForceBody());
    return { x: x + this.noise() * ACCEL_NOISE * sn, y: y + this.noise() * ACCEL_NOISE * sn, z: z + this.noise() * ACCEL_NOISE * sn };
  }

  private tick(): void {
    this.timeMs += TICK_MS;
    this.sinceCommandMs += TICK_MS;
    this.ticks++;

    let duty = this.duty;
    if (this.busyMs > 0) {
      // firmware během kalibrace blokuje smyčku a nic nevysílá; motory stojí, ponorka plave dál
      this.busyMs -= TICK_MS;
      duty = [0, 0, 0, 0, 0, 0];
      this.pump = NO_PUMP;
      if (this.busyMs <= 0) {
        this.imu = this.sampleImu();
        this.ballast.calibrate(this.imu);
      }
    } else {
      this.failsafe = this.sinceCommandMs > this.profile.failsafeTimeoutMs;
      if (this.failsafe) {
        duty = [0, 0, 0, 0, 0, 0];
        this.pump = NO_PUMP;
        this.ballast.reset();
      } else {
        // V4 čte akcelerometr a spouští PID v každém průchodu smyčkou, V6 PID po 20 ms a IMU po 50 ms
        const v6 = this.profile.kind === 'V6';
        if (!v6 || this.ticks % 5 === 0) this.imu = this.sampleImu();
        if (!v6 || this.ticks % 2 === 0) this.pump = this.ballast.update(v6 ? 0.02 : TICK_S, this.flags, this.pumpLimit, this.imu);
        const mix = mixMotors(this.profile, this.pressed);
        duty = mix.on.map((on, i) => (on ? this.motorPwm[i] / 255 : 0));
      }
    }
    this.duty = duty;

    // odhad vody ve firmwaru (updateWaterLevelEstimate): pevně 40 ml/min, kdykoli je čerpadlo sepnuté
    if (this.pump.pwm > 0 && this.pump.dir !== 'off') {
      this.estimateMl = Math.max(0, this.estimateMl + (this.pump.dir === 'in' ? 1 : -1) * FW_PUMP_ML_PER_MS * TICK_MS);
    }

    const pumpCmd = this.pump.pwm > 0 ? (this.pump.dir === 'in' ? 1 : this.pump.dir === 'out' ? -1 : 0) * (this.pump.pwm / 255) : 0;
    this.physics.step(TICK_S, { duty, pump: pumpCmd });
    const moving = duty.some((d) => d > 0) || pumpCmd !== 0;
    this.push(this.scorer.update(TICK_S, this.physics, moving));

    if (this.busyMs > 0) return;
    this.sinceTelemetryMs += TICK_MS;
    if (this.sinceTelemetryMs >= TELEMETRY_PERIOD_MS) {
      this.sinceTelemetryMs = 0;
      this.sendTelemetry();
    }
  }

  private sendTelemetry(): void {
    const sn = this.params.sensorNoise;
    const p = this.physics;
    const heading = headingDegOf(p.q);
    const [ax, ay, az] = bodyToSensorAccel(p.specificForceBody());
    const [gx, gy, gz] = bodyToSensorGyro(p.w);
    const h = (heading * Math.PI) / 180;
    const depth = -p.pos[1];
    const tSec = this.timeMs / 1000;
    this.emit(
      encodeTelemetry({
        headingDeg: heading + this.noise() * 0.5 * sn,
        temperatureC: 21 + 0.4 * Math.sin(tSec / 120) + this.noise() * 0.02 * sn,
        hullPressurePa: 101325 + 20 * Math.sin(tSec / 400) + this.noise() * 6 * sn,
        ballastWaterMl: this.estimateMl,
        motorsActive: this.pump.pwm > 0 || this.duty.some((d) => d > 0),
        bmiCalibrated: this.bmiCalibrated,
        gyroDps: [gx + this.noise() * 0.3 * sn, gy + this.noise() * 0.3 * sn, gz + this.noise() * 0.3 * sn],
        accelMps2: [
          ax + this.noise() * ACCEL_NOISE * sn,
          ay + this.noise() * ACCEL_NOISE * sn,
          az + this.noise() * ACCEL_NOISE * sn,
        ],
        compassRaw: [Math.round(Math.cos(h) * 420), Math.round(Math.sin(h) * 420), -180],
      }),
    );
    if (this.profile.supportsExternalPressure) {
      const gauge = RHO * G * depth;
      const tared = depth - this.depthOffsetM;
      this.emit(
        encodeExtPressure({
          sensorVoltageMv: 500 + (gauge / EXT_P_PA_PER_V) * 1000,
          gaugePressurePa: tared * RHO * G,
          depthM: tared,
          sensorOk: true,
          tared: this.tared,
        }),
      );
    }
  }

  // --- přijímač: stejný stavový automat jako loop() ve firmwaru ---
  private parseRx() {
    for (;;) {
      if (this.rx.length === 0) return;
      const m = this.rx[0];
      const need =
        m === CMD_MARKER ? 10 : m === CAL_MARKER ? 4 : m === PID_MARKER ? 9 : m === PID_READ_MARKER || m === PUMP_MIN_MARKER ? 3 : 1;
      if (need === 1) {
        this.rx.shift();
        continue;
      }
      if (this.rx.length < need) return;
      const f = this.rx.splice(0, need);
      this.handle(f);
    }
  }

  private handle(f: number[]) {
    const xor = (a: number, b: number) => f.slice(a, b).reduce((c, x) => c ^ x, 0);
    switch (f[0]) {
      case CMD_MARKER: {
        if (xor(1, 9) !== f[9] || this.busyMs > 0) return;
        this.sinceCommandMs = 0;
        this.flags = f[1];
        this.pressed = new Set(ALL_ACTIONS.filter((a) => (f[1] & FLAG_BITS[a]) !== 0));
        this.motorPwm = f.slice(2, 8);
        this.pumpLimit = f[8];
        return;
      }
      case CAL_MARKER: {
        if ((f[0] ^ f[1] ^ f[2]) !== f[3]) return;
        this.sinceCommandMs = 0;
        if (f[1] === CAL_CMD_BMI160) {
          this.busyMs = BMI_CALIBRATION_MS;
          this.bmiCalibrated = true;
          this.pump = NO_PUMP; // stopAllMotors
          this.ballast.reset();
        } else if (f[1] === CAL_CMD_EXT_PRESSURE_TARE && this.profile.supportsExternalPressure) {
          this.depthOffsetM = -this.physics.pos[1];
          this.tared = true;
        }
        return;
      }
      case PID_MARKER: {
        if (xor(1, 8) !== f[8] || this.busyMs > 0) return;
        const s16 = (h: number, l: number) => ((h << 8) | l) << 16 >> 16;
        this.ballast.setPid(
          {
            enabled: (f[1] & 1) !== 0,
            kp: Math.max(0, s16(f[2], f[3]) / PID_SCALE),
            ki: Math.max(0, s16(f[4], f[5]) / PID_SCALE),
            kd: Math.max(0, s16(f[6], f[7]) / PID_SCALE),
          },
          this.imu,
        );
        this.sinceCommandMs = 0;
        return;
      }
      case PID_READ_MARKER: {
        if ((f[0] ^ f[1]) === f[2] && f[1] === PID_READ_CMD) this.emit(encodePid(this.ballast.pid));
        return;
      }
      case PUMP_MIN_MARKER: {
        if (!this.profile.supportsPumpMin) return; // V4 rámec nezná
        if ((f[0] ^ f[1]) === f[2]) {
          this.pumpMin = Math.min(254, f[1]);
          this.ballast.pumpMin = this.pumpMin;
        }
        return;
      }
    }
  }

  /** Deterministický šum -1..1 (LCG), aby testy byly opakovatelné. */
  private noise(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return (this.seed / 0xffffffff) * 2 - 1;
  }

  /** Jen pro ladění / testy. */
  get debug() {
    const pid: PidValues = { ...this.ballast.pid };
    return { pressed: [...this.pressed], pumpLimit: this.pumpLimit, pumpMin: this.pumpMin, pid, tared: this.tared, pump: this.pump, duty: [...this.duty] };
  }
}
