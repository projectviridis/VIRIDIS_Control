/** Rozbor jízdy v simulátoru: stopa a postup z mission záznamů `sim` / `simEvt` (parsuje se přímo z událostí mise). */
import type { MissionEvent, SimEvtEvent, SimPoseEvent } from '@shared/missions';
import type { Vec3 } from '@shared/sim/course';
import type { RunProgress } from '@shared/sim/types';

export interface ReplaySim {
  /** Polohy ponorky (~10 Hz) seřazené podle času mise. */
  poses: SimPoseEvent[];
  /** Události trati seřazené podle času mise. */
  evts: SimEvtEvent[];
  /** Polohy jako pole pro stopu. */
  track: Vec3[];
}

/** Vytáhne z událostí mise záznamy simulátoru; null = mise žádné nemá. */
export function parseReplaySim(events: readonly MissionEvent[]): ReplaySim | null {
  const poses: SimPoseEvent[] = [];
  const evts: SimEvtEvent[] = [];
  for (const e of events) {
    if (e.k === 'sim') poses.push(e);
    else if (e.k === 'simEvt') evts.push(e);
  }
  if (poses.length === 0 && evts.length === 0) return null;
  poses.sort((a, b) => a.t - b.t);
  evts.sort((a, b) => a.t - b.t);
  return { poses, evts, track: poses.map((p) => p.pos) };
}

/** Index posledního prvku s `t <= tMs` (půlení intervalu); -1 = žádný. */
export function lastIndexAtOrBefore(items: readonly { t: number }[], tMs: number): number {
  let lo = 0;
  let hi = items.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid].t <= tMs) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

const emptyProgress = (objectCount: number): RunProgress => ({
  startGate: false,
  slalom: { entry: false, polesDone: 0, polesTotal: 3, exit: false, done: false },
  tunnel: false,
  objectsInTarget: Array.from({ length: objectCount }, () => false),
  dockHoldS: 0,
  dock: false,
});

/**
 * Postup jízdy z událostí do času `tMs` (čtení záznamu nemá po ruce stav hlavního procesu).
 * Jedna mise může mít víc jízd: nový start nebo návrat na start postup vynuluje.
 */
export function progressFromEvents(evts: readonly SimEvtEvent[], tMs: number, objectCount = 3): RunProgress {
  let p = emptyProgress(objectCount);
  for (const { t, ev } of evts) {
    if (t > tMs) break;
    if (ev.type === 'run' && (ev.phase === 'ready' || ev.phase === 'free')) p = emptyProgress(objectCount);
    if (ev.type !== 'progress') continue;
    switch (ev.item) {
      case 'startGate':
        p.startGate = true;
        break;
      case 'slalomEntry':
        // nový vjezd = slalom od začátku (předchozí pokus se počítá znovu)
        p.slalom.entry = true;
        p.slalom.polesDone = 0;
        break;
      case 'slalomPole':
        p.slalom.polesDone = Math.min(p.slalom.polesTotal, p.slalom.polesDone + 1);
        break;
      case 'slalomExit':
        p.slalom.exit = true;
        break;
      case 'slalom':
        p.slalom.done = true;
        break;
      case 'tunnel':
        p.tunnel = true;
        break;
      case 'object':
        if (ev.index !== undefined && ev.index < objectCount) p.objectsInTarget[ev.index] = true;
        break;
      case 'dock':
        p.dock = true;
        p.dockHoldS = 30;
        break;
    }
  }
  return p;
}
