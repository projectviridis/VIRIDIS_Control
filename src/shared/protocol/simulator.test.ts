import { describe, expect, it } from 'vitest';
import { attitudeFromAccel, CAL_CMD_BMI160, CAL_CMD_EXT_PRESSURE_TARE, decodeExtPressure } from './frames';
import {
  encodeCalibration,
  encodeCommand,
  encodePid,
  encodePidRead,
  FrameParser,
  PROFILES,
  type ControlAction,
  type InboundFrame,
  type SubmarineKind,
  type TelemetryFrame,
} from './index';
import { SubmarineSimulator, type SimulatorOptions } from './simulator';
import { ROBO2027 } from '../sim/course';
import { DEFAULT_SIM_PARAMS, NEUTRAL_ML } from '../sim/params';
import { qAxisAngle, qMul, pitchRollDegOf } from '../sim/vec';

const PWM = [200, 200, 200, 200, 200, 200];
/** Ponořená poloha před startovní branou (kurz 90°) – většina testů běží tady s neutrálním balastem. */
const SUBMERGED: [number, number, number] = [ROBO2027.start.pos[0], -1.6, ROBO2027.startGate.floorCenter[2]];

function make(kind: SubmarineKind, opts: SimulatorOptions = {}, atStart = false) {
  const parser = new FrameParser();
  const frames: InboundFrame[] = [];
  const sim = new SubmarineSimulator(kind, (b) => frames.push(...parser.push(b)), opts);
  if (!atStart) {
    sim.physics.reset(SUBMERGED, 90);
    sim.physics.ballastMl = NEUTRAL_ML;
  }
  const prof = PROFILES[kind];
  /** Drží klávesy `keys` po dobu `ms` (příkaz každých 100 ms, krok 20 ms jako SimLink). */
  const hold = (keys: ControlAction[], ms: number, pumpLimit = 200) => {
    for (let t = 0; t < ms; t += 20) {
      if (t % 100 === 0) sim.write(encodeCommand(prof, keys, PWM, pumpLimit));
      sim.step(20);
    }
  };
  const setPid = (enabled: boolean) => sim.write(encodePid({ ...prof.defaultPid, enabled }));
  const telemetry = () => frames.filter((f): f is TelemetryFrame => f.type === 'telemetry');
  return { sim, frames, hold, setPid, telemetry, prof };
}

describe('simulátor: pohyb ze skutečné fyziky', () => {
  it('W (rámce 0xBB) posouvá ponorku na +X ve směru startovního kurzu', () => {
    for (const kind of ['V4', 'V6'] as const) {
      const { sim, hold } = make(kind);
      const x0 = sim.physics.pos[0];
      const z0 = sim.physics.pos[2];
      hold(['w'], 6000);
      expect(sim.physics.pos[0] - x0).toBeGreaterThan(0.15);
      expect(Math.abs(sim.physics.pos[2] - z0)).toBeLessThan(0.1);
      expect(sim.physics.vel[0]).toBeGreaterThan(0.05);
    }
  });

  it('simulace startuje na hladině u kraje bazénu s prázdným balastem, ve volném režimu', () => {
    const { sim, hold } = make('V4', {}, true);
    expect(sim.physics.pos).toEqual(ROBO2027.start.pos);
    expect(sim.physics.ballastMl).toBe(0);
    expect(sim.scorer.state.phase).toBe('free');
    hold([], 10000);
    // plave: rezerva vztlaku je jen ~15 g, takže nad hladinu čouhá jen vršek víka
    expect(sim.state.depthM).toBeGreaterThan(0.05);
    expect(sim.state.depthM).toBeLessThan(0.07);
    expect(Math.abs(sim.physics.vel[1])).toBeLessThan(0.01);
  });

  it('z hladiny se ponoří čerpadlem (K) – V4 i se zapnutým PID', () => {
    const { sim, hold } = make('V4', {}, true);
    hold([], 2000);
    hold(['k'], 150000, 254);
    expect(sim.physics.ballastMl).toBeGreaterThan(80);
    expect(sim.state.depthM).toBeGreaterThan(0.5);
    }, 30000);

  it('D zatáčí doprava (kurz roste)', () => {
    const { sim, hold } = make('V6');
    hold(['d'], 3000);
    expect(sim.state.headingDeg).toBeGreaterThan(90 + 20);
  });

  it('failsafe: bez příkazů tah doběhne na nulu a snapshot hlásí failsafe', () => {
    const { sim, hold } = make('V4');
    hold(['w'], 2000);
    expect(sim.snapshot().thrust.some((t) => t > 0.1)).toBe(true);
    expect(sim.snapshot().failsafe).toBe(false);
    for (let i = 0; i < 100; i++) sim.step(20); // 2 s ticha (limit V4 je 1 s)
    const s = sim.snapshot();
    expect(s.failsafe).toBe(true);
    expect(Math.max(...s.thrust)).toBeLessThan(0.01);
    expect(sim.debug.duty.every((d) => d === 0)).toBe(true);
  });

  it('fyzika běží v pevném kroku 10 ms bez ohledu na hrubost volání step', () => {
    const a = make('V4');
    const b = make('V4');
    a.hold(['w'], 2000);
    for (let t = 0; t < 2000; t += 5) {
      if (t % 100 === 0) b.sim.write(encodeCommand(b.prof, ['w'], PWM, 200));
      b.sim.step(5);
    }
    expect(a.sim.physics.t).toBeCloseTo(2, 1);
    expect(b.sim.physics.t).toBeCloseTo(2, 1);
    expect(b.sim.physics.pos[0]).toBeCloseTo(a.sim.physics.pos[0], 2);
  });
});

describe('simulátor: balast a odhad vody z firmwaru', () => {
  const PUMP_ML_PER_S = DEFAULT_SIM_PARAMS.V4.pumpMlPerMin / 60;

  it('K (PID vypnuté): skutečná voda roste úměrně PWM, odhad firmwaru 40 ml/min, ponorka klesá', () => {
    const { sim, hold, setPid, telemetry } = make('V4');
    setPid(false);
    const v0 = sim.physics.ballastMl;
    hold(['k'], 20000, 254);
    const added = sim.physics.ballastMl - v0;
    expect(added).toBeCloseTo((PUMP_ML_PER_S * 20 * 254) / 255, 0);
    expect(sim.state.waterEstimateMl).toBeCloseTo((40 / 60) * 20, 1);
    expect(telemetry().at(-1)!.ballastWaterMl).toBe(Math.round(sim.state.waterEstimateMl));
    expect(sim.snapshot().pumping).toBe('in');
    expect(sim.state.depthM).toBeGreaterThan(1.6);
  });

  it('s limitem čerpadla 128 odhad firmwaru přestřelí skutečný objem', () => {
    const { sim, hold, setPid } = make('V6');
    setPid(false);
    const v0 = sim.physics.ballastMl;
    hold(['k'], 30000, 128);
    const added = sim.physics.ballastMl - v0;
    const estimate = sim.state.waterEstimateMl;
    expect(estimate).toBeCloseTo(20, 0);
    expect(added).toBeCloseTo((PUMP_ML_PER_S * 30 * 128) / 255, 0);
    expect(estimate).toBeGreaterThan(added * 1.5);
  });

  it('odhad začíná na 0 při startu a nikdy neklesne pod 0; I (voda ven) skutečný balast ubírá', () => {
    const { sim, hold, setPid } = make('V4');
    expect(sim.state.waterEstimateMl).toBe(0);
    setPid(false);
    const v0 = sim.physics.ballastMl;
    hold(['i'], 5000);
    expect(sim.state.waterEstimateMl).toBe(0);
    expect(sim.physics.ballastMl).toBeLessThan(v0 - 1);
    expect(sim.snapshot().pumping).toBe('out');
  });

  it('V4 s PID: ruční K má přednost a balast plní (jako V6)', () => {
    const { sim, hold } = make('V4');
    expect(sim.debug.pid.enabled).toBe(true);
    const v0 = sim.physics.ballastMl;
    hold(['k'], 10000);
    expect(sim.physics.ballastMl - v0).toBeGreaterThan(3);
  });

  it('V6: ruční I/K má přednost před PID', () => {
    const { sim, hold } = make('V6');
    expect(sim.debug.pid.enabled).toBe(true);
    const v0 = sim.physics.ballastMl;
    hold(['k'], 10000);
    expect(sim.physics.ballastMl - v0).toBeGreaterThan(3);
  });

  it('V4 PID reaguje na svislé zrychlení: příliš lehká ponorka → čerpadlo nasává vodu', () => {
    const run = (pid: boolean) => {
      const { sim, setPid } = make('V4');
      const prof = PROFILES.V4;
      setPid(pid);
      sim.physics.ballastMl = 0; // pod neutrálem → zrychluje nahoru (měrná síla > g)
      sim.write(encodeCommand(prof, [], PWM, 200));
      let sawIn = false;
      for (let i = 0; i < 100; i++) {
        sim.step(10);
        if (sim.debug.pump.dir === 'in' && sim.debug.pump.pwm > 0) sawIn = true;
      }
      return { sim, sawIn };
    };
    const on = run(true);
    const off = run(false);
    expect(on.sawIn).toBe(true);
    expect(on.sim.physics.ballastMl).toBeGreaterThan(0);
    expect(on.sim.state.waterEstimateMl).toBeGreaterThan(0);
    expect(off.sawIn).toBe(false);
    expect(off.sim.physics.ballastMl).toBe(0);
  });

  it('ballast v telemetrii je celé ml odhadu a V6 minimum čerpadla (0xBF) se projeví v PID', () => {
    const { sim, hold, telemetry } = make('V6');
    hold([], 1200);
    expect(telemetry().length).toBeGreaterThanOrEqual(2);
    expect(Number.isInteger(telemetry().at(-1)!.ballastWaterMl)).toBe(true);
    expect(sim.debug.pumpMin).toBe(20);
  });
});

describe('simulátor: senzory z fyziky', () => {
  it('attitudeFromAccel z telemetrie dá klopení a náklon skutečné polohy (do 1°)', () => {
    const poses: [number, number][] = [
      [0, 0],
      [10, 0],
      [-10, 0],
      [0, 15],
      [0, -15],
      [8, 8],
    ];
    for (const [pitch, roll] of poses) {
      const frames: TelemetryFrame[] = [];
      const parser = new FrameParser();
      let truth = { pitchDeg: 0, rollDeg: 0 };
      const sim = new SubmarineSimulator('V4', (b) => {
        for (const f of parser.push(b)) {
          if (f.type === 'telemetry') {
            frames.push(f);
            truth = pitchRollDegOf(sim.physics.q);
          }
        }
      });
      sim.physics.q = qMul(qAxisAngle([1, 0, 0], (pitch * Math.PI) / 180), qAxisAngle([0, 0, 1], (-roll * Math.PI) / 180));
      sim.step(520);
      expect(frames.length).toBe(1);
      const att = attitudeFromAccel(frames[0].accelMps2);
      expect(Math.abs(att.pitchDeg - truth.pitchDeg)).toBeLessThan(1);
      expect(Math.abs(att.rollDeg - truth.rollDeg)).toBeLessThan(1);
    }
    // znaménka: příď nahoru = kladné klopení, pravobok dolů = kladný náklon
    const p = pitchRollDegOf(qAxisAngle([1, 0, 0], 0.2));
    expect(p.pitchDeg).toBeGreaterThan(5);
    const r = pitchRollDegOf(qAxisAngle([0, 0, 1], -0.2));
    expect(r.rollDeg).toBeGreaterThan(5);
  });

  it('kurz, tlak v trupu, teplota a V4 hloubka odpovídají stavu', () => {
    const { sim, hold, frames, telemetry } = make('V4', { startDepthM: 1.2 });
    hold([], 1200);
    const t = telemetry().at(-1)!;
    expect(t.headingDeg).toBeCloseTo(90, 0);
    expect(Math.abs(t.hullPressurePa - 101325)).toBeLessThan(100);
    expect(t.temperatureC).toBeGreaterThan(20);
    expect(t.temperatureC).toBeLessThan(22.5);
    const ext = frames.filter((f) => f.type === 'extPressure').at(-1)!;
    if (ext.type !== 'extPressure') throw new Error('očekáván extPressure');
    expect(ext.depthM).toBeCloseTo(sim.state.depthM, 1);
    expect(ext.gaugePressurePa).toBeCloseTo(ext.depthM * 1000 * 9.80665, -2);
    expect(decodeExtPressure(ext.raw)).not.toBeNull();
  });

  it('V4 tare vynuluje hloubku; V6 nevysílá externí tlak', () => {
    const { sim, frames, hold } = make('V4');
    sim.write(encodeCalibration(CAL_CMD_EXT_PRESSURE_TARE));
    hold([], 800);
    const ext = frames.filter((f) => f.type === 'extPressure').at(-1);
    expect(ext && ext.type === 'extPressure' ? ext.tared && Math.abs(ext.depthM) < 0.02 : false).toBe(true);
    expect(make('V6').frames.filter((f) => f.type === 'extPressure')).toHaveLength(0);
  });

  it('kalibrace BMI160: ~1,2 s ticho, pak telemetrie znovu s příznakem kalibrace', () => {
    const { sim, frames, telemetry } = make('V6');
    sim.write(encodeCalibration(CAL_CMD_BMI160));
    for (let i = 0; i < 50; i++) sim.step(20); // 1 s
    expect(frames).toHaveLength(0);
    for (let i = 0; i < 50; i++) sim.step(20);
    expect(telemetry().length).toBeGreaterThan(0);
    expect(telemetry().at(-1)!.bmiCalibrated).toBe(true);
  });

  it('PID: odpověď na čtení po zápisu', () => {
    const { sim, frames } = make('V6');
    sim.write(encodePid({ enabled: false, kp: 1.5, ki: 0.2, kd: 0 }));
    sim.write(encodePidRead());
    expect(frames.at(-1)).toMatchObject({ type: 'pid', enabled: false, kp: 1.5, ki: 0.2, kd: 0 });
  });
});

describe('simulátor: řízení hodnocené jízdy a parametrů', () => {
  it('startRun: ready → W spustí hodiny → události se vydají jednou', () => {
    const { sim, hold } = make('V4');
    sim.startRun();
    expect(sim.scorer.state.phase).toBe('ready');
    hold(['w'], 2000);
    const s = sim.snapshot();
    expect(s.run.phase).toBe('running');
    expect(s.run.elapsedS).toBeGreaterThan(1);
    expect(s.events.some((e) => e.type === 'run' && e.phase === 'ready')).toBe(true);
    expect(sim.snapshot().events).toEqual([]);
  });

  it('stopRun ukončí jízdu a zapamatuje výsledek; reset vrátí na start ve volném režimu', () => {
    const { sim, hold } = make('V4');
    sim.startRun();
    hold(['w'], 1000);
    sim.stopRun();
    expect(sim.scorer.state.phase).toBe('finished');
    expect(sim.lastFinishedRun?.endReason).toBe('stopped');
    sim.reset();
    expect(sim.scorer.state.phase).toBe('free');
    expect(sim.physics.pos).toEqual(ROBO2027.start.pos);
    expect(sim.lastFinishedRun?.endReason).toBe('stopped');
  });

  it('návrat na start vyprázdní balast i odhad vody v telemetrii', () => {
    const { sim, hold } = make('V4', {}, true);
    const back: [string, () => void][] = [
      ['startRun', () => sim.startRun()],
      ['reset', () => sim.reset()],
      ['setJitter', () => sim.setJitter(3)],
    ];
    for (const [name, toStart] of back) {
      hold(['k'], 3000, 254);
      expect(sim.state.waterEstimateMl, name).toBeGreaterThan(1);
      toStart();
      expect(sim.state.ballastMl, name).toBe(0);
      expect(sim.state.waterEstimateMl, name).toBe(0);
    }
  });

  it('setJitter posune trať a vrátí ponorku na start; null vrátí výkresovou trať', () => {
    const { sim } = make('V4');
    sim.setJitter(7);
    expect(sim.snapshot().courseSeed).toBe(7);
    expect(sim.course.startGate.floorCenter).not.toEqual(ROBO2027.startGate.floorCenter);
    sim.startRun();
    expect(sim.scorer.state.jitterSeed).toBe(7);
    sim.setJitter(null);
    expect(sim.course.startGate.floorCenter).toEqual(ROBO2027.startGate.floorCenter);
    expect(sim.snapshot().courseSeed).toBeNull();
  });

  it('setParams se projeví hned a vrací platné parametry; neplatné pole se zahodí', () => {
    const { sim } = make('V4');
    const p = sim.setParams({ thrustMaxN: 0.3, ballast: { capacityMl: 200 } as never, dryMass: -5 });
    expect(p.thrustMaxN).toBe(0.3);
    expect(p.ballast.capacityMl).toBe(200);
    expect(p.ballast.holeAreaMm2).toBe(DEFAULT_SIM_PARAMS.V4.ballast.holeAreaMm2);
    expect(p.dryMass).toBe(DEFAULT_SIM_PARAMS.V4.dryMass);
    expect(sim.physics.currentParams.thrustMaxN).toBe(0.3);
  });

  it('uložené parametry z nastavení přepíšou výchozí už při vzniku', () => {
    const { sim } = make('V6', { params: { thrustMaxN: 0.5 } });
    expect(sim.currentParams.thrustMaxN).toBe(0.5);
    expect(sim.currentParams.thrusters).toHaveLength(6);
  });

  it('snapshot má tvar SimState', () => {
    const { sim, hold } = make('V6');
    hold(['w'], 500);
    const s = sim.snapshot();
    expect(s).toMatchObject({ kind: 'V6', failsafe: false, courseSeed: null, touching: null, pumping: 'off' });
    expect(s.rov.pos).toHaveLength(3);
    expect(s.rov.quat).toHaveLength(4);
    expect(s.thrust).toHaveLength(6);
    expect(s.pucks).toHaveLength(ROBO2027.plate.pucks.length);
    expect(s.pucks[0].quat).toEqual([0, 0, 0, 1]);
    expect(s.t).toBeGreaterThan(0.4);
    expect(Array.isArray(s.events)).toBe(true);
  });
});
