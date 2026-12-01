/**
 * Záznam jedné mise do složky `<root>/<id>/`: `mission.json` (metadata), `events.ndjson` (jen se připisuje)
 * a `video-N.webm` (segmenty z rendereru). Běží v hlavním procesu, takže přežije i zamrznutí UI.
 *
 * BEZPEČNOST: záznam nikdy nesmí vyhodit výjimku do TX smyčky ani ji zdržet. Všechny veřejné metody jsou
 * zabalené v try/catch, zápis je bufferovaný (WriteStream) a při první chybě zápisu se záznam vypne
 * a ohlásí `onStatus({ active: false, error })`; ovládání ponorky běží dál.
 */
import { createWriteStream, mkdirSync, renameSync, rmSync, writeFileSync, type WriteStream } from 'node:fs';
import { join } from 'node:path';
import { fixWebmFileDuration } from './webm';
import type { CommandResult, LinkStatus, RecordingStatus, VideoStartResult } from '../../shared/ipc';
import {
  EVENTS_FILE,
  frameToEvent,
  makeMissionId,
  MISSION_FILE,
  SummaryAccumulator,
  type EvtName,
  type MissionEvent,
  type MissionMeta,
  type MissionSettings,
  type MissionVideoSegment,
} from '../../shared/missions';
import type { InboundFrame, SubmarineKind } from '../../shared/protocol';
import type { RunState, SimState } from '../../shared/sim/types';
import type { EffectiveCommand } from '../session';

/** Souhrnný záznam `link` aspoň tak často (kromě změn stavu). */
export const LINK_LOG_PERIOD_MS = 5000;
/** Strop bufferu streamu: když disk nestíhá, záznam se vypne, místo aby rostla paměť. */
const MAX_BUFFERED_BYTES = 64 * 1024 * 1024;
/** Poloha ponorky v bazénu se zapisuje 10× za sekundu (stav z fyziky chodí ~30×). */
export const SIM_POSE_PERIOD_MS = 100;

export interface RecorderOptions {
  root: string;
  name: string;
  kind: SubmarineKind;
  simulated: boolean;
  port: string | null;
  baud: number | null;
  appVersion: string;
  settings: MissionSettings;
  /** Voláno při chybě zápisu (záznam se vypnul). */
  onStatus(status: RecordingStatus): void;
  /** Hodiny v ms (pro testy). */
  now?: () => number;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class MissionRecorder {
  readonly id: string;
  readonly dir: string;
  private readonly meta: MissionMeta;
  private readonly now: () => number;
  private readonly startMs: number;
  private readonly summary: SummaryAccumulator;
  private events: WriteStream;
  private videoStream: WriteStream | null = null;
  private videoSeg: MissionVideoSegment | null = null;
  private failure: string | null = null;
  private stopped = false;
  private lastLink: { open: boolean; linkError: string | null; controlGated: boolean } | null = null;
  private lastLinkT = -Infinity;
  private lastSimPoseT = -Infinity;

  /** Vytvoří složku mise a zapíše úvodní `mission.json`. Vyhodí výjimku, když to nejde (volající pak jede bez záznamu). */
  static start(opts: RecorderOptions): MissionRecorder {
    return new MissionRecorder(opts);
  }

  private constructor(private readonly opts: RecorderOptions) {
    this.now = opts.now ?? Date.now;
    this.startMs = this.now();
    const date = new Date(this.startMs);
    mkdirSync(opts.root, { recursive: true });
    // dvě mise v jedné vteřině: přidá se číslo
    let id = '';
    let dir = '';
    for (let n = 0; ; n++) {
      id = makeMissionId(date, opts.name, n);
      dir = join(opts.root, id);
      try {
        mkdirSync(dir);
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n > 50) throw e;
      }
    }
    this.id = id;
    this.dir = dir;
    this.meta = {
      version: 1,
      id,
      name: opts.name,
      kind: opts.kind,
      simulated: opts.simulated,
      port: opts.port,
      baud: opts.baud,
      startedAt: date.toISOString(),
      endedAt: null,
      appVersion: opts.appVersion,
      settings: opts.settings,
      video: [],
      summary: null,
    };
    this.summary = new SummaryAccumulator(opts.kind);
    try {
      this.writeMeta();
      this.events = createWriteStream(join(dir, EVENTS_FILE), { flags: 'a' });
      this.events.on('error', (e) => this.fail(e));
    } catch (e) {
      rmSync(dir, { recursive: true, force: true });
      throw e;
    }
    this.event('connect', true, [opts.kind, opts.simulated ? 'sim' : opts.port, opts.baud].filter((x) => x !== null && x !== '').join(' '));
  }

  get error(): string | null {
    return this.failure;
  }

  get active(): boolean {
    return !this.stopped && this.failure === null;
  }

  private t(): number {
    return Math.max(0, Math.round(this.now() - this.startMs));
  }

  /** Zabalí volání rekordéru: žádná výjimka neunikne, první chyba záznam vypne. */
  private guard<T>(fn: () => T, fallback: T): T {
    if (this.failure !== null) return fallback;
    try {
      return fn();
    } catch (e) {
      this.fail(e);
      return fallback;
    }
  }

  private fail(e: unknown): void {
    if (this.failure !== null) return;
    this.failure = errMsg(e);
    try {
      this.events.destroy();
      this.videoStream?.destroy();
    } catch {
      // už je zavřeno
    }
    try {
      this.opts.onStatus({ active: false, missionId: this.id, error: this.failure });
    } catch {
      // posluchač nesmí rozbít zápis
    }
  }

  /**
   * Atomický zápis mission.json (tmp + rename). Na Windows rename občas selže s EPERM/EBUSY/EACCES,
   * když cílový soubor zrovna drží antivir nebo indexování – pár krátkých opakování, pak přímý zápis.
   * Hlavička mise není kritická (na konci se přepíše a souhrn jde dopočítat z událostí), proto chyba
   * zápisu hlavičky záznam nezastaví – jen se zaloguje.
   */
  private writeMeta(): void {
    const target = join(this.dir, MISSION_FILE);
    const tmp = `${target}.tmp`;
    const text = JSON.stringify(this.meta, null, 2);
    try {
      writeFileSync(tmp, text, 'utf8');
      for (let attempt = 0; ; attempt++) {
        try {
          renameSync(tmp, target);
          return;
        } catch (e) {
          const code = (e as NodeJS.ErrnoException).code;
          if (attempt >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (attempt + 1));
        }
      }
    } catch (e) {
      try {
        writeFileSync(target, text, 'utf8');
        rmSync(tmp, { force: true });
      } catch (e2) {
        if (!this.metaWarned) console.warn('mission.json se nepodařilo zapsat:', errMsg(e), errMsg(e2));
        this.metaWarned = true;
      }
    }
  }

  private metaWarned = false;

  private append(e: MissionEvent): void {
    if (this.events.writableLength > MAX_BUFFERED_BYTES) throw new Error('events buffer overflow');
    this.events.write(JSON.stringify(e) + '\n');
    this.summary.add(e);
  }

  // ---- vstupy ----

  frame(f: InboundFrame): void {
    if (this.stopped) return;
    this.guard(() => this.append(frameToEvent(this.t(), f)), undefined);
  }

  command(c: EffectiveCommand): void {
    if (this.stopped) return;
    this.guard(() => this.append({ t: this.t(), k: 'cmd', flags: c.flags, pwm: c.pwm, pump: c.pump, gated: c.gated }), undefined);
  }

  /** Stav linky: zápis při změně `open` / `linkError` / `controlGated` a jinak každých 5 s. */
  status(s: LinkStatus): void {
    if (this.stopped || s.kind === null) return; // CLOSED_LINK_STATUS po zastavení relace není výpadek
    this.guard(() => {
      const t = this.t();
      const last = this.lastLink;
      const changed = !last || last.open !== s.open || last.linkError !== s.linkError || last.controlGated !== s.controlGated;
      if (!changed && t - this.lastLinkT < LINK_LOG_PERIOD_MS) return;
      this.lastLink = { open: s.open, linkError: s.linkError, controlGated: s.controlGated };
      this.lastLinkT = t;
      this.append({
        t,
        k: 'link',
        open: s.open,
        linkError: s.linkError,
        controlGated: s.controlGated,
        rx: s.rxFrames,
        crc: s.checksumErrors,
        dropped: s.droppedBytes,
        txHz: s.txHz,
      });
    }, undefined);
  }

  event(name: EvtName, ok?: boolean, detail?: string): void {
    if (this.stopped) return;
    this.guard(() => {
      const e: MissionEvent = { t: this.t(), k: 'evt', name };
      if (ok !== undefined) e.ok = ok;
      if (detail) e.detail = detail;
      this.append(e);
    }, undefined);
  }

  /**
   * Simulátor s bazénem (~30 Hz ze `SimLink`): události trati se zapíšou všechny, poloha jen 10× za sekundu.
   * Do `mission.json` jde trať, seed posunu překážek a poslední dokončená jízda.
   */
  simState(s: SimState, info: { courseId: string; lastRun: RunState | null }): void {
    if (this.stopped) return;
    this.guard(() => {
      const t = this.t();
      for (const ev of s.events) this.append({ t, k: 'simEvt', ev });
      const cur = this.meta.sim;
      if (!cur || cur.courseId !== info.courseId || cur.jitterSeed !== s.courseSeed || cur.result !== info.lastRun) {
        this.meta.sim = { courseId: info.courseId, jitterSeed: s.courseSeed, result: info.lastRun };
        this.writeMeta();
      }
      if (t - this.lastSimPoseT >= SIM_POSE_PERIOD_MS) {
        this.lastSimPoseT = t;
        this.append({
          t,
          k: 'sim',
          pos: [s.rov.pos[0], s.rov.pos[1], s.rov.pos[2]],
          quat: [s.rov.quat[0], s.rov.quat[1], s.rov.quat[2], s.rov.quat[3]],
          ballastMl: s.ballastMl,
          phase: s.run.phase,
          elapsedS: s.run.elapsedS,
          score: s.run.score,
          contacts: s.run.contacts,
          courseSeed: s.courseSeed,
        });
      }
    }, undefined);
  }

  // ---- video ----

  videoStart(): VideoStartResult {
    if (this.stopped) return { ok: false, error: 'stopped' };
    if (this.failure !== null) return { ok: false, error: this.failure };
    return this.guard<VideoStartResult>(() => {
      if (this.videoSeg) this.closeVideo();
      const file = `video-${this.meta.video.length + 1}.webm`;
      this.videoStream = createWriteStream(join(this.dir, file), { flags: 'a' });
      this.videoStream.on('error', (e) => this.fail(e));
      this.videoSeg = { file, startT: this.t(), endT: null };
      this.meta.video.push(this.videoSeg);
      this.writeMeta();
      this.event('videoStart', true, file);
      return { ok: true, file };
    }, { ok: false, error: this.failure ?? 'recording failed' });
  }

  videoChunk(file: string, data: unknown): void {
    this.guard(() => {
      if (!this.videoStream || this.videoSeg?.file !== file) return;
      const buf = toBuffer(data);
      if (!buf) return;
      if (this.videoStream.writableLength > MAX_BUFFERED_BYTES) throw new Error('video buffer overflow');
      this.videoStream.write(buf);
    }, undefined);
  }

  videoStop(file: string): CommandResult {
    return this.guard<CommandResult>(() => {
      if (this.videoSeg?.file !== file) return { ok: false, error: 'no such segment' };
      this.closeVideo();
      return { ok: true };
    }, { ok: false, error: this.failure ?? 'recording failed' });
  }

  /** Ukončí rozepsaný segment; vrací jeho stream, aby ho `stop()` mohl počkat do zavření. */
  private closeVideo(): WriteStream | null {
    const seg = this.videoSeg;
    const stream = this.videoStream;
    if (!seg) return null;
    seg.endT = this.t();
    this.videoSeg = null;
    this.videoStream = null;
    stream?.end();
    this.event('videoStop', true, seg.file);
    this.writeMeta();
    return stream;
  }

  // ---- konec ----

  /** Zavře záznam: odpojení do logu, doběhnutí zápisů, `mission.json` se souhrnem a doplnění délky videí. */
  async stop(): Promise<void> {
    if (this.stopped) return;
    const videoStream = this.guard(() => this.closeVideo(), null);
    this.event('disconnect', true);
    this.stopped = true;
    try {
      await Promise.all([closeStream(this.events), videoStream ? closeStream(videoStream) : Promise.resolve()]);
    } catch (e) {
      this.fail(e);
    }
    try {
      const durationMs = this.t();
      this.meta.endedAt = new Date(this.startMs + durationMs).toISOString();
      this.meta.summary = this.summary.result(durationMs);
      this.writeMeta();
    } catch (e) {
      this.fail(e);
    }
    // video je seekovatelné až po doplnění délky; chyba tady jen znamená video bez délky (stále přehratelné)
    for (const seg of this.meta.video) {
      if (seg.endT === null) continue;
      try {
        await fixWebmFileDuration(join(this.dir, seg.file), seg.endT - seg.startT);
      } catch {
        // necháno beze změny
      }
    }
  }

  /** Zahodí misi, která se nezdařila rozběhnout (připojení selhalo). */
  async discard(): Promise<void> {
    this.stopped = true;
    try {
      await Promise.all([closeStream(this.events), this.videoStream ? closeStream(this.videoStream) : Promise.resolve()]);
    } catch {
      // nic
    }
    rmSync(this.dir, { recursive: true, force: true });
  }
}

function toBuffer(data: unknown): Buffer | null {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

function closeStream(s: WriteStream): Promise<void> {
  return new Promise((resolve) => {
    if (s.destroyed || s.closed) return resolve();
    s.once('close', () => resolve());
    s.once('error', () => resolve());
    s.end();
  });
}
