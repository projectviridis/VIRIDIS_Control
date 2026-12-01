import { describe, expect, it } from 'vitest';
import { assignNode, clampSendRate, DEFAULT_SETTINGS, mergeSettings, resolveNodeMap } from './settings';

describe('mergeSettings', () => {
  it('prázdný nebo neplatný vstup dá výchozí nastavení', () => {
    expect(mergeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings('x')).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings([])).toEqual(DEFAULT_SETTINGS);
  });

  it('neúplné nastavení se doplní výchozími hodnotami', () => {
    const s = mergeSettings({ pumpLimit: 123, bindings: { w: 'ArrowUp' } });
    expect(s.pumpLimit).toBe(123);
    expect(s.bindings.w).toBe('arrowup');
    expect(s.bindings.s).toBe('s');
    expect(s.motorPwm).toEqual([200, 200, 200, 200, 200, 200]);
  });

  it('hodnoty mimo rozsah se ořežou, špatné typy nahradí výchozími', () => {
    const s = mergeSettings({ pumpLimit: 999, pumpMin: -5, motorPwm: [300, 'x', -1], sendRateHz: 500, lastBaud: 'abc', lastKind: 'V9' });
    expect(s.pumpLimit).toBe(254);
    expect(s.pumpMin).toBe(0);
    expect(s.motorPwm).toEqual([254, 200, 0, 200, 200, 200]);
    expect(s.sendRateHz).toBe(10);
    expect(s.lastBaud).toBe(9600);
    expect(s.lastKind).toBe('V4');
  });

  it('jazyk: platná hodnota projde, neplatná dá výchozí češtinu', () => {
    expect(DEFAULT_SETTINGS.language).toBe('cs');
    expect(mergeSettings({ language: 'en' }).language).toBe('en');
    expect(mergeSettings({ language: 'cs' }).language).toBe('cs');
    expect(mergeSettings({ language: 'de' }).language).toBe('cs');
    expect(mergeSettings({ language: 5 }).language).toBe('cs');
    expect(mergeSettings({}).language).toBe('cs');
  });

  it('přemapování uzlů přežije načtení, nesmyslné uzly se zahodí', () => {
    const s = mergeSettings({ nodeOverrides: { V6: { '1': 'thruster_3', '2': '../evil path', '9': 'thruster_1' }, V4: 'x' } });
    expect(s.nodeOverrides).toEqual({ V6: { 1: 'thruster_3' } });
  });

  it('frekvence odesílání se drží v rozsahu profilu', () => {
    expect(clampSendRate('V4', 1)).toBe(3);
    expect(clampSendRate('V4', 50)).toBe(10);
    expect(clampSendRate('V6', 1)).toBe(2);
    expect(mergeSettings({ lastKind: 'V6', sendRateHz: 2 }).sendRateHz).toBe(2);
  });
});

describe('přiřazení motor a uzel', () => {
  it('výchozí a přepsané hodnoty se slučují', () => {
    expect(resolveNodeMap('V4', {})).toEqual({ 1: 'thruster_1', 2: 'thruster_2', 5: 'thruster_4', 6: 'thruster_3' });
    expect(resolveNodeMap('V4', { V4: { 1: 'thruster_4' } })[1]).toBe('thruster_4');
  });

  it('přiřazení uzlu, který už patří jinému motoru, motory prohodí', () => {
    const o = assignNode('V4', {}, 1, 'thruster_4'); // thruster_4 patřil motoru 5
    const map = resolveNodeMap('V4', o);
    expect(map[1]).toBe('thruster_4');
    expect(map[5]).toBe('thruster_1');
    expect(new Set(Object.values(map)).size).toBe(4);
  });
});

describe('simParams (fyzika simulátoru)', () => {
  it('výchozí nastavení nemá žádné změny fyziky', () => {
    expect(DEFAULT_SETTINGS.simParams).toEqual({});
    expect(mergeSettings({}).simParams).toEqual({});
  });

  it('platné změny zůstanou, neplatná pole se zahodí', () => {
    const s = mergeSettings({
      simParams: {
        V4: { dryMass: 2.2, thrustMaxN: Infinity, cgOffset: [0, -0.01, 0], envelope: [0.1, 0.1], ballast: { capacityMl: 160, holeAreaMm2: -1 }, junk: 1 },
        V6: { thrusters: [{ motor: 1, pos: [0, 0, 0.04], dir: [0, 0, -1] }] },
        V9: { dryMass: 3 },
      },
    });
    expect(s.simParams.V4).toEqual({ dryMass: 2.2, cgOffset: [0, -0.01, 0], ballast: { capacityMl: 160 } });
    expect(s.simParams.V6?.thrusters).toHaveLength(1);
    expect(Object.keys(s.simParams)).toEqual(['V4', 'V6']);
  });

  it('úplně neplatné sady se zahodí celé a nepoškozují zbytek nastavení', () => {
    const s = mergeSettings({ pumpLimit: 77, simParams: { V4: { dryMass: 'těžká', thrusters: [{ motor: 9 }] }, V6: 5 } });
    expect(s.simParams).toEqual({});
    expect(s.pumpLimit).toBe(77);
    expect(mergeSettings({ simParams: 'x' }).simParams).toEqual({});
    expect(mergeSettings({ simParams: [] }).simParams).toEqual({});
  });

  it('nastavení po uložení a znovu načtení (merge je idempotentní)', () => {
    const once = mergeSettings({ simParams: { V4: { thrustMaxN: 0.2, ballast: { holeAreaMm2: 3 } } } });
    expect(mergeSettings(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });
});
