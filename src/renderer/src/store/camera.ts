import { create } from 'zustand';
import type { MsgKey } from '@shared/i18n';
import { useSettings } from './settings';

/** Chyba kamery: klíč překladu (renderer ho přeloží podle aktuálního jazyka) nebo hotový text z prohlížeče. */
export type CameraError = { key: MsgKey } | { text: string };

interface CameraState {
  stream: MediaStream | null;
  devices: MediaDeviceInfo[];
  error: CameraError | null;
  starting: boolean;
  refresh(): Promise<void>;
  start(deviceId?: string | null): Promise<void>;
  stop(): void;
}

const describe = (e: unknown): CameraError => {
  if (e instanceof DOMException) {
    if (e.name === 'NotFoundError') return { key: 'camera.err.notFound' };
    if (e.name === 'NotAllowedError') return { key: 'camera.err.denied' };
    if (e.name === 'NotReadableError') return { key: 'camera.err.busy' };
  }
  return { text: e instanceof Error ? e.message : String(e) };
};

export const useCamera = create<CameraState>((set, get) => ({
  stream: null,
  devices: [],
  error: null,
  starting: false,

  async refresh() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      set({ devices: all.filter((d) => d.kind === 'videoinput') });
    } catch (e) {
      set({ error: describe(e) });
    }
  },

  async start(deviceId) {
    get().stop();
    set({ starting: true, error: null });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: deviceId ? { deviceId: { exact: deviceId } } : true,
        audio: false,
      });
      const used = stream.getVideoTracks()[0]?.getSettings().deviceId ?? deviceId ?? null;
      if (used) useSettings.getState().update({ cameraDeviceId: used });
      set({ stream, starting: false });
      await get().refresh();
    } catch (e) {
      set({ starting: false, error: describe(e) });
    }
  },

  stop() {
    get().stream?.getTracks().forEach((t) => t.stop());
    set({ stream: null });
  },
}));
