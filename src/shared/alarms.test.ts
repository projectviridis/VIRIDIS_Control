import { describe, expect, it } from 'vitest';
import { computeAlarms, telemetryAgeLevel, type AlarmInput } from './alarms';
import { translate } from './i18n';
import { PROFILES } from './protocol';

const base = (over: Partial<AlarmInput> = {}): AlarmInput => ({
  profile: PROFILES.V4,
  linkOpen: true,
  linkError: null,
  telemetryAgeMs: 400,
  crcErrorRate: 0,
  crcSamples: 20,
  pumpRunMs: 0,
  ext: { sensorOk: true, tared: true },
  telemetry: { bmiCalibrated: true },
  blurWithKeys: false,
  ...over,
});

const ids = (i: AlarmInput) => computeAlarms(i).map((a) => a.id);

describe('alarmy (DOCS/04 kap. 5)', () => {
  it('záznam mise se zastavil = varování s textem chyby', () => {
    expect(ids(base())).not.toContain('recording');
    expect(ids(base({ recordingError: null }))).not.toContain('recording');
    expect(computeAlarms(base({ recordingError: 'ENOSPC' }))).toEqual([
      { id: 'recording', level: 'warn', title: 'alarm.recording.title', detail: { raw: 'ENOSPC' } },
    ]);
  });

  it('když je vše v pořádku, žádný alarm (dark cockpit)', () => {
    expect(computeAlarms(base())).toEqual([]);
  });

  it('telemetrie: > 1,5 s varování, > 3 s alarm', () => {
    expect(computeAlarms(base({ telemetryAgeMs: 1400 }))).toEqual([]);
    expect(computeAlarms(base({ telemetryAgeMs: 1600 }))[0]).toMatchObject({ id: 'telemetry', level: 'warn' });
    expect(computeAlarms(base({ telemetryAgeMs: 3100 }))[0]).toMatchObject({ id: 'telemetry', level: 'alarm' });
  });

  it('zavřený port nebo chyba zápisu = příkazy se neposílají (alarm)', () => {
    expect(computeAlarms(base({ linkOpen: false }))[0]).toMatchObject({ id: 'tx', level: 'alarm' });
    expect(computeAlarms(base({ linkError: 'EIO' }))[0]).toMatchObject({ id: 'tx', detail: { raw: 'EIO' } });
    expect(computeAlarms(base({ linkOpen: false }))[0]).toMatchObject({ title: 'alarm.tx.title', detail: { key: 'err.portClosed' } });
  });

  it('texty alarmů jsou klíče překladu s parametry, ne hotové věty', () => {
    expect(computeAlarms(base({ telemetryAgeMs: 3100 }))[0]).toMatchObject({
      title: 'alarm.telemetryLost.title',
      detail: { key: 'alarm.telemetryLost.detail', params: { seconds: 3.1 } },
    });
    expect(computeAlarms(base({ crcErrorRate: 0.34, crcSamples: 20 }))[0]).toMatchObject({
      detail: { key: 'alarm.crc.detail', params: { percent: 34 } },
    });
    // každý klíč existuje v obou slovnících
    const all = computeAlarms(
      base({ linkOpen: false, telemetryAgeMs: 3100, blurWithKeys: true, ext: { sensorOk: false, tared: false }, crcErrorRate: 1, pumpRunMs: 5000, telemetry: { bmiCalibrated: false } }),
    );
    for (const lang of ['cs', 'en'] as const) {
      for (const a of all) {
        expect(translate(lang, a.title)).not.toBe('');
        if (a.detail && 'key' in a.detail) expect(translate(lang, a.detail.key, a.detail.params)).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it('CRC: > 20 % rámců, ale jen při dostatku vzorků', () => {
    expect(ids(base({ crcErrorRate: 0.3, crcSamples: 20 }))).toContain('crc');
    expect(ids(base({ crcErrorRate: 0.2, crcSamples: 20 }))).not.toContain('crc');
    expect(ids(base({ crcErrorRate: 1, crcSamples: 2 }))).not.toContain('crc');
  });

  it('čerpadlo: varování po 4 s', () => {
    expect(ids(base({ pumpRunMs: 3900 }))).not.toContain('pump');
    expect(ids(base({ pumpRunMs: 4100 }))).toContain('pump');
  });

  it('hloubkoměr: chyba senzoru alarm, nevynulováno varování, jen V4', () => {
    expect(computeAlarms(base({ ext: { sensorOk: false, tared: true } }))[0]).toMatchObject({ id: 'depth-sensor', level: 'alarm' });
    expect(computeAlarms(base({ ext: { sensorOk: true, tared: false } }))[0]).toMatchObject({ id: 'depth-tare', level: 'warn' });
    expect(ids(base({ profile: PROFILES.V6, ext: { sensorOk: false, tared: false } }))).toEqual([]);
  });

  it('BMI160 nezkalibrován je varování; bez telemetrie se nehlásí', () => {
    expect(ids(base({ telemetry: { bmiCalibrated: false } }))).toEqual(['bmi']);
    expect(ids(base({ telemetry: null }))).toEqual([]);
  });

  it('blur s klávesami je alarm', () => {
    expect(computeAlarms(base({ blurWithKeys: true }))[0]).toMatchObject({ id: 'blur', level: 'alarm' });
  });

  it('řadí alarmy před varování', () => {
    const out = computeAlarms(base({ telemetry: { bmiCalibrated: false }, telemetryAgeMs: 4000 }));
    expect(out.map((a) => a.level)).toEqual(['alarm', 'warn']);
  });

  it('úroveň stáří telemetrie pro stavový řádek', () => {
    expect(telemetryAgeLevel(500)).toBe('ok');
    expect(telemetryAgeLevel(2000)).toBe('warn');
    expect(telemetryAgeLevel(3500)).toBe('alarm');
  });
});
