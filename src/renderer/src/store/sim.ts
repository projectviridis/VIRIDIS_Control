/**
 * Stav tréninkového simulátoru v rendereru. Fyzika běží v hlavním procesu a posílá `SimState` ~30× za sekundu.
 * Aby se React nepřekresloval 30× za sekundu, jsou dvě vrstvy:
 *  - `simBuffer` (mutable, bez Reactu): poslední dva stavy a čas jejich příjmu, čte ho každý snímek 3D scény;
 *  - zustand store: zpomalený stav (≤ ~10 Hz, ihned při události / změně fáze) pro HUD, stopa, události pro toasty.
 */
import { create } from 'zustand';
import { ROBO2027, type Vec3 } from '@shared/sim/course';
import type { SimEvent, SimState } from '@shared/sim/types';
import { quatFromHeading } from '@shared/sim/vec';

export type SimView = 'onboard' | 'chase' | 'top';
export const SIM_VIEWS: readonly SimView[] = ['onboard', 'chase', 'top'];

/** Dvojice posledních stavů pro interpolaci ve 3D scéně (čte se v `useFrame`). */
export const simBuffer: { prev: SimState | null; next: SimState | null; prevAt: number; nextAt: number } = {
  prev: null,
  next: null,
  prevAt: 0,
  nextAt: 0,
};

export interface SimToast {
  id: number;
  ev: SimEvent;
  /** `Date.now()` vzniku. */
  at: number;
}

/** Stopa: nejvýš ~90 s, bod každých ≥ 0,25 s a ≥ 4 cm. */
const TRAIL_MAX_POINTS = 360;
const TRAIL_MIN_DT_S = 0.25;
const TRAIL_MIN_STEP_M = 0.04;
const PUBLISH_MS = 100;
const MAX_TOASTS = 4;

interface SimStore {
  /** Poslední stav (zpomalený, ≤ ~10 Hz). */
  state: SimState | null;
  /** Přišel aspoň jeden stav z hlavního procesu. */
  received: boolean;
  trail: Vec3[];
  toasts: SimToast[];
  view: SimView;
  /** Kartu s výsledky jízdy uživatel zavřel (do další dokončené jízdy). */
  resultsDismissed: boolean;
  /** Zvyšuje se při každém novém dotyku (restart červeného záblesku). */
  flashId: number;
  /** Proud z plátna 3D scény pro nahrávání videa (jen když scéna běží). */
  canvasStream: MediaStream | null;
  setView(v: SimView): void;
  cycleView(): void;
  dismissResults(): void;
  setCanvasStream(s: MediaStream | null): void;
  reset(): void;
}

export const useSim = create<SimStore>((set, get) => ({
  state: null,
  received: false,
  trail: [],
  toasts: [],
  view: 'onboard',
  resultsDismissed: false,
  flashId: 0,
  canvasStream: null,
  setView: (view) => set({ view }),
  cycleView: () => set({ view: SIM_VIEWS[(SIM_VIEWS.indexOf(get().view) + 1) % SIM_VIEWS.length] }),
  dismissResults: () => set({ resultsDismissed: true }),
  setCanvasStream: (canvasStream) => set({ canvasStream }),
  reset: () => {
    simBuffer.prev = simBuffer.next = null;
    lastPublish = 0;
    lastTrailT = -1;
    set({ state: null, received: false, trail: [], toasts: [], resultsDismissed: false, flashId: 0 });
  },
}));

/** Snímkový režim: skutečné stavy se ignorují (drží se syntetický). */
let frozen = false;
let lastPublish = 0;
let lastTrailT = -1;
let toastId = 1;

const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Zpracuje stav z hlavního procesu (nebo synteticky ve snímkovém režimu). */
export function ingestSimState(s: SimState, now = performance.now(), synthetic = false): void {
  if (frozen && !synthetic) return;
  const before = simBuffer.next;
  // skok v čase nebo poloze (reset, start jízdy) se neinterpoluje
  const jump = !before || s.t < before.t - 0.05 || dist3(s.rov.pos, before.rov.pos) > 1;
  simBuffer.prev = jump ? s : before;
  simBuffer.prevAt = jump ? now : simBuffer.nextAt;
  simBuffer.next = s;
  simBuffer.nextAt = now;

  const st = useSim.getState();
  const prevState = st.state;
  const patch: Partial<SimStore> = {};

  // stopa
  let trail = st.trail;
  const reset = jump || (prevState && prevState.run.phase !== 'ready' && s.run.phase === 'ready');
  if (reset) {
    trail = [];
    lastTrailT = -1;
  }
  const last = trail[trail.length - 1];
  if (!last || (s.t - lastTrailT >= TRAIL_MIN_DT_S && dist3(last, s.rov.pos) >= TRAIL_MIN_STEP_M)) {
    trail = trail.length >= TRAIL_MAX_POINTS ? [...trail.slice(1), s.rov.pos] : [...trail, s.rov.pos];
    lastTrailT = s.t;
    patch.trail = trail;
  } else if (reset) patch.trail = trail;

  // události → toasty
  const fresh = s.events.filter((e) => e.type !== 'run' || e.phase === 'running');
  if (fresh.length > 0) {
    const at = Date.now();
    patch.toasts = [...st.toasts, ...fresh.map((ev) => ({ id: toastId++, ev, at }))].slice(-MAX_TOASTS);
  }

  if (s.touching && !prevState?.touching) patch.flashId = st.flashId + 1;
  if (s.run.phase !== 'finished' && st.resultsDismissed) patch.resultsDismissed = false;

  const publish =
    !prevState ||
    now - lastPublish >= PUBLISH_MS ||
    s.events.length > 0 ||
    s.run.phase !== prevState.run.phase ||
    s.touching !== prevState.touching ||
    s.courseSeed !== prevState.courseSeed;
  if (publish) {
    lastPublish = now;
    patch.state = s;
    patch.received = true;
  }
  if (Object.keys(patch).length > 0) useSim.setState(patch);
}

/** Přihlásí odběr stavů simulátoru z hlavního procesu; vrací odhlášení. */
export function startSimFeed(): () => void {
  let off: (() => void) | null = null;
  try {
    off = window.viridis.sim?.onState((s) => ingestSimState(s)) ?? null;
  } catch {
    off = null;
  }
  return () => {
    off?.();
    useSim.getState().reset();
  };
}

// ---- příkazy (hlavní proces je může zatím odmítnout; UI kvůli tomu nespadne) ----

const safe = (fn: () => Promise<unknown> | undefined): void => {
  try {
    void fn()?.catch(() => undefined);
  } catch {
    // simulátor v hlavním procesu ještě neodpovídá
  }
};

export const simActions = {
  startRun: () => safe(() => window.viridis.sim.startRun()),
  stopRun: () => safe(() => window.viridis.sim.stopRun()),
  reset: () => safe(() => window.viridis.sim.reset()),
  /** Zapne posun překážek (náhodný seed) nebo vypne (null). */
  setJitter: (on: boolean) => safe(() => window.viridis.sim.setJitter(on ? Math.floor(Math.random() * 0xffffffff) >>> 0 || 1 : null)),
};

// ============================================================================================
// SNÍMKOVÝ REŠERŽ (jen VIRIDIS_SNAPSHOT) – DOČASNÉ, ODSTRANITELNÉ
// Dokud hlavní proces neposílá skutečné stavy simulátoru, ve snímkovém režimu se po chvíli vyrobí
// jeden statický stav na startu trati, aby šla scéna a HUD zkontrolovat na snímcích.
// Smazat: tuto sekci a volání `startSnapshotFallback` v App.tsx.
// ============================================================================================

export type SnapshotVariant = 'running' | 'finished' | 'toast';

/** Statický stav na startu trati s rozpracovanou (nebo dokončenou) jízdou (pro snímky). */
function syntheticState(kind: 'V4' | 'V6', variant: SnapshotVariant): SimState {
  const c = ROBO2027;
  const finished = variant === 'finished';
  return {
    t: 62,
    kind,
    rov: { pos: c.start.pos, quat: quatFromHeading(c.start.headingDeg) },
    vel: [0, 0, 0],
    angVel: [0, 0, 0],
    thrust: [0.45, 0.2, 0, 0, 0.2, 0.45],
    ballastMl: 50,
    pumping: 'off',
    failsafe: false,
    pucks: c.plate.pucks.map((p) => ({ pos: p.base, quat: [0, 0, 0, 1] as [number, number, number, number] })),
    touching: null,
    events:
      variant === 'toast'
        ? [
            { t: 62, type: 'progress', item: 'slalomPole', index: 1 },
            { t: 62, type: 'contact', owner: 'tunnel' },
          ]
        : [],
    courseSeed: null,
    run: {
      phase: finished ? 'finished' : 'running',
      elapsedS: finished ? 412.6 : 83.4,
      limitS: c.rules.runTimeS,
      progress: finished
        ? {
            startGate: true,
            slalom: { entry: true, polesDone: 3, polesTotal: 3, exit: true, done: true },
            tunnel: true,
            objectsInTarget: [true, true, false],
            dockHoldS: 30,
            dock: true,
          }
        : {
            startGate: true,
            slalom: { entry: true, polesDone: 1, polesTotal: 3, exit: false, done: false },
            tunnel: false,
            objectsInTarget: [false, false, false],
            dockHoldS: 0,
            dock: false,
          },
      contacts: finished ? 2 : 1,
      penalty: finished ? 4 : 2,
      score: finished ? 63.2 : 17.2,
      scoreBreakdown: finished
        ? { startGate: 10, slalom: 10, tunnel: 10, objects: 20, dock: 15, compactness: 9.2, penalty: 4 }
        : { startGate: 10, slalom: 0, tunnel: 0, objects: 0, dock: 0, compactness: 9.2, penalty: 2 },
      endReason: finished ? 'docked' : null,
      jitterSeed: null,
    },
  };
}

/**
 * Ve snímkovém režimu dosadí statický stav. Bez `variant` jen když do `delayMs` nepřijde žádný skutečný stav;
 * s `variant` skutečné stavy od té chvíle ignoruje (jinak by je přepisovaly).
 */
export function startSnapshotFallback(kind: 'V4' | 'V6', variant: SnapshotVariant | null = null, delayMs = 1500): void {
  setTimeout(() => {
    if (variant) {
      frozen = true;
      ingestSimState(syntheticState(kind, variant), performance.now(), true);
    } else if (!useSim.getState().received) ingestSimState(syntheticState(kind, 'running'), performance.now(), true);
  }, variant === 'toast' ? 5000 : delayMs);
}
