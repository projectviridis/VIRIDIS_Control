/**
 * Uživatelské nastavení (JSON v userData). Čistá logika bez závislosti na Electronu,
 * aby šla testovat: výchozí hodnoty + `mergeSettings` (načtení z disku s opravou neplatných hodnot).
 */
import { DEFAULT_LANG, isLang, type Lang } from './i18n';
import { ALL_ACTIONS, PROFILES, type ControlAction, type MotorId, type SubmarineKind } from './protocol';
import { sanitizeSimParams } from './sim/paramsMerge';
import type { SimParams } from './sim/params';

export type NodeOverrides = Partial<Record<SubmarineKind, Partial<Record<MotorId, string>>>>;
export type TwinMode = '3d' | 'plan';
/** Změny fyzikálních parametrů simulátoru oproti výchozím hodnotám (zvlášť pro V4 a V6). */
export type SimParamOverrides = Partial<Record<SubmarineKind, Partial<SimParams>>>;

export interface Settings {
  version: 1;
  /** Akce → `KeyboardEvent.key` malými písmeny. */
  bindings: Record<ControlAction, string>;
  sendRateHz: number;
  /** PWM motorů 1..6 (0–254). */
  motorPwm: number[];
  pumpLimit: number;
  /** Minimum PWM čerpadla (jen V6). */
  pumpMin: number;
  linkFwdPair: boolean;
  linkBackPair: boolean;
  lastKind: SubmarineKind;
  /** `sim` nebo cesta k portu (COM5, /dev/ttyUSB0). */
  lastPort: string | null;
  lastBaud: number;
  lastMission: string;
  nodeOverrides: NodeOverrides;
  cameraDeviceId: string | null;
  twinMode: TwinMode;
  /** Jazyk uživatelského rozhraní. */
  language: Lang;
  /** Upravená fyzika simulátoru (panel „Fyzika“); chybějící pole = výchozí hodnoty. */
  simParams: SimParamOverrides;
}

export const DEFAULT_BINDINGS: Record<ControlAction, string> = {
  w: 'w',
  s: 's',
  a: 'a',
  d: 'd',
  q: 'q',
  e: 'e',
  i: 'i',
  k: 'k',
};

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  bindings: { ...DEFAULT_BINDINGS },
  sendRateHz: 10,
  motorPwm: [200, 200, 200, 200, 200, 200],
  pumpLimit: 200,
  pumpMin: 20,
  linkFwdPair: true,
  linkBackPair: true,
  lastKind: 'V4',
  lastPort: null,
  lastBaud: 9600,
  lastMission: '',
  nodeOverrides: {},
  cameraDeviceId: null,
  twinMode: '3d',
  language: DEFAULT_LANG,
  simParams: {},
};

export const BAUD_RATES = [9600, 19200, 38400, 57600, 115200] as const;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);

/** Omezí frekvenci odesílání na rozsah, který profil povoluje. */
export function clampSendRate(kind: SubmarineKind, hz: number): number {
  const p = PROFILES[kind];
  return Math.min(p.maxSendRateHz, Math.max(p.minSendRateHz, Math.round(hz)));
}

/** Složí nastavení z (možná neúplného nebo poškozeného) JSONu a výchozích hodnot. */
export function mergeSettings(stored: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  if (!isObj(stored)) return structuredClone(d);

  const bindings = { ...d.bindings };
  if (isObj(stored.bindings)) {
    for (const a of ALL_ACTIONS) {
      const k = stored.bindings[a];
      if (typeof k === 'string' && k.length > 0 && k.length <= 20) bindings[a] = k.toLowerCase();
    }
  }

  const motorPwm = [...d.motorPwm];
  if (Array.isArray(stored.motorPwm)) {
    for (let i = 0; i < 6; i++) motorPwm[i] = Math.round(num(stored.motorPwm[i], 0, 254, d.motorPwm[i]));
  }

  const nodeOverrides: NodeOverrides = {};
  if (isObj(stored.nodeOverrides)) {
    for (const kind of ['V4', 'V6'] as const) {
      const src = stored.nodeOverrides[kind];
      if (!isObj(src)) continue;
      const out: Partial<Record<MotorId, string>> = {};
      for (const m of [1, 2, 3, 4, 5, 6] as const) {
        const node = src[String(m)];
        if (typeof node === 'string' && /^[\w.-]{1,40}$/.test(node)) out[m] = node;
      }
      if (Object.keys(out).length > 0) nodeOverrides[kind] = out;
    }
  }

  const simParams: SimParamOverrides = {};
  if (isObj(stored.simParams)) {
    for (const kind of ['V4', 'V6'] as const) {
      const clean = sanitizeSimParams(stored.simParams[kind]);
      if (Object.keys(clean).length > 0) simParams[kind] = clean;
    }
  }

  const lastKind: SubmarineKind = stored.lastKind === 'V6' ? 'V6' : 'V4';
  return {
    version: 1,
    bindings,
    sendRateHz: clampSendRate(lastKind, num(stored.sendRateHz, 1, 100, d.sendRateHz)),
    motorPwm,
    pumpLimit: Math.round(num(stored.pumpLimit, 0, 254, d.pumpLimit)),
    pumpMin: Math.round(num(stored.pumpMin, 0, 254, d.pumpMin)),
    linkFwdPair: bool(stored.linkFwdPair, d.linkFwdPair),
    linkBackPair: bool(stored.linkBackPair, d.linkBackPair),
    lastKind,
    lastPort: typeof stored.lastPort === 'string' ? stored.lastPort : null,
    lastBaud: num(stored.lastBaud, 300, 2_000_000, d.lastBaud),
    lastMission: str(stored.lastMission, d.lastMission).slice(0, 80),
    nodeOverrides,
    cameraDeviceId: typeof stored.cameraDeviceId === 'string' ? stored.cameraDeviceId : null,
    twinMode: stored.twinMode === 'plan' ? 'plan' : '3d',
    language: isLang(stored.language) ? stored.language : d.language,
    simParams,
  };
}

/** Přiřazení motor → uzel 3D modelu: výchozí z profilu + přepsání uživatelem. */
export function resolveNodeMap(kind: SubmarineKind, overrides: NodeOverrides): Partial<Record<MotorId, string>> {
  return { ...PROFILES[kind].model.thrusterNodeByMotor, ...(overrides[kind] ?? {}) };
}

/**
 * Přiřadí motoru uzel. Pokud uzel už patří jinému motoru, motory si uzly vymění,
 * aby žádný uzel nebyl přiřazen dvakrát.
 */
export function assignNode(
  kind: SubmarineKind,
  overrides: NodeOverrides,
  motor: MotorId,
  node: string,
): NodeOverrides {
  const current = resolveNodeMap(kind, overrides);
  const next: Partial<Record<MotorId, string>> = { ...current };
  const previous = current[motor];
  for (const key of Object.keys(current)) {
    const other = Number(key) as MotorId;
    if (other === motor || current[other] !== node) continue;
    if (previous) next[other] = previous;
    else delete next[other];
  }
  next[motor] = node;
  return { ...overrides, [kind]: next };
}
