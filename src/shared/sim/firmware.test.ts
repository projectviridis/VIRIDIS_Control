import { describe, expect, it } from 'vitest';
import { PROFILES } from '../protocol';
import { BallastController, G, getTargetAccel, type AccelSample, type PumpOutput } from './firmware';

const FLAG_I = 0x40;
const FLAG_K = 0x80;
const still: AccelSample = { x: 0, y: 0, z: G };
const withZ = (dz: number): AccelSample => ({ x: 0, y: 0, z: G + dz });

const make = (kind: 'V4' | 'V6', enabled = true) => {
  const c = new BallastController(kind, PROFILES[kind].defaultPid);
  c.setPid({ ...PROFILES[kind].defaultPid, enabled }, still);
  return c;
};

/** Spustí regulátor po dobu `seconds` s krokem `dt` a vrátí všechny výstupy. */
function run(c: BallastController, seconds: number, flags: number, limit: number, a: AccelSample, dt = 0.01): PumpOutput[] {
  const out: PumpOutput[] = [];
  for (let t = 0; t < seconds; t += dt) out.push(c.update(dt, flags, limit, a));
  return out;
}

describe('cílové zrychlení', () => {
  it('i = +0,05, k = -0,05, jinak 0', () => {
    expect(getTargetAccel(FLAG_I)).toBe(0.05);
    expect(getTargetAccel(FLAG_K)).toBe(-0.05);
    expect(getTargetAccel(FLAG_I | FLAG_K)).toBe(0);
    expect(getTargetAccel(0)).toBe(0);
  });
});

describe('V4 (ponorka_4x_v2.ino): ruční čerpadlo při vypnutém PID', () => {
  it('i = voda ven, k = voda dovnitř, obojí na limit čerpadla', () => {
    const c = make('V4', false);
    expect(c.update(0.01, FLAG_I, 150, still)).toEqual({ pwm: 150, dir: 'out' });
    expect(c.update(0.01, FLAG_K, 150, still)).toEqual({ pwm: 150, dir: 'in' });
  });
  it('limit 0, i+k nebo nic = čerpadlo stojí', () => {
    const c = make('V4', false);
    expect(c.update(0.01, FLAG_I, 0, still).pwm).toBe(0);
    expect(c.update(0.01, FLAG_I | FLAG_K, 150, still).pwm).toBe(0);
    expect(c.update(0.01, 0, 150, still).pwm).toBe(0);
  });
});

describe('V4: PID balastu', () => {
  it('zrychlení nahoru (|a| > g) → voda dovnitř, dolů → voda ven (výstup > 0 = bit 6 = ven)', () => {
    const up = run(make('V4'), 0.5, 0, 200, withZ(+0.5));
    expect(up.some((o) => o.dir === 'in' && o.pwm >= 20)).toBe(true);
    expect(up.every((o) => o.dir !== 'out')).toBe(true);
    const down = run(make('V4'), 0.5, 0, 200, withZ(-0.5));
    expect(down.some((o) => o.dir === 'out' && o.pwm >= 20)).toBe(true);
    expect(down.every((o) => o.dir !== 'in')).toBe(true);
  });

  it('používá velikost vektoru, ne jen osu Z (náklon sám PID nerozhýbe)', () => {
    const tilted: AccelSample = { x: G * Math.sin(0.5), y: 0, z: G * Math.cos(0.5) };
    expect(run(make('V4'), 0.5, 0, 200, tilted).every((o) => o.pwm === 0)).toBe(true);
  });

  it('výstup pod PUMP_PWM_MIN (20) a deadzone 0,01: čerpadlo stojí', () => {
    const o = run(make('V4'), 2, 0, 200, withZ(0.05)); // Kp·0,05 = 4 (po úvodním derivačním pulzu)
    expect(o.slice(10).every((x) => x.pwm === 0)).toBe(true);
    expect(run(make('V4'), 1, 0, 200, withZ(0.005)).every((x) => x.pwm === 0)).toBe(true);
  });

  it('PWM omezí limit čerpadla; limit 0 čerpadlo vypne', () => {
    expect(Math.max(...run(make('V4'), 0.5, 0, 30, withZ(0.5)).map((o) => o.pwm))).toBe(30);
    expect(run(make('V4'), 0.5, 0, 0, withZ(0.5)).every((o) => o.pwm === 0)).toBe(true);
  });

  it('po 5 s nepřetržitého běhu čerpadlo na okamžik vypne (PUMP_TIMEOUT_SEC)', () => {
    const o = run(make('V4'), 5.5, 0, 200, withZ(0.5));
    const firstRun = o.findIndex((x) => x.pwm > 0);
    expect(firstRun).toBeGreaterThanOrEqual(0);
    const cut = o.findIndex((x, i) => i > firstRun && x.pwm === 0);
    expect(cut).toBeGreaterThan(firstRun + 400);
  });

  it('ruční i / k má přednost i při zapnutém PID (sjednoceno s V6)', () => {
    const o = run(make('V4'), 2, FLAG_K, 200, still);
    expect(o.every((x) => x.pwm === 200 && x.dir === 'in')).toBe(true);
    expect(make('V4').update(0.01, FLAG_I, 150, still)).toEqual({ pwm: 150, dir: 'out' });
    // i + k zároveň = žádné ruční čerpání, rozhoduje PID (v klidu stojí)
    expect(run(make('V4'), 1, FLAG_I | FLAG_K, 200, still).every((x) => x.pwm === 0)).toBe(true);
  });
});

describe('V6 (ponorla_v6.ino)', () => {
  it('ruční i / k má vždy přednost před PID a jde na limit čerpadla', () => {
    const c = make('V6', true);
    expect(c.update(0.02, FLAG_I, 120, still)).toEqual({ pwm: 120, dir: 'out' });
    expect(c.update(0.02, FLAG_K, 120, still)).toEqual({ pwm: 120, dir: 'in' });
    const off = make('V6', false);
    expect(off.update(0.02, FLAG_K, 120, still)).toEqual({ pwm: 120, dir: 'in' });
  });

  it('bez ručního čerpání a s vypnutým PID čerpadlo stojí', () => {
    expect(run(make('V6', false), 1, 0, 200, withZ(0.5), 0.02).every((o) => o.pwm === 0)).toBe(true);
  });

  it('PID používá osu Z; minimum PWM (0xBF) se PŘIČÍTÁ k |výstupu|', () => {
    const c = make('V6');
    c.pumpMin = 40;
    const o = run(c, 0.5, 0, 254, withZ(-0.5), 0.02);
    const running = o.filter((x) => x.pwm > 0);
    expect(running.length).toBeGreaterThan(0);
    expect(running.every((x) => x.dir === 'out' && x.pwm >= 40)).toBe(true);
    // zrychlení nahoru → dovnitř
    expect(run(make('V6'), 0.5, 0, 254, withZ(+0.5), 0.02).some((x) => x.dir === 'in')).toBe(true);
  });

  it('klid po kalibraci: žádný výstup', () => {
    expect(run(make('V6'), 2, 0, 254, still, 0.02).every((o) => o.pwm === 0)).toBe(true);
  });
});

describe('kalibrace akcelerometru', () => {
  it('po kalibraci je nová reference tíže nulová odchylka', () => {
    for (const kind of ['V4', 'V6'] as const) {
      const c = make(kind);
      c.calibrate(withZ(0.3));
      expect(run(c, 1, 0, 254, withZ(0.3), 0.02).every((o) => o.pwm === 0)).toBe(true);
    }
  });
});
