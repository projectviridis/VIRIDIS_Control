import { describe, expect, it } from 'vitest';
import {
  crc16,
  decodePid,
  decodeTelemetry,
  encodeCalibration,
  encodeCommand,
  encodeExtPressure,
  encodePid,
  encodePidRead,
  encodePumpMin,
  encodeTelemetry,
  FrameParser,
  mixMotors,
  PROFILES,
  type ControlAction,
  type InboundFrame,
} from './index';
import { SubmarineSimulator } from './simulator';

const V4 = PROFILES.V4;
const V6 = PROFILES.V6;
const PWM = [200, 201, 202, 203, 204, 205];

describe('crc16', () => {
  it('odpovídá CRC-16/CCITT-FALSE (kontrolní vektor "123456789" = 0x29B1)', () => {
    expect(crc16(new TextEncoder().encode('123456789'))).toBe(0x29b1);
  });
});

describe('řídicí rámec 0xBB', () => {
  it('bitové pořadí je pro V4 i V6 stejné (q=0x10 e=0x20 i=0x40 k=0x80)', () => {
    const cases: [ControlAction, number][] = [
      ['w', 0x01], ['s', 0x02], ['a', 0x04], ['d', 0x08], ['i', 0x40], ['k', 0x80],
    ];
    for (const [a, bit] of cases) {
      expect(encodeCommand(V4, [a], PWM, 100)[1]).toBe(bit);
      expect(encodeCommand(V6, [a], PWM, 100)[1]).toBe(bit);
    }
    expect(encodeCommand(V6, ['q'], PWM, 100)[1]).toBe(0x10);
    expect(encodeCommand(V6, ['e'], PWM, 100)[1]).toBe(0x20);
  });

  it('V4 neposílá q/e ani PWM motorů 3 a 4', () => {
    const f = encodeCommand(V4, ['q', 'e', 'w'], PWM, 100);
    expect(f[1]).toBe(0x01);
    expect([...f.slice(2, 8)]).toEqual([200, 201, 0, 0, 204, 205]);
  });

  it('má marker, délku 10 a XOR bajtů 1..8', () => {
    const f = encodeCommand(V6, ['w', 'i'], PWM, 150);
    expect(f.length).toBe(10);
    expect(f[0]).toBe(0xbb);
    expect(f[8]).toBe(150);
    expect(f.slice(1, 9).reduce((c, x) => c ^ x, 0)).toBe(f[9]);
  });

  it('PWM omezuje na 0–254', () => {
    const f = encodeCommand(V6, [], [999, -5, 255, 0, 0, 0], 300);
    expect([...f.slice(2, 5)]).toEqual([254, 0, 254]);
    expect(f[8]).toBe(254);
  });
});

describe('ostatní příkazy', () => {
  it('PID: big-endian ×10, XOR 1..7, round-trip', () => {
    const f = encodePid({ enabled: true, kp: 8, ki: 0.5, kd: 2 });
    expect([...f]).toEqual([0xbd, 0x01, 0x00, 80, 0x00, 5, 0x00, 20, 0x01 ^ 80 ^ 5 ^ 20]);
    expect(decodePid(f)).toMatchObject({ enabled: true, kp: 8, ki: 0.5, kd: 2 });
  });
  it('čtení PID, minimum čerpadla, kalibrace', () => {
    expect([...encodePidRead()]).toEqual([0xbe, 0x01, 0xbf]);
    expect([...encodePumpMin(20)]).toEqual([0xbf, 20, 0xbf ^ 20]);
    expect([...encodeCalibration(0x02)]).toEqual([0xbc, 0x02, 0x00, 0xbc ^ 0x02]);
  });
});

describe('telemetrie 0xAA/0x01', () => {
  it('dekóduje ručně sestavený rámec podle struktury TelemetryFrame ve firmwaru', () => {
    const raw = new Uint8Array(38);
    const v = new DataView(raw.buffer);
    raw[0] = 0xaa;
    raw[1] = 0x01;
    v.setUint16(2, 27100, true); // 271°
    v.setInt16(4, 2143, true); // 21.43 °C
    v.setUint32(6, 101325, true);
    v.setUint16(14, 62, true); // 62 ml
    raw[16] = 0x10;
    raw[17] = 0x01;
    v.setInt16(18, -3, true);
    v.setInt16(24, 12, true);
    v.setInt16(28, 981, true);
    v.setInt16(30, 420, true);
    v.setUint16(36, crc16(raw, 36), true);
    const t = decodeTelemetry(raw)!;
    expect(t).not.toBeNull();
    expect(t.headingDeg).toBe(271);
    expect(t.temperatureC).toBeCloseTo(21.43);
    expect(t.hullPressurePa).toBe(101325);
    expect(t.ballastWaterMl).toBe(62);
    expect(t.motorsActive).toBe(true);
    expect(t.bmiCalibrated).toBe(true);
    expect(t.gyroDps[0]).toBe(-3);
    expect(t.accelMps2[0]).toBeCloseTo(0.12);
    expect(t.accelMps2[2]).toBeCloseTo(9.81);
    expect(t.compassRaw[0]).toBe(420);
  });
  it('odmítne poškozené CRC', () => {
    const raw = encodeTelemetry({
      headingDeg: 10, temperatureC: 20, hullPressurePa: 1e5, ballastWaterMl: 0, motorsActive: false,
      bmiCalibrated: false, gyroDps: [0, 0, 0], accelMps2: [0, 0, 9.8], compassRaw: [0, 0, 0],
    });
    raw[5] ^= 0xff;
    expect(decodeTelemetry(raw)).toBeNull();
  });
});

describe('FrameParser', () => {
  const tele = (heading: number) =>
    encodeTelemetry({
      headingDeg: heading, temperatureC: 20, hullPressurePa: 1e5, ballastWaterMl: 0xbd, motorsActive: false,
      bmiCalibrated: true, gyroDps: [0xbd, 0, 0], accelMps2: [0, 0, 9.8], compassRaw: [0xbd, 0xbd, 0],
    });

  it('neztratí telemetrii obsahující bajt 0xBD (chyba staré aplikace)', () => {
    const p = new FrameParser();
    const frames = p.push(Uint8Array.from([...tele(1), ...tele(2), ...tele(3)]));
    expect(frames.map((f) => (f as { headingDeg: number }).headingDeg)).toEqual([1, 2, 3]);
    expect(p.stats.checksumErrors).toBe(0);
  });

  it('zvládne šum, rozdělené rámce, ext. tlak i PID odpověď', () => {
    const p = new FrameParser();
    const ext = encodeExtPressure({ sensorVoltageMv: 560, gaugePressurePa: 17_652, depthM: 1.8, sensorOk: true, tared: false });
    const stream = Uint8Array.from([
      ...new TextEncoder().encode('[INFO] ready\r\n'),
      ...tele(90),
      ...ext,
      ...encodePid({ enabled: false, kp: 80, ki: 5, kd: 20 }),
    ]);
    const out: InboundFrame[] = [];
    for (let i = 0; i < stream.length; i += 7) out.push(...p.push(stream.slice(i, i + 7)));
    expect(out.map((f) => f.type)).toEqual(['telemetry', 'extPressure', 'pid']);
    const e = out[1] as Extract<InboundFrame, { type: 'extPressure' }>;
    expect(e.depthM).toBeCloseTo(1.8);
    expect(e.sensorOk).toBe(true);
    expect(e.tared).toBe(false);
  });
});

describe('mixMotors = buildMotorMask z firmwaru', () => {
  const on = (p: typeof V6, keys: ControlAction[]) =>
    mixMotors(p, new Set(keys)).on.map((x, i) => (x ? i + 1 : 0)).filter(Boolean);
  it('W = 1+6, S = 2+5, D = 1+5, A = 2+6', () => {
    expect(on(V6, ['w'])).toEqual([1, 6]);
    expect(on(V6, ['s'])).toEqual([2, 5]);
    expect(on(V6, ['d'])).toEqual([1, 5]);
    expect(on(V6, ['a'])).toEqual([2, 6]);
    expect(on(V6, ['w', 'd'])).toEqual([1, 5]); // yaw přebíjí podélný směr jako ve firmwaru
  });
  it('Q/E jen na V6', () => {
    expect(on(V6, ['q'])).toEqual([3]);
    expect(on(V4, ['q'])).toEqual([]);
  });
});

describe('simulátor', () => {
  const run = (kind: 'V4' | 'V6', keys: ControlAction[], ms: number) => {
    const p = new FrameParser();
    const frames: InboundFrame[] = [];
    const sim = new SubmarineSimulator(kind, (b) => frames.push(...p.push(b)));
    const prof = PROFILES[kind];
    for (let t = 0; t < ms; t += 50) {
      if (t % 100 === 0) sim.write(encodeCommand(prof, keys, PWM, 200));
      sim.step(50);
    }
    return { sim, frames };
  };

  it('V4 posílá telemetrii i hloubku, V6 jen telemetrii', () => {
    expect(new Set(run('V4', [], 2000).frames.map((f) => f.type))).toEqual(new Set(['telemetry', 'extPressure']));
    expect(new Set(run('V6', [], 2000).frames.map((f) => f.type))).toEqual(new Set(['telemetry']));
  });

  it('D otáčí kurzem doprava', () => {
    const { frames } = run('V6', ['d'], 3000);
    const h = frames.filter((f) => f.type === 'telemetry').map((f) => (f as { headingDeg: number }).headingDeg);
    expect(h[h.length - 1]).toBeGreaterThan(h[0] + 20);
  });

  it('failsafe: bez příkazů se motory zastaví', () => {
    const p = new FrameParser();
    const sim = new SubmarineSimulator('V4', (b) => p.push(b));
    sim.write(encodeCommand(V4, ['w'], PWM, 200));
    sim.step(500);
    expect(sim.state.failsafe).toBe(false);
    sim.step(600);
    expect(sim.state.failsafe).toBe(true);
  });

  it('odpovídá na čtení PID výchozími hodnotami profilu a V4 ignoruje 0xBF', () => {
    const p = new FrameParser();
    const frames: InboundFrame[] = [];
    const sim = new SubmarineSimulator('V4', (b) => frames.push(...p.push(b)));
    sim.write(encodePumpMin(99));
    sim.write(encodePidRead());
    expect(frames[0]).toMatchObject({ type: 'pid', kp: 80, ki: 5, kd: 20 });
    expect(sim.debug.pumpMin).toBe(20);
  });
});
