import { describe, expect, it } from 'vitest';
import {
  buildCsv,
  CSV_COLUMNS,
  isMissionId,
  isVideoFile,
  makeMissionId,
  parseEventsNdjson,
  slugify,
  summarize,
  type MissionEvent,
} from './missions';

const tlm = (t: number, over: Partial<Extract<MissionEvent, { k: 'tlm' }>> = {}): MissionEvent => ({
  t,
  k: 'tlm',
  headingDeg: 90,
  temperatureC: 21.5,
  hullPressurePa: 101325,
  voltageV: 0,
  currentMa: 0,
  ballastWaterMl: 60,
  status: 16,
  motorsActive: false,
  calibFlags: 1,
  bmiCalibrated: true,
  gyroDps: [0, 0, 0],
  accelMps2: [0, 0, 9.81],
  compassRaw: [0, 0, 0],
  ...over,
});
const ext = (t: number, depthM: number): MissionEvent => ({ t, k: 'ext', sensorVoltageMv: 500, gaugePressurePa: 1000, depthM, sensorOk: true, tared: true });

describe('id mise a slug', () => {
  it('slug: ascii, malá písmena, pomlčky, max 40 znaků, prázdný název = mise', () => {
    expect(slugify('Přehrada 03')).toBe('prehrada-03');
    expect(slugify('  Ž l u ť o u č k ý  kůň!! ')).toBe('z-l-u-t-o-u-c-k-y-kun');
    expect(slugify('')).toBe('mise');
    expect(slugify('???')).toBe('mise');
    expect(slugify('a'.repeat(100))).toHaveLength(40);
    expect(slugify('ab-'.repeat(20)).endsWith('-')).toBe(false);
  });

  it('makeMissionId: časové razítko z místního času a slug, platné podle vzoru', () => {
    const id = makeMissionId(new Date(2026, 11, 1, 9, 5, 7), 'Přehrada 03');
    expect(id).toBe('20261201-090507-prehrada-03');
    expect(isMissionId(id)).toBe(true);
    expect(isMissionId(makeMissionId(new Date(2026, 0, 2, 3, 4, 5), ''))).toBe(true);
  });

  it('kolize v jedné vteřině: přidá se číslo a id zůstane platné i při dlouhém názvu', () => {
    const d = new Date(2026, 11, 1, 9, 5, 7);
    expect(makeMissionId(d, 'x', 1)).toBe('20261201-090507-x-2');
    const long = makeMissionId(d, 'a'.repeat(60), 11);
    expect(isMissionId(long)).toBe(true);
    expect(long.endsWith('-12')).toBe(true);
  });

  it('isMissionId odmítne cokoli mimo přesný vzor (traversal, lomítka, velká písmena, kódování)', () => {
    for (const bad of ['', '..', '../x', '20261201-090507/../x', '20261201-090507-a/b', '20261201-090507-A', '20261201-090507-a b', '20261201-090507-%2e%2e', '2026120-090507', '20261201-090507-', 'x'.repeat(80), 5, null, undefined, {}]) {
      expect(isMissionId(bad), String(bad)).toBe(false);
    }
    expect(isMissionId('20261201-090507')).toBe(true);
  });

  it('isVideoFile: jen video-N.webm', () => {
    expect(isVideoFile('video-1.webm')).toBe(true);
    for (const bad of ['video-.webm', '../video-1.webm', 'video-1.webm/', 'mission.json', 'video-1.mp4', 'video-1.webm.tmp']) expect(isVideoFile(bad), bad).toBe(false);
  });
});

describe('čtečka NDJSON', () => {
  it('přečte platné řádky a zahodí useknutý poslední', () => {
    const lines = [JSON.stringify(tlm(100)), JSON.stringify(ext(120, 1.5)), '{"t":300,"k":"tl'];
    const { events, dropped } = parseEventsNdjson(lines.join('\n'));
    expect(events.map((e) => e.k)).toEqual(['tlm', 'ext']);
    expect(dropped).toBe(1);
  });

  it('zahodí řádky s nesmyslným tvarem, i když jsou to platné JSON', () => {
    const text = ['123', 'null', '{"t":1,"k":"nope"}', '{"t":"x","k":"tlm"}', '{"t":5,"k":"cmd","flags":1,"pwm":[1,2],"pump":0,"gated":false}', JSON.stringify(ext(7, 0.2)), ''].join('\n');
    const { events, dropped } = parseEventsNdjson(text);
    expect(events).toHaveLength(1);
    expect(dropped).toBe(5);
  });

  it('prázdný soubor = žádné události', () => {
    expect(parseEventsNdjson('')).toEqual({ events: [], dropped: 0 });
  });
});

describe('souhrn mise', () => {
  const events: MissionEvent[] = [
    tlm(100, { temperatureC: 20 }),
    ext(110, 0.5),
    tlm(600, { temperatureC: 23 }),
    ext(610, 3.2),
    { t: 700, k: 'cmd', flags: 1, pwm: [1, 2, 3, 4, 5, 6], pump: 0, gated: false },
    { t: 800, k: 'cmd', flags: 0, pwm: [1, 2, 3, 4, 5, 6], pump: 0, gated: false },
    { t: 5, k: 'link', open: true, linkError: null, controlGated: false, rx: 0, crc: 0, dropped: 0, txHz: 10 },
    { t: 900, k: 'link', open: false, linkError: 'x', controlGated: false, rx: 50, crc: 4, dropped: 0, txHz: 0 },
    { t: 950, k: 'link', open: true, linkError: null, controlGated: false, rx: 60, crc: 6, dropped: 0, txHz: 10 },
  ];

  it('V4: max. hloubka, teploty, počty, výpadky linky (open → closed)', () => {
    expect(summarize('V4', events, 1000)).toEqual({
      durationMs: 1000,
      maxDepthM: 3.2,
      minTempC: 20,
      maxTempC: 23,
      tlmFrames: 2,
      extFrames: 2,
      crcErrors: 6,
      linkDrops: 1,
      cmdChanges: 2,
    });
  });

  it('V6: max. hloubka je null (hloubkoměr není osazen), bez událostí prázdný souhrn', () => {
    expect(summarize('V6', events, 1000).maxDepthM).toBeNull();
    expect(summarize('V4', [], 0)).toMatchObject({ maxDepthM: null, minTempC: null, maxTempC: null, tlmFrames: 0, linkDrops: 0 });
  });
});

describe('export CSV', () => {
  it('hlavička, tečka jako desetinný oddělovač, čárka jako oddělovač a spojení tlm + ext v čase', () => {
    const csv = buildCsv([
      ext(50, 0.4), // ext před prvním tlm: telemetrické sloupce prázdné
      tlm(500, { headingDeg: 12.345, temperatureC: 21.456, accelMps2: [0, 0, 9.81] }),
      { t: 510, k: 'cmd', flags: 1, pwm: [0, 0, 0, 0, 0, 0], pump: 0, gated: false },
      ext(520, 1.234),
    ]);
    const rows = csv.trim().split('\n');
    expect(rows[0]).toBe(CSV_COLUMNS.join(','));
    expect(rows).toHaveLength(4); // hlavička + ext + tlm + ext (cmd se nevypisuje)
    const col = (row: string, name: (typeof CSV_COLUMNS)[number]) => row.split(',')[CSV_COLUMNS.indexOf(name)];
    expect(col(rows[1], 'source')).toBe('ext');
    expect(col(rows[1], 'heading_deg')).toBe('');
    expect(col(rows[1], 'depth_m')).toBe('0.4');
    expect(col(rows[2], 'source')).toBe('tlm');
    expect(col(rows[2], 'heading_deg')).toBe('12.35');
    expect(col(rows[2], 'depth_m')).toBe('0.4'); // držená hodnota z posledního ext
    expect(col(rows[3], 'depth_m')).toBe('1.23');
    expect(col(rows[3], 'temp_c')).toBe('21.46');
    expect(col(rows[2], 'pitch_deg')).toBe('0');
    expect(rows.every((r) => r.split(',').length === CSV_COLUMNS.length)).toBe(true);
  });

  it('V6 bez ext: sloupce hloubky jsou prázdné', () => {
    const rows = buildCsv([tlm(500)]).trim().split('\n');
    expect(rows[1].split(',')[CSV_COLUMNS.indexOf('depth_m')]).toBe('');
  });
});
