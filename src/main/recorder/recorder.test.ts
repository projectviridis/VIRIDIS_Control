import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSED_LINK_STATUS, type LinkStatus, type RecordingStatus } from '../../shared/ipc';
import { decodeTelemetry, encodeExtPressure, encodeTelemetry } from '../../shared/protocol';
import { resolveNodeMap } from '../../shared/settings';
import { frameToEvent, parseEventsNdjson } from '../../shared/missions';
import type { RunState, SimEvent, SimState } from '../../shared/sim/types';
import { LINK_LOG_PERIOD_MS, MissionRecorder, SIM_POSE_PERIOD_MS } from './MissionRecorder';
import { deleteMission, listMissions, loadMission, missionDir } from './missionStore';

let root: string;
let clock: number;
const T0 = Date.UTC(2026, 11, 1, 9, 30, 0);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'viridis-missions-'));
  clock = T0;
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const statusOf = (over: Partial<LinkStatus> = {}): LinkStatus => ({
  ...CLOSED_LINK_STATUS,
  open: true,
  simulated: true,
  kind: 'V4',
  port: 'Simulátor',
  sendRateHz: 10,
  txHz: 10,
  ...over,
});

function start(over: Partial<Parameters<typeof MissionRecorder.start>[0]> = {}, onStatus: (s: RecordingStatus) => void = () => undefined) {
  return MissionRecorder.start({
    root,
    name: 'Přehrada 03',
    kind: 'V4',
    simulated: true,
    port: null,
    baud: null,
    appVersion: '0.1.0',
    settings: { motorPwm: [200, 200, 200, 200, 200, 200], pumpLimit: 150, sendRateHz: 10, nodeMap: resolveNodeMap('V4', {}) },
    onStatus,
    now: () => clock,
    ...over,
  });
}

const telemetry = () =>
  decodeTelemetry(
    encodeTelemetry({
      headingDeg: 45,
      temperatureC: 21.5,
      hullPressurePa: 101325,
      ballastWaterMl: 70,
      motorsActive: true,
      bmiCalibrated: true,
      gyroDps: [0, 0, 1],
      accelMps2: [0, 0, 9.8],
      compassRaw: [1, 2, 3],
    }),
  )!;
const extFrame = (depthM: number) =>
  ({ type: 'extPressure', sensorVoltageMv: 520, gaugePressurePa: 1000, depthM, sensorOk: true, tared: true, raw: encodeExtPressure({ sensorVoltageMv: 520, gaugePressurePa: 1000, depthM, sensorOk: true, tared: true }) }) as const;

describe('MissionRecorder → čtečka (round-trip v dočasné složce)', () => {
  it('založí složku <id>/ s mission.json a zapíše všechny typy událostí', async () => {
    const rec = start();
    expect(rec.id).toMatch(/^[0-9]{8}-[0-9]{6}-prehrada-03$/);
    expect(existsSync(join(rec.dir, 'mission.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(rec.dir, 'mission.json'), 'utf8'))).toMatchObject({ version: 1, name: 'Přehrada 03', kind: 'V4', simulated: true, endedAt: null, summary: null });

    clock += 500;
    rec.frame(telemetry());
    clock += 10;
    rec.frame(extFrame(2.5));
    clock += 10;
    rec.frame({ type: 'pid', enabled: true, kp: 80, ki: 5, kd: 20, raw: new Uint8Array(9) });
    rec.command({ flags: 1, pwm: [200, 200, 0, 0, 200, 200], pump: 150, gated: false });
    rec.status(statusOf({ rxFrames: 3 }));
    rec.event('tareDepth', true);
    rec.event('setPid', false, 'timeout');
    clock += 1000;
    await rec.stop();

    const meta = JSON.parse(readFileSync(join(rec.dir, 'mission.json'), 'utf8'));
    expect(meta.endedAt).toBe(new Date(T0 + 1520).toISOString());
    expect(meta.summary).toMatchObject({ durationMs: 1520, maxDepthM: 2.5, tlmFrames: 1, extFrames: 1, cmdChanges: 1, linkDrops: 0 });

    const res = await loadMission(root, rec.id);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.droppedLines).toBe(0);
    const kinds = res.data.events.map((e) => e.k);
    expect(kinds).toEqual(['evt', 'tlm', 'ext', 'pid', 'cmd', 'link', 'evt', 'evt', 'evt']);
    expect(res.data.events[0]).toMatchObject({ t: 0, k: 'evt', name: 'connect' });
    expect(res.data.events[1]).toMatchObject({ t: 500, k: 'tlm', headingDeg: 45, ballastWaterMl: 70 });
    expect(res.data.events[4]).toMatchObject({ k: 'cmd', flags: 1, pwm: [200, 200, 0, 0, 200, 200], pump: 150, gated: false });
    expect(res.data.events[7]).toMatchObject({ name: 'setPid', ok: false, detail: 'timeout' });
    expect(res.data.events.at(-1)).toMatchObject({ name: 'disconnect', t: 1520 });
    // časy jsou celá čísla a neklesají
    const ts = res.data.events.map((e) => e.t);
    expect(ts.every(Number.isInteger)).toBe(true);
    expect([...ts].sort((a, b) => a - b)).toEqual(ts);
  });

  it('záznam odpovídá dekódovanému rámci (frameToEvent bez surových bajtů)', () => {
    const e = frameToEvent(5, telemetry());
    expect(e).not.toHaveProperty('raw');
    expect(e).not.toHaveProperty('type');
    expect(JSON.parse(JSON.stringify(e))).toEqual(e);
  });

  it('link: zápis při změně open / linkError / controlGated a jinak jen každých 5 s; CLOSED stav po zastavení se ignoruje', async () => {
    const rec = start();
    rec.status(statusOf()); // první = změna
    clock += 1000;
    rec.status(statusOf({ rxFrames: 2 })); // beze změny
    clock += 1000;
    rec.status(statusOf({ controlGated: true })); // změna
    clock += 1000;
    rec.status(statusOf({ controlGated: true })); // beze změny
    clock += LINK_LOG_PERIOD_MS;
    rec.status(statusOf({ controlGated: true, rxFrames: 9 })); // periodický
    clock += 100;
    rec.status(statusOf({ open: false, linkError: 'port zavřen' })); // změna = výpadek
    rec.status({ ...CLOSED_LINK_STATUS }); // po zastavení relace: není výpadek
    await rec.stop();
    const res = await loadMission(root, rec.id);
    if (!res.ok) throw new Error('load');
    const links = res.data.events.filter((e) => e.k === 'link');
    expect(links).toHaveLength(4);
    expect(links.map((l) => (l.k === 'link' ? [l.open, l.controlGated] : []))).toEqual([[true, false], [true, true], [true, true], [false, false]]);
    expect(res.data.meta.summary?.linkDrops).toBe(1);
  });

  it('video: segmenty video-N.webm s časovým posunem, kousky se připisují a stop doplní endT', async () => {
    const rec = start();
    clock += 2000;
    const a = rec.videoStart();
    expect(a).toEqual({ ok: true, file: 'video-1.webm' });
    rec.videoChunk('video-1.webm', new Uint8Array([1, 2, 3]).buffer);
    rec.videoChunk('video-1.webm', Buffer.from([4, 5]));
    rec.videoChunk('video-9.webm', new Uint8Array([9])); // cizí soubor se ignoruje
    clock += 3000;
    expect(rec.videoStop('video-1.webm')).toEqual({ ok: true });
    clock += 1000;
    expect(rec.videoStart()).toEqual({ ok: true, file: 'video-2.webm' });
    rec.videoChunk('video-2.webm', new Uint8Array([7]));
    clock += 500;
    await rec.stop(); // otevřený segment se zavře
    expect([...readFileSync(join(rec.dir, 'video-1.webm'))]).toEqual([1, 2, 3, 4, 5]);
    const meta = JSON.parse(readFileSync(join(rec.dir, 'mission.json'), 'utf8'));
    expect(meta.video).toEqual([
      { file: 'video-1.webm', startT: 2000, endT: 5000 },
      { file: 'video-2.webm', startT: 6000, endT: 6500 },
    ]);
    expect(readdirSync(rec.dir).sort()).toEqual(['events.ndjson', 'mission.json', 'video-1.webm', 'video-2.webm']);
  });

  it('dvě mise ve stejné vteřině dostanou různé složky', async () => {
    const a = start();
    const b = start();
    expect(a.id).not.toBe(b.id);
    expect(b.id).toMatch(/-2$/);
    await a.stop();
    await b.stop();
  });

  it('discard smaže složku nezdařené mise', async () => {
    const rec = start();
    await rec.discard();
    expect(existsSync(rec.dir)).toBe(false);
  });
});

describe('odolnost proti pádu a chybám', () => {
  it('useknutý poslední řádek se zahodí, zbytek zůstane; mise bez endedAt se načte a souhrn se dopočítá', async () => {
    const rec = start();
    clock += 500;
    rec.frame(telemetry());
    clock += 500;
    rec.frame(extFrame(4.2));
    clock += 500;
    rec.command({ flags: 1, pwm: [1, 2, 3, 4, 5, 6], pump: 0, gated: false });
    // simulace pádu: stop() se nezavolá, mission.json zůstane z úvodního zápisu; poslední řádek je rozepsaný
    await new Promise((r) => setTimeout(r, 50));
    appendFileSync(join(rec.dir, 'events.ndjson'), '{"t":2000,"k":"tlm","headingDeg":3');
    const res = await loadMission(root, rec.id);
    if (!res.ok) throw new Error('load');
    expect(res.data.droppedLines).toBe(1);
    expect(res.data.meta.endedAt).toBeNull();
    expect(res.data.events.map((e) => e.k)).toEqual(['evt', 'tlm', 'ext', 'cmd']);
    expect(res.data.meta.summary).toMatchObject({ durationMs: 1500, maxDepthM: 4.2, tlmFrames: 1, extFrames: 1, cmdChanges: 1 });
    const list = await listMissions(root);
    expect(list[0]).toMatchObject({ id: rec.id, durationMs: 1500, hasVideo: false });
    await rec.discard();
  });

  it('chyba zápisu záznam vypne, ohlásí ji a žádná další volání nevyhodí výjimku', async () => {
    const statuses: RecordingStatus[] = [];
    const rec = start({}, (s) => statuses.push(s));
    const events = (rec as unknown as { events: { destroy(e: Error): void } }).events;
    events.destroy(new Error('ENOSPC: disk plný'));
    await new Promise((r) => setTimeout(r, 20));
    expect(statuses).toEqual([{ active: false, missionId: rec.id, error: 'ENOSPC: disk plný' }]);
    expect(rec.active).toBe(false);
    expect(() => {
      rec.frame(telemetry());
      rec.command({ flags: 1, pwm: [0, 0, 0, 0, 0, 0], pump: 0, gated: false });
      rec.status(statusOf());
      rec.event('tareDepth', true);
      rec.videoChunk('video-1.webm', new Uint8Array(4));
    }).not.toThrow();
    expect(rec.videoStart()).toMatchObject({ ok: false });
    await expect(rec.stop()).resolves.toBeUndefined();
  });

  it('chyba při zápisu do bufferu (přetečení) se nezpropaguje volajícímu', async () => {
    const statuses: RecordingStatus[] = [];
    const rec = start({}, (s) => statuses.push(s));
    Object.defineProperty((rec as unknown as { events: object }).events, 'writableLength', { get: () => 10 * 1024 * 1024 * 1024 });
    expect(() => rec.frame(telemetry())).not.toThrow();
    expect(statuses[0]).toMatchObject({ active: false, error: 'events buffer overflow' });
    await rec.stop();
  });

  it('složka misí, kterou nejde založit: start vyhodí výjimku (volající pojede bez záznamu)', () => {
    const blocker = join(root, 'soubor');
    writeFileSync(blocker, 'x');
    expect(() => start({ root: join(blocker, 'missions') })).toThrow();
  });
});

describe('id mise a cesty (bezpečnost)', () => {
  it('missionDir vrací cestu uvnitř složky misí, jinak null', () => {
    const ok = missionDir(root, '20261201-093000-prehrada');
    expect(ok).toBe(join(root, '20261201-093000-prehrada'));
    expect(ok!.startsWith(root + sep)).toBe(true);
    for (const bad of ['..', '../', '../x', '20261201-093000-../x', '/etc/passwd', 'C:\\Windows', '20261201-093000\\..\\x', '20261201-093000-a/b', '', 'x', null, 7, ['20261201-093000']]) {
      expect(missionDir(root, bad), String(bad)).toBeNull();
    }
  });

  it('loadMission a deleteMission odmítnou neplatné id a nic nesmažou', async () => {
    const outside = join(root, 'ven');
    mkdirSync(outside);
    writeFileSync(join(outside, 'mission.json'), '{}');
    mkdirSync(join(root, 'missions'));
    expect(await loadMission(join(root, 'missions'), '../ven')).toEqual({ ok: false, error: 'err.invalidMission' });
    expect(await deleteMission(join(root, 'missions'), '../ven')).toEqual({ ok: false, error: 'err.invalidMission' });
    expect(existsSync(join(outside, 'mission.json'))).toBe(true);
    expect(await loadMission(root, '20250101-000000-neexistuje')).toEqual({ ok: false, error: 'err.missionNotFound' });
  });

  it('poškozený mission.json: výpis ho označí (meta null) a jde smazat; načtení hlásí poškození', async () => {
    const id = '20261201-093000-rozbita';
    mkdirSync(join(root, id));
    writeFileSync(join(root, id, 'mission.json'), '{"kind":');
    writeFileSync(join(root, id, 'events.ndjson'), '');
    const list = await listMissions(root);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, meta: null });
    expect(await loadMission(root, id)).toEqual({ ok: false, error: 'err.missionCorrupt' });
    expect(await deleteMission(root, id)).toEqual({ ok: true });
    expect(existsSync(join(root, id))).toBe(false);
  });

  it('výpis: nejnovější první, velikost složky, příznak videa; cizí složky se ignorují', async () => {
    const a = start({ name: 'a' });
    await a.stop();
    clock += 5000;
    const b = start({ name: 'b' });
    b.videoStart();
    b.videoChunk('video-1.webm', new Uint8Array(1000));
    await b.stop();
    mkdirSync(join(root, 'nesmysl'));
    const list = await listMissions(root);
    expect(list.map((m) => m.id)).toEqual([b.id, a.id]);
    expect(list[0].hasVideo).toBe(true);
    expect(list[1].hasVideo).toBe(false);
    expect(list[0].sizeBytes).toBeGreaterThan(1000);
    expect(list[0].maxDepthM).toBeNull();
    vi.useRealTimers();
  });
});

describe('parseEventsNdjson nad skutečným souborem', () => {
  it('soubor s prázdnými řádky a CRLF', () => {
    const text = '{"t":1,"k":"evt","name":"connect"}\r\n\r\n{"t":2,"k":"evt","name":"disconnect"}\r\n';
    expect(parseEventsNdjson(text).events).toHaveLength(2);
  });
});


describe('simulátor bazénu v záznamu', () => {
  const run = (over: Partial<RunState> = {}): RunState => ({
    phase: 'running',
    elapsedS: 12.5,
    limitS: 600,
    progress: {
      startGate: true,
      slalom: { entry: false, polesDone: 0, polesTotal: 3, exit: false, done: false },
      tunnel: false,
      objectsInTarget: [false, false, false],
      dockHoldS: 0,
      dock: false,
    },
    contacts: 1,
    penalty: 2,
    score: 17.2,
    scoreBreakdown: { startGate: 10, slalom: 0, tunnel: 0, objects: 0, dock: 0, compactness: 9.2, penalty: 2 },
    endReason: null,
    jitterSeed: null,
    ...over,
  });
  const simState = (x: number, events: SimEvent[] = [], runState: RunState = run(), courseSeed: number | null = null): SimState => ({
    t: x,
    kind: 'V4',
    rov: { pos: [x, -1.6, 4], quat: [0, 0.7071, 0, 0.7071] },
    vel: [0, 0, 0],
    angVel: [0, 0, 0],
    thrust: [0, 0, 0, 0, 0, 0],
    ballastMl: 52.5,
    pumping: 'off',
    failsafe: false,
    pucks: [],
    touching: null,
    run: runState,
    events,
    courseSeed,
  });
  const info = (lastRun: RunState | null = null) => ({ courseId: 'robo2027-rov', lastRun });

  it('poloha se zapisuje 10× za sekundu, každá událost trati právě jednou, výsledek jízdy jde do mission.json', async () => {
    const rec = start();
    const contact: SimEvent = { t: 1.2, type: 'contact', owner: 'slalom' };
    rec.simState(simState(1, [{ t: 0, type: 'run', phase: 'ready' }]), info());
    clock += 33; // ~30 Hz: mezi zápisy polohy se nic neukládá
    rec.simState(simState(2), info());
    clock += 33;
    rec.simState(simState(3), info());
    clock += 40; // t = 106 ms → další poloha
    rec.simState(simState(4, [contact]), info());
    clock += 500;
    const done = run({ phase: 'finished', endReason: 'docked', score: 61.2 });
    rec.simState(simState(5, [{ t: 9, type: 'run', phase: 'finished', reason: 'docked' }], done, 42), info(done));
    await rec.stop();

    const res = await loadMission(root, rec.id);
    if (!res.ok) throw new Error('load');
    expect(res.data.droppedLines).toBe(0);
    const poses = res.data.events.filter((e) => e.k === 'sim');
    expect(poses).toHaveLength(3);
    expect(poses[0]).toEqual({
      t: 0,
      k: 'sim',
      pos: [1, -1.6, 4],
      quat: [0, 0.7071, 0, 0.7071],
      ballastMl: 52.5,
      phase: 'running',
      elapsedS: 12.5,
      score: 17.2,
      contacts: 1,
      courseSeed: null,
    });
    expect(poses[1].t).toBe(106);
    expect(poses[1].t - poses[0].t).toBeGreaterThanOrEqual(SIM_POSE_PERIOD_MS);
    expect(poses[2]).toMatchObject({ phase: 'finished', score: 61.2, courseSeed: 42 });
    const evs = res.data.events.filter((e) => e.k === 'simEvt');
    expect(evs.map((e) => (e.k === 'simEvt' ? e.ev : null))).toEqual([
      { t: 0, type: 'run', phase: 'ready' },
      contact,
      { t: 9, type: 'run', phase: 'finished', reason: 'docked' },
    ]);
    expect(res.data.meta.sim).toEqual({ courseId: 'robo2027-rov', jitterSeed: 42, result: done });
    // záznamy simulátoru nezkreslí souhrn mise
    expect(res.data.meta.summary).toMatchObject({ tlmFrames: 0, cmdChanges: 0 });
  });

  it('mission.json se aktualizuje už při dokončení jízdy (přežije pád) a bez sim stavu pole chybí', async () => {
    const rec = start();
    const done = run({ phase: 'finished', endReason: 'timeout' });
    rec.simState(simState(1, [], done), info(done));
    expect(JSON.parse(readFileSync(join(rec.dir, 'mission.json'), 'utf8')).sim.result).toMatchObject({ endReason: 'timeout' });
    await rec.stop();

    const plain = start();
    await plain.stop();
    const res = await loadMission(root, plain.id);
    if (!res.ok) throw new Error('load');
    expect(res.data.meta.sim).toBeUndefined();
  });

  it('starší mission.json bez pole sim se načte a neplatné sim se ignoruje', async () => {
    const rec = start();
    await rec.stop();
    const file = join(rec.dir, 'mission.json');
    const meta = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...meta, sim: { courseId: 5, jitterSeed: 'x' } }));
    let res = await loadMission(root, rec.id);
    expect(res.ok && res.data.meta.sim).toBeUndefined();
    writeFileSync(file, JSON.stringify({ ...meta, sim: { courseId: 'robo2027-rov', jitterSeed: 'x', result: { phase: 3 } } }));
    res = await loadMission(root, rec.id);
    expect(res.ok && res.data.meta.sim).toEqual({ courseId: 'robo2027-rov', jitterSeed: null, result: null });
  });

  it('chyba zápisu simulátoru nevyhodí výjimku a záznam se vypne', async () => {
    const onStatus = vi.fn();
    const rec = start({}, onStatus);
    const bad = simState(1);
    (bad as unknown as { rov: unknown }).rov = null; // zničený stav: přístup k pos vyhodí
    expect(() => rec.simState(bad, info())).not.toThrow();
    expect(onStatus).toHaveBeenCalledWith(expect.objectContaining({ active: false }));
    expect(() => rec.simState(simState(2), info())).not.toThrow();
    await rec.stop();
  });
});
