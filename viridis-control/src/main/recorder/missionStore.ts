/**
 * Čtení, výpis a mazání misí ve složce `userData/missions`. Id mise z rendereru se ověřuje přísným
 * vzorem a výsledná cesta musí ležet uvnitř složky misí (žádné `..`, lomítka ani symlinky ven).
 */
import { promises as fs } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { MsgKey } from '../../shared/i18n';
import {
  EVENTS_FILE,
  isMissionEvent,
  isMissionId,
  MISSION_FILE,
  parseEventsNdjson,
  summarize,
  VIDEO_FILE_RE,
  type MissionData,
  type MissionListItem,
  type MissionMeta,
  type MissionSimInfo,
  type MissionVideoSegment,
} from '../../shared/missions';
import { PROFILES, type MotorId } from '../../shared/protocol';
import type { RunState } from '../../shared/sim/types';

/** Cesta ke složce mise, nebo null, když `id` není platné id nebo by cesta vedla ven ze složky misí. */
export function missionDir(root: string, id: unknown): string | null {
  if (!isMissionId(id)) return null;
  const base = resolve(root);
  const dir = resolve(base, id);
  if (!dir.startsWith(base + sep) || dir === base) return null;
  return dir;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Volitelné pole `sim` z mission.json (chybí u starších a nesimulovaných misí). */
function parseSim(raw: unknown): { sim: MissionSimInfo } | Record<string, never> {
  if (!isObj(raw) || typeof raw.courseId !== 'string' || raw.courseId.length === 0 || raw.courseId.length > 80) return {};
  const r = raw.result;
  const result =
    isObj(r) && typeof r.phase === 'string' && typeof r.score === 'number' && typeof r.elapsedS === 'number' && isObj(r.progress)
      ? (r as unknown as RunState)
      : null;
  const jitterSeed = typeof raw.jitterSeed === 'number' && Number.isFinite(raw.jitterSeed) ? raw.jitterSeed : null;
  return { sim: { courseId: raw.courseId, jitterSeed, result } };
}

/** Složí meta z (možná neúplného) JSONu; null = nejde o použitelnou misi. Id vždy odpovídá názvu složky. */
export function parseMeta(raw: unknown, id: string): MissionMeta | null {
  if (!isObj(raw)) return null;
  const kind = raw.kind === 'V6' ? 'V6' : raw.kind === 'V4' ? 'V4' : null;
  if (!kind || typeof raw.startedAt !== 'string' || Number.isNaN(Date.parse(raw.startedAt))) return null;

  const s = isObj(raw.settings) ? raw.settings : {};
  const nodeMap: Partial<Record<MotorId, string>> = { ...PROFILES[kind].model.thrusterNodeByMotor };
  if (isObj(s.nodeMap)) {
    for (const m of [1, 2, 3, 4, 5, 6] as const) {
      const n = s.nodeMap[String(m)];
      if (typeof n === 'string' && /^[\w.-]{1,40}$/.test(n)) nodeMap[m] = n;
    }
  }
  const motorPwm = Array.from({ length: 6 }, (_, i) => {
    const v = Array.isArray(s.motorPwm) ? s.motorPwm[i] : 0;
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  });

  const video: MissionVideoSegment[] = [];
  if (Array.isArray(raw.video)) {
    for (const v of raw.video) {
      if (!isObj(v) || typeof v.file !== 'string' || !VIDEO_FILE_RE.test(v.file) || typeof v.startT !== 'number') continue;
      video.push({ file: v.file, startT: v.startT, endT: typeof v.endT === 'number' ? v.endT : null });
    }
  }

  const sum = isObj(raw.summary) && typeof raw.summary.durationMs === 'number' ? (raw.summary as unknown as MissionMeta['summary']) : null;
  return {
    version: 1,
    id,
    name: typeof raw.name === 'string' ? raw.name : '',
    kind,
    simulated: raw.simulated === true,
    port: typeof raw.port === 'string' ? raw.port : null,
    baud: typeof raw.baud === 'number' ? raw.baud : null,
    startedAt: raw.startedAt,
    endedAt: typeof raw.endedAt === 'string' ? raw.endedAt : null,
    appVersion: typeof raw.appVersion === 'string' ? raw.appVersion : '',
    settings: {
      motorPwm,
      pumpLimit: typeof s.pumpLimit === 'number' ? s.pumpLimit : 0,
      sendRateHz: typeof s.sendRateHz === 'number' ? s.sendRateHz : 10,
      nodeMap,
    },
    video,
    summary: sum,
    ...parseSim(raw.sim),
  };
}

async function readMeta(dir: string, id: string): Promise<MissionMeta | null> {
  try {
    return parseMeta(JSON.parse(await fs.readFile(join(dir, MISSION_FILE), 'utf8')), id);
  } catch {
    return null;
  }
}

/** Čas posledního platného záznamu: z konce souboru, aby výpis nečetl celé NDJSON (mise po pádu bez souhrnu). */
async function lastEventTime(file: string): Promise<number | null> {
  try {
    const fh = await fs.open(file, 'r');
    try {
      const { size } = await fh.stat();
      const len = Math.min(size, 16 * 1024);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, size - len);
      const lines = buf.toString('utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        try {
          const o: unknown = JSON.parse(lines[i]);
          if (isMissionEvent(o)) return o.t;
        } catch {
          // useknutý řádek, zkusit předchozí
        }
      }
    } finally {
      await fh.close();
    }
  } catch {
    // soubor chybí
  }
  return null;
}

async function folderInfo(dir: string): Promise<{ sizeBytes: number; hasVideoFile: boolean }> {
  let sizeBytes = 0;
  let hasVideoFile = false;
  try {
    for (const name of await fs.readdir(dir)) {
      if (VIDEO_FILE_RE.test(name)) hasVideoFile = true;
      try {
        const st = await fs.stat(join(dir, name));
        if (st.isFile()) sizeBytes += st.size;
      } catch {
        // soubor zmizel
      }
    }
  } catch {
    // složka zmizela
  }
  return { sizeBytes, hasVideoFile };
}

/** Všechny mise (nejnovější první). Poškozená mise se vrátí s `meta: null`, aby šla smazat. */
export async function listMissions(root: string): Promise<MissionListItem[]> {
  let names: string[];
  try {
    names = (await fs.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() && isMissionId(d.name)).map((d) => d.name);
  } catch {
    return [];
  }
  names.sort().reverse();
  return Promise.all(
    names.map(async (id): Promise<MissionListItem> => {
      const dir = join(resolve(root), id);
      const [meta, info] = await Promise.all([readMeta(dir, id), folderInfo(dir)]);
      let durationMs: number | null = meta?.summary?.durationMs ?? null;
      if (meta && durationMs === null) durationMs = await lastEventTime(join(dir, EVENTS_FILE));
      return {
        id,
        meta,
        sizeBytes: info.sizeBytes,
        hasVideo: (meta?.video.length ?? 0) > 0 || info.hasVideoFile,
        durationMs,
        maxDepthM: meta?.summary?.maxDepthM ?? null,
      };
    }),
  );
}

export type LoadError = Extract<MsgKey, 'err.invalidMission' | 'err.missionNotFound' | 'err.missionCorrupt'>;

/** Načte misi. Useknutý poslední řádek (pád) čtečka zahodí; mise bez `endedAt` se načte a souhrn se dopočítá. */
export async function loadMission(root: string, id: unknown): Promise<{ ok: true; data: MissionData } | { ok: false; error: LoadError }> {
  const dir = missionDir(root, id);
  if (!dir) return { ok: false, error: 'err.invalidMission' };
  const meta = await readMeta(dir, id as string);
  if (!meta) {
    try {
      await fs.access(dir);
      return { ok: false, error: 'err.missionCorrupt' };
    } catch {
      return { ok: false, error: 'err.missionNotFound' };
    }
  }
  let text = '';
  try {
    text = await fs.readFile(join(dir, EVENTS_FILE), 'utf8');
  } catch {
    // mise bez záznamů (okamžitý pád)
  }
  const { events, dropped } = parseEventsNdjson(text);
  const last = events.reduce((m, e) => Math.max(m, e.t), 0);
  if (!meta.summary) {
    const segEnd = meta.video.reduce((m, v) => Math.max(m, v.endT ?? v.startT), 0);
    meta.summary = summarize(meta.kind, events, Math.max(last, segEnd));
  }
  return { ok: true, data: { meta, events, droppedLines: dropped } };
}

export async function deleteMission(root: string, id: unknown): Promise<{ ok: true } | { ok: false; error: LoadError }> {
  const dir = missionDir(root, id);
  if (!dir) return { ok: false, error: 'err.invalidMission' };
  try {
    const st = await fs.lstat(dir);
    if (!st.isDirectory()) return { ok: false, error: 'err.missionNotFound' };
  } catch {
    return { ok: false, error: 'err.missionNotFound' };
  }
  await fs.rm(dir, { recursive: true, force: true });
  return { ok: true };
}
