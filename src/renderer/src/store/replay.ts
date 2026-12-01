import { create } from 'zustand';
import type { MissionMeta } from '@shared/missions';
import { parseReplaySim, type ReplaySim } from '../lib/simReplay';
import { alarmTimeline, buildIndex, stateAt, type AlarmInterval, type ReplayIndex, type ReplayState } from '@shared/replay';

export interface LoadedMission {
  meta: MissionMeta;
  index: ReplayIndex;
  /** Intervaly alarmů rekonstruované stejnou funkcí jako živý HUD (vzorkování po 250 ms). */
  alarms: AlarmInterval[];
  durationMs: number;
  droppedLines: number;
  /** Záznamy simulátoru (poloha, události trati); null = mise ze skutečné ponorky. */
  sim: ReplaySim | null;
}

export const SPEEDS = [0.5, 1, 2, 4, 8] as const;

interface ReplayStore {
  loaded: LoadedMission | null;
  loading: boolean;
  error: string | null;
  /** Poloha kurzoru v ms od začátku mise. */
  t: number;
  playing: boolean;
  speed: number;
  /** Rekonstruovaný stav v čase `t`. */
  state: ReplayState | null;
  load(id: string): Promise<boolean>;
  unload(): void;
  seek(t: number): void;
  setPlaying(playing: boolean): void;
  togglePlay(): void;
  setSpeed(speed: number): void;
}

export const useReplay = create<ReplayStore>((set, get) => ({
  loaded: null,
  loading: false,
  error: null,
  t: 0,
  playing: false,
  speed: 1,
  state: null,

  async load(id) {
    set({ loading: true, error: null, playing: false });
    try {
      const res = await window.viridis.loadMission(id);
      if (!res.ok) {
        set({ loading: false, loaded: null, state: null, error: res.error });
        return false;
      }
      const { meta, events, droppedLines } = res.data;
      const durationMs = meta.summary?.durationMs ?? 0;
      const index = buildIndex(meta.kind, events, durationMs);
      const loaded: LoadedMission = { meta, index, alarms: alarmTimeline(index), durationMs: index.durationMs, droppedLines, sim: parseReplaySim(events) };
      set({ loaded, loading: false, error: null, t: 0, state: stateAt(index, 0) });
      return true;
    } catch (e) {
      set({ loading: false, loaded: null, state: null, error: e instanceof Error ? e.message : String(e) });
      return false;
    }
  },

  unload: () => set({ loaded: null, state: null, t: 0, playing: false, error: null, loading: false }),

  seek(t) {
    const { loaded } = get();
    if (!loaded) return;
    const clamped = Math.max(0, Math.min(loaded.durationMs, t));
    set({ t: clamped, state: stateAt(loaded.index, clamped) });
  },

  setPlaying: (playing) => set({ playing }),

  togglePlay() {
    const { loaded, playing, t } = get();
    if (!loaded) return;
    if (!playing && t >= loaded.durationMs) get().seek(0);
    set({ playing: !playing });
  },

  setSpeed: (speed) => set({ speed }),
}));
