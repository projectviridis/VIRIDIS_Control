import { describe, expect, it } from 'vitest';
import { PROFILES, FLAG_BITS } from './protocol';
import type { CmdEvent, EvtEvent, MissionEvent, TlmEvent } from './missions';
import type { SimEvent } from './sim/types';
import {
  alarmsAt,
  alarmTimeline,
  buildIndex,
  cmdDrive,
  downsampleMinMax,
  firstIndexAtOrAfter,
  laneSegments,
  lastIndexAtOrBefore,
  seriesOf,
  simEvents,
  simTrack,
  stateAt,
  valueAt,
  videoSegmentAt,
} from './replay';

const tlm = (t: number, over: Partial<TlmEvent> = {}): TlmEvent => ({
  t,
  k: 'tlm',
  headingDeg: 10,
  temperatureC: 21,
  hullPressurePa: 101325,
  voltageV: 0,
  currentMa: 0,
  ballastWaterMl: 60,
  status: 0,
  motorsActive: false,
  calibFlags: 1,
  bmiCalibrated: true,
  gyroDps: [0, 0, 0],
  accelMps2: [0, 0, 9.81],
  compassRaw: [0, 0, 0],
  ...over,
});
const cmd = (t: number, flags: number, pwm = 200, pump = 0, gated = false): CmdEvent => ({
  t,
  k: 'cmd',
  flags,
  pwm: [pwm, pwm, 0, 0, pwm, pwm],
  pump,
  gated,
});
const evt = (t: number, name: EvtEvent['name'], extra: Partial<EvtEvent> = {}): EvtEvent => ({ t, k: 'evt', name, ...extra });

describe('půlení intervalu', () => {
  const a = [{ t: 10 }, { t: 20 }, { t: 20 }, { t: 40 }];
  it('lastIndexAtOrBefore / firstIndexAtOrAfter', () => {
    expect(lastIndexAtOrBefore(a, 5)).toBe(-1);
    expect(lastIndexAtOrBefore(a, 10)).toBe(0);
    expect(lastIndexAtOrBefore(a, 25)).toBe(2);
    expect(lastIndexAtOrBefore(a, 1000)).toBe(3);
    expect(lastIndexAtOrBefore([], 5)).toBe(-1);
    expect(firstIndexAtOrAfter(a, 5)).toBe(0);
    expect(firstIndexAtOrAfter(a, 20)).toBe(1);
    expect(firstIndexAtOrAfter(a, 41)).toBe(4);
  });
});

describe('stateAt', () => {
  const events: MissionEvent[] = [
    tlm(500, { headingDeg: 100 }),
    { t: 510, k: 'ext', sensorVoltageMv: 0, gaugePressurePa: 0, depthM: 1.5, sensorOk: true, tared: true },
    tlm(1000, { headingDeg: 110, accelMps2: [0, 0, 9.81] }),
    cmd(300, FLAG_BITS.w),
    cmd(900, 0),
  ];
  const idx = buildIndex('V4', events, 2000);

  it('vrací poslední záznam každého typu v čase t (nebo null před prvním)', () => {
    const s0 = stateAt(idx, 100);
    expect(s0.tlm).toBeNull();
    expect(s0.ext).toBeNull();
    expect(s0.cmd).toBeNull();
    expect(s0.attitude).toBeNull();

    const s1 = stateAt(idx, 700);
    expect(s1.tlm?.headingDeg).toBe(100);
    expect(s1.ext?.depthM).toBe(1.5);
    expect(s1.cmd?.flags).toBe(FLAG_BITS.w);
    expect(stateAt(idx, 1000).tlm?.headingDeg).toBe(110); // přesně na hraně patří záznam do stavu
    expect(stateAt(idx, 1999).cmd?.flags).toBe(0);
  });

  it('stáří telemetrie: před první telemetrií od začátku mise, pak od posledního rámce', () => {
    expect(stateAt(idx, 400).telemetryAgeMs).toBe(400);
    expect(stateAt(idx, 800).telemetryAgeMs).toBe(300);
  });

  it('náklon z akcelerometru', () => {
    const idx2 = buildIndex('V4', [tlm(0, { accelMps2: [0, 9.81 * Math.sin(0.2), 9.81 * Math.cos(0.2)] })]);
    expect(stateAt(idx2, 10).attitude!.rollDeg).toBeCloseTo((0.2 * 180) / Math.PI, 3);
  });

  it('události neseřazené v souboru se seřadí; délka = max(zadaná, poslední událost)', () => {
    const shuffled = buildIndex('V4', [cmd(900, 0), cmd(300, FLAG_BITS.w)], 100);
    expect(shuffled.cmd.map((c) => c.t)).toEqual([300, 900]);
    expect(shuffled.durationMs).toBe(900);
  });
});

describe('příkaz → intenzity motorů', () => {
  const v4 = PROFILES.V4;
  const v6 = PROFILES.V6;

  it('stejné míchání jako živé dvojče: W = motory 1 + 6, intenzita podle PWM', () => {
    const d = cmdDrive(v4, { flags: FLAG_BITS.w, pwm: [254, 0, 0, 0, 0, 127] });
    expect(d.intensity).toEqual([1, 0, 0, 0, 0, 0.5]);
    expect(d.pump).toBe('off');
  });

  it('otáčení a vzad: D = 1 + 5, S = 2 + 5; čerpadlo i = ven, k = dovnitř, obě = vypnuto', () => {
    expect(cmdDrive(v4, { flags: FLAG_BITS.d, pwm: [200, 200, 0, 0, 200, 200] }).intensity.map(Boolean)).toEqual([true, false, false, false, true, false]);
    expect(cmdDrive(v4, { flags: FLAG_BITS.s, pwm: [200, 200, 0, 0, 200, 200] }).intensity.map(Boolean)).toEqual([false, true, false, false, true, false]);
    expect(cmdDrive(v4, { flags: FLAG_BITS.i, pwm: [0, 0, 0, 0, 0, 0] }).pump).toBe('out');
    expect(cmdDrive(v4, { flags: FLAG_BITS.k, pwm: [0, 0, 0, 0, 0, 0] }).pump).toBe('in');
    expect(cmdDrive(v4, { flags: FLAG_BITS.k | FLAG_BITS.i, pwm: [0, 0, 0, 0, 0, 0] }).pump).toBe('off');
  });

  it('Q a E jen u V6 (V4 je ignoruje), žádný příkaz = klid', () => {
    const pwm = [200, 200, 200, 200, 200, 200];
    expect(cmdDrive(v4, { flags: FLAG_BITS.q, pwm }).intensity[2]).toBe(0);
    expect(cmdDrive(v6, { flags: FLAG_BITS.q, pwm }).intensity[2]).toBeGreaterThan(0);
    expect(cmdDrive(v6, { flags: FLAG_BITS.e, pwm }).intensity[3]).toBeGreaterThan(0);
    expect(cmdDrive(v4, null)).toEqual({ intensity: [0, 0, 0, 0, 0, 0], pump: 'off' });
  });
});

describe('stopy trysek', () => {
  it('spojí souvislé úseky se stejným výkonem, rozdělí při změně PWM a vynechá klid', () => {
    const idx = buildIndex('V4', [cmd(100, FLAG_BITS.w, 200), cmd(200, FLAG_BITS.w | FLAG_BITS.a, 200), cmd(300, 0), cmd(400, FLAG_BITS.w, 100), cmd(500, FLAG_BITS.k, 200, 150)], 600);
    const lanes = laneSegments(idx);
    expect(lanes.motors.map((m) => m.motor)).toEqual([1, 2, 5, 6]);
    const m1 = lanes.motors.find((m) => m.motor === 1)!;
    // W: motory 1 + 6; W + A: A převáží otáčení (motory 2 + 6 místo 1 + 5)
    expect(m1.segments).toEqual([{ t0: 100, t1: 200, level: 0.787 }, { t0: 400, t1: 500, level: 0.394 }]);
    const m6 = lanes.motors.find((m) => m.motor === 6)!;
    expect(m6.segments[0]).toEqual({ t0: 100, t1: 300, level: 0.787 }); // 100–200 W, 200–300 W+A: stále běží, úseky se spojí
    expect(lanes.pump).toEqual([{ t0: 500, t1: 600, level: 0.591, dir: 'in' }]);
  });
});

describe('alarmy z minulosti (stejná funkce jako živý HUD)', () => {
  it('alarmsAt: ztráta telemetrie po 3 s, nevynulovaná hloubka a nezkalibrované BMI jako varování', () => {
    const idx = buildIndex('V4', [
      tlm(500, { bmiCalibrated: false }),
      { t: 510, k: 'ext', sensorVoltageMv: 0, gaugePressurePa: 0, depthM: 0, sensorOk: true, tared: false },
    ], 10_000);
    const at1s = alarmsAt(idx, 1000).map((a) => `${a.id}:${a.level}`);
    expect(at1s).toEqual(expect.arrayContaining(['depth-tare:warn', 'bmi:warn']));
    expect(at1s.some((a) => a.startsWith('telemetry'))).toBe(false);
    expect(alarmsAt(idx, 2200).find((a) => a.id === 'telemetry')).toMatchObject({ level: 'warn' }); // 1,7 s
    expect(alarmsAt(idx, 4000).find((a) => a.id === 'telemetry')).toMatchObject({ level: 'alarm' }); // 3,5 s
  });

  it('alarmTimeline: telemetrie warn → alarm → po novém rámci konec; úseky se slučují', () => {
    const idx = buildIndex('V6', [tlm(0), tlm(6000)], 8000);
    const tl = alarmTimeline(idx, 250).filter((a) => a.id === 'telemetry');
    expect(tl).toHaveLength(3); // warn, alarm, a po nové telemetrii znovu warn od 7750
    expect(tl[0]).toMatchObject({ level: 'warn', title: 'alarm.telemetryDelayed.title', startT: 1750 });
    expect(tl[1]).toMatchObject({ level: 'alarm', startT: 3250, endT: 6000 - 250 });
    // po 6000 je telemetrie zase čerstvá, další alarm už není
    expect(alarmTimeline(idx).filter((a) => a.id === 'telemetry' && a.startT > 6000).length).toBe(1); // znovu warn od 7750
  });

  it('čerpadlo běží > 4 s = varování, dokud se nepustí klávesa', () => {
    const idx = buildIndex('V6', [tlm(0), cmd(1000, FLAG_BITS.i, 0, 200), cmd(9000, 0)], 9500);
    expect(alarmsAt(idx, 4500).some((a) => a.id === 'pump')).toBe(false);
    expect(alarmsAt(idx, 5500).find((a) => a.id === 'pump')).toMatchObject({ level: 'warn' });
    expect(alarmsAt(idx, 9200).some((a) => a.id === 'pump')).toBe(false);
  });

  it('ztráta fokusu se stisknutými klávesami: alarm 5 s; bez kláves nic', () => {
    const withKeys = buildIndex('V6', [tlm(0), tlm(3000), tlm(6000), cmd(500, FLAG_BITS.w), evt(2000, 'focusLost'), cmd(2050, 0, 200, 0, true)], 7000);
    expect(alarmsAt(withKeys, 1999).some((a) => a.id === 'blur')).toBe(false);
    expect(alarmsAt(withKeys, 2500).some((a) => a.id === 'blur')).toBe(true);
    expect(alarmsAt(withKeys, 7000).some((a) => a.id === 'blur')).toBe(false);
    const noKeys = buildIndex('V6', [tlm(0), cmd(500, 0), evt(2000, 'focusLost')], 3000);
    expect(alarmsAt(noKeys, 2500).some((a) => a.id === 'blur')).toBe(false);
  });

  it('linka: zavřený port = alarm tx s textem chyby; CRC podíl z čítačů ve 10s okně', () => {
    const link = (t: number, open: boolean, linkError: string | null, rx: number, crc: number): MissionEvent => ({ t, k: 'link', open, linkError, controlGated: false, rx, crc, dropped: 0, txHz: 10 });
    const idx = buildIndex('V6', [tlm(0), tlm(5000), tlm(10000), link(0, true, null, 0, 0), link(5000, true, null, 50, 25), link(10000, false, 'COM5 lost', 100, 60)], 11_000);
    expect(alarmsAt(idx, 7000).find((a) => a.id === 'crc')).toMatchObject({ level: 'warn' });
    expect(alarmsAt(idx, 10_500).find((a) => a.id === 'tx')).toMatchObject({ level: 'alarm', detail: { raw: 'COM5 lost' } });
    expect(alarmsAt(idx, 1000).some((a) => a.id === 'crc')).toBe(false);
  });
});

describe('série a zhušťování', () => {
  it('seriesOf: hloubka z ext, kurz a teplota z tlm; opakované volání vrací tutéž řadu', () => {
    const idx = buildIndex('V4', [tlm(100, { headingDeg: 5, temperatureC: 20 }), tlm(200, { headingDeg: 6 }), { t: 150, k: 'ext', sensorVoltageMv: 0, gaugePressurePa: 0, depthM: 2, sensorOk: true, tared: true }]);
    expect(seriesOf(idx, 'heading')).toEqual({ t: [100, 200], v: [5, 6] });
    expect(seriesOf(idx, 'depth')).toEqual({ t: [150], v: [2] });
    expect(seriesOf(idx, 'heading')).toBe(seriesOf(idx, 'heading'));
    expect(seriesOf(idx, 'hullKpa').v[0]).toBeCloseTo(101.325);
  });

  it('valueAt: poslední hodnota řady v čase', () => {
    const s = { t: [10, 20, 30], v: [1, 2, 3] };
    expect(valueAt(s, 5)).toBeNull();
    expect(valueAt(s, 20)).toBe(2);
    expect(valueAt(s, 99)).toBe(3);
  });

  it('downsampleMinMax: krátká řada beze změny, dlouhá se zhustí a zachová špičky', () => {
    const short = { t: [0, 1, 2], v: [1, 2, 3] };
    expect(downsampleMinMax(short, 0, 2, 100)).toBe(short);

    const n = 36_000; // hodina při 10 Hz
    const t: number[] = [];
    const v: number[] = [];
    for (let i = 0; i < n; i++) {
      t.push(i * 100);
      v.push(Math.sin(i / 500) * 10);
    }
    v[12_345] = 99; // špička
    v[30_001] = -99; // propad
    const out = downsampleMinMax({ t, v }, 0, n * 100, 800);
    expect(out.t.length).toBeLessThanOrEqual(800 * 4);
    expect(out.t.length).toBeLessThan(n / 5);
    expect(Math.max(...out.v)).toBe(99);
    expect(Math.min(...out.v)).toBe(-99);
    // zůstává seřazeno v čase
    for (let i = 1; i < out.t.length; i++) expect(out.t[i]).toBeGreaterThanOrEqual(out.t[i - 1]);
    expect(out.t[0]).toBe(0);
    expect(out.t.at(-1)).toBe((n - 1) * 100);
  });
});

describe('video segmenty', () => {
  const segs = [
    { file: 'video-1.webm', startT: 1000, endT: 5000 },
    { file: 'video-2.webm', startT: 8000, endT: null },
  ];
  it('segment pokrývající čas; nedokončený se tahá do konce mise', () => {
    expect(videoSegmentAt(segs, 500, 20_000)).toBeNull();
    expect(videoSegmentAt(segs, 1000, 20_000)?.file).toBe('video-1.webm');
    expect(videoSegmentAt(segs, 5000, 20_000)).toBeNull();
    expect(videoSegmentAt(segs, 6000, 20_000)).toBeNull();
    expect(videoSegmentAt(segs, 19_999, 20_000)?.file).toBe('video-2.webm');
    expect(videoSegmentAt(segs, 20_000, 20_000)).toBeNull();
  });
});

describe('simulátor: stopa a události trati', () => {
  const pose = (t: number, x: number): MissionEvent => ({
    t,
    k: 'sim',
    pos: [x, -1.6, 4],
    quat: [0, 0, 0, 1],
    ballastMl: 50,
    phase: 'running',
    elapsedS: t / 1000,
    score: 9.2,
    contacts: 0,
    courseSeed: null,
  });
  const simEvt = (t: number, ev: SimEvent): MissionEvent => ({ t, k: 'simEvt', ev });

  it('simTrack vrátí jen záznamy sim seřazené podle času', () => {
    const track = simTrack([pose(300, 3), tlm(50), pose(100, 1), pose(200, 2), evt(10, 'connect')]);
    expect(track.map((p) => p.t)).toEqual([100, 200, 300]);
    expect(track.map((p) => p.pos[0])).toEqual([1, 2, 3]);
    expect(track[0]).toEqual({ t: 100, pos: [1, -1.6, 4], quat: [0, 0, 0, 1] });
    expect(simTrack([tlm(1)])).toEqual([]);
  });

  it('simEvents vrátí události trati seřazené podle času mise', () => {
    const out = simEvents([
      simEvt(900, { t: 9, type: 'progress', item: 'tunnel' }),
      pose(100, 1),
      simEvt(400, { t: 4, type: 'contact', owner: 'slalom' }),
      simEvt(100, { t: 1, type: 'run', phase: 'running' }),
    ]);
    expect(out.map((e) => e.t)).toEqual([100, 400, 900]);
    expect(out[1].ev).toEqual({ t: 4, type: 'contact', owner: 'slalom' });
    expect(simEvents([pose(1, 0)])).toEqual([]);
  });

  it('buildIndex záznamy simulátoru ignoruje, ale započítá je do délky mise', () => {
    const idx = buildIndex('V4', [tlm(100), pose(5000, 1)]);
    expect(idx.durationMs).toBe(5000);
    expect(idx.tlm).toHaveLength(1);
  });
});
