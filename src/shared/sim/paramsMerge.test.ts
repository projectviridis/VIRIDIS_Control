import { describe, expect, it } from 'vitest';
import { DEFAULT_SIM_PARAMS } from './params';
import { mergeOverrides, mergeSimParams, sanitizeSimParams } from './paramsMerge';

describe('sanitizeSimParams', () => {
  it('propustí platná pole a zahodí neznámá', () => {
    const out = sanitizeSimParams({ dryMass: 2.5, thrustMaxN: 0.2, cgOffset: [0, -0.01, 0], nonsense: 1 });
    expect(out).toEqual({ dryMass: 2.5, thrustMaxN: 0.2, cgOffset: [0, -0.01, 0] });
  });

  it('nekonečno, NaN, řetězce a hodnoty mimo rozsah zahodí (neořezává)', () => {
    expect(
      sanitizeSimParams({ dryMass: Infinity, displacedVolume: NaN, thrustMaxN: '0.2', pumpMlPerMin: 1e6, thrustDeadband: -0.1, currentMps: 5 }),
    ).toEqual({});
  });

  it('Vec3 musí mít délku 3 a platné prvky', () => {
    expect(sanitizeSimParams({ envelope: [0.14, 0.12] })).toEqual({});
    expect(sanitizeSimParams({ envelope: [0.14, 0.12, 0.195, 1] })).toEqual({});
    expect(sanitizeSimParams({ envelope: [0.14, NaN, 0.195] })).toEqual({});
    expect(sanitizeSimParams({ dragCd: [1, 1, 1] })).toEqual({ dragCd: [1, 1, 1] });
    expect(sanitizeSimParams({ cgOffset: [0, 5, 0] })).toEqual({});
  });

  it('balast po polích: neplatné pole se zahodí, platné zůstane', () => {
    expect(sanitizeSimParams({ ballast: { capacityMl: 200, holeAreaMm2: -1, gapM: 0.004 } })).toEqual({ ballast: { capacityMl: 200 } });
    expect(sanitizeSimParams({ ballast: { capacityMl: -3 } })).toEqual({});
    expect(sanitizeSimParams({ ballast: 5 })).toEqual({});
  });

  it('trysky: celé pole je platné, nebo se zahodí; směr se normalizuje', () => {
    const good = [
      { motor: 1, pos: [0, 0, 0.04], dir: [0, 0, -2] },
      { motor: 6, pos: [0.03, 0, 0.04], dir: [0, 0, -1] },
    ];
    expect(sanitizeSimParams({ thrusters: good }).thrusters).toEqual([
      { motor: 1, pos: [0, 0, 0.04], dir: [0, 0, -1] },
      { motor: 6, pos: [0.03, 0, 0.04], dir: [0, 0, -1] },
    ]);
    expect(sanitizeSimParams({ thrusters: [] })).toEqual({});
    expect(sanitizeSimParams({ thrusters: [{ motor: 7, pos: [0, 0, 0], dir: [0, 0, 1] }] })).toEqual({});
    expect(sanitizeSimParams({ thrusters: [{ motor: 1, pos: [0, 0], dir: [0, 0, 1] }] })).toEqual({});
    expect(sanitizeSimParams({ thrusters: [{ motor: 1, pos: [0, 0, 0], dir: [0, 0, 0] }] })).toEqual({});
    expect(sanitizeSimParams({ thrusters: [good[0], good[0]] })).toEqual({});
    expect(sanitizeSimParams({ thrusters: [good[0], 'x'] })).toEqual({});
    expect(sanitizeSimParams({ thrusters: 'x' })).toEqual({});
  });

  it('nevalidní vstup (null, pole, řetězec) = prázdná změna', () => {
    expect(sanitizeSimParams(null)).toEqual({});
    expect(sanitizeSimParams([])).toEqual({});
    expect(sanitizeSimParams('x')).toEqual({});
  });
});

describe('mergeSimParams / mergeOverrides', () => {
  it('změny přepíšou výchozí hodnoty a vstup se nemění', () => {
    const base = structuredClone(DEFAULT_SIM_PARAMS.V4);
    const out = mergeSimParams(base, { dryMass: 2.4, ballast: { capacityMl: 180 } as never });
    expect(out.dryMass).toBe(2.4);
    expect(out.ballast).toEqual({ ...base.ballast, capacityMl: 180 });
    expect(base).toEqual(DEFAULT_SIM_PARAMS.V4);
    expect(out.thrusters).not.toBe(base.thrusters);
  });

  it('mergeOverrides slučuje balast po polích a čistí oba vstupy', () => {
    const out = mergeOverrides({ dryMass: 2.1, ballast: { capacityMl: 100 } as never }, { dryMass: -4, ballast: { holeAreaMm2: 3 } as never, thrustMaxN: 0.3 });
    expect(out).toEqual({ dryMass: 2.1, thrustMaxN: 0.3, ballast: { capacityMl: 100, holeAreaMm2: 3 } });
  });
});
