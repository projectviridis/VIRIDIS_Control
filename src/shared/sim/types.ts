/**
 * Rozhraní mezi fyzikální simulací (hlavní proces) a vykreslováním bazénu (renderer).
 * Fyzika je jediný zdroj pravdy; renderer jen interpoluje stavy, které dostává ~30× za sekundu.
 */
import type { CourseElementId, Vec3 } from './course';
import type { SimParams } from './params';

/** Kvaternion [x, y, z, w] – otočení tělesové soustavy do světové. */
export type Quat = [number, number, number, number];

export interface BodyPose {
  pos: Vec3;
  quat: Quat;
}

/** Postup jízdy – odpovídá bodovacím položkám z pravidel (4.2). */
export interface RunProgress {
  startGate: boolean;
  slalom: {
    entry: boolean;
    /** Kolik slalomových sloupků je správně objeto (střídavě). */
    polesDone: number;
    polesTotal: number;
    exit: boolean;
    done: boolean;
  };
  tunnel: boolean;
  /** Které objekty leží celé v cíli (pořadí jako course.plate.pucks). */
  objectsInTarget: boolean[];
  /** Jak dlouho je ponorka nepřetržitě celá v doku [s]. */
  dockHoldS: number;
  /** Ponorka je celá v doku (odpočet běží jen v klidu a ve stálé hloubce). */
  dockInside?: boolean;
  dock: boolean;
}

export type RunPhase = 'free' | 'ready' | 'running' | 'finished';
export type RunEndReason = 'docked' | 'timeout' | 'stopped' | 'reset';

export interface RunState {
  /** free = volné ježdění bez hodnocení; ready = postaveno na start, čeká na pohyb; running; finished. */
  phase: RunPhase;
  /** Uplynulý čas jízdy [s] (hodiny běží od startu jízdy). */
  elapsedS: number;
  limitS: number;
  progress: RunProgress;
  contacts: number;
  penalty: number;
  /** Body bez prezentace: trať + objekty + dok + kompaktnost − penalizace (min. 0). */
  score: number;
  scoreBreakdown: { startGate: number; slalom: number; tunnel: number; objects: number; dock: number; compactness: number; penalty: number };
  endReason: RunEndReason | null;
  /** Seed posunu překážek (null = přesně podle výkresu). */
  jitterSeed: number | null;
}

export type SimEvent =
  | { t: number; type: 'contact'; owner: CourseElementId }
  | { t: number; type: 'progress'; item: 'startGate' | 'slalomEntry' | 'slalomPole' | 'slalomExit' | 'slalom' | 'tunnel' | 'object' | 'dock'; index?: number }
  | { t: number; type: 'run'; phase: RunPhase; reason?: RunEndReason };

/** Stav posílaný rendereru (~30 Hz). */
export interface SimState {
  /** Simulační čas [s]. */
  t: number;
  kind: 'V4' | 'V6';
  rov: BodyPose;
  /** Rychlost ve světové soustavě [m/s] a úhlová rychlost v tělesové [rad/s]. */
  vel: Vec3;
  angVel: Vec3;
  /** Skutečný tah trysek 0..1 po roztočení (index = motor − 1). */
  thrust: number[];
  ballastMl: number;
  pumping: 'in' | 'out' | 'off';
  /** Firmware je ve failsafe (žádný příkaz v limitu) – motory stojí. */
  failsafe: boolean;
  pucks: BodyPose[];
  /** Právě probíhající dotyk s překážkou (pro zvýraznění). */
  touching: CourseElementId | null;
  run: RunState;
  /** Události od minulého stavu (kontakty, splněné úkoly). */
  events: SimEvent[];
  /** Seed posunu překážek, se kterým scéna kreslí trať (null = podle výkresu). */
  courseSeed: number | null;
}

/** Kanály IPC simulátoru. */
export const SIM_IPC = {
  state: 'sim:state',
  /** Postaví ponorku na start a připraví hodnocenou jízdu (hodiny se spustí prvním příkazem k pohybu). */
  startRun: 'sim:start-run',
  /** Ukončí hodnocenou jízdu (tým to vzdává). */
  stopRun: 'sim:stop-run',
  /** Vrátí ponorku na start bez hodnocení. */
  reset: 'sim:reset',
  /** Zapne/vypne posun překážek v toleranci ±100 mm (null = podle výkresu, číslo = seed). */
  setJitter: 'sim:set-jitter',
  setParams: 'sim:set-params',
  getParams: 'sim:get-params',
} as const;

/** Část `window.viridis` pro simulátor (implementuje preload). */
export interface SimApi {
  onState(cb: (s: SimState) => void): () => void;
  startRun(): Promise<void>;
  stopRun(): Promise<void>;
  reset(): Promise<void>;
  setJitter(seed: number | null): Promise<void>;
  setParams(p: Partial<SimParams>): Promise<SimParams>;
  getParams(): Promise<SimParams | null>;
}
