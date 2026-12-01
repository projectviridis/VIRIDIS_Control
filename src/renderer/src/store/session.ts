import { create } from 'zustand';
import {
  CLOSED_LINK_STATUS,
  type ConnectTarget,
  type LinkStatus,
} from '@shared/ipc';
import {
  PROFILES,
  type ControlAction,
  type ExtPressureFrame,
  type InboundFrame,
  type PidFrame,
  type SubmarineKind,
  type TelemetryFrame,
} from '@shared/protocol';
import { clampSendRate } from '@shared/settings';
import { BLUR_ALARM_MS, CRC_WINDOW_MS, crcWindowRate, type CrcSample } from '@shared/alarms';
import { stopVideoRecording } from '../lib/videoRecorder';
import { useSettings } from './settings';
import { useUi } from './ui';

export { crcWindowRate, type CrcSample };

interface SessionState {
  kind: SubmarineKind | null;
  mission: string;
  diveStartedAt: number;
  telemetry: TelemetryFrame | null;
  telemetryAt: number | null;
  ext: ExtPressureFrame | null;
  extAt: number | null;
  pid: PidFrame | null;
  /** Svislá rychlost [m/s], kladná = klesání (jen V4, z hloubky). */
  verticalSpeed: number | null;
  link: LinkStatus;
  crcSamples: CrcSample[];
  pressed: ControlAction[];
  pumpSince: number | null;
  blurAlarmUntil: number;
  connecting: boolean;
  connectError: string | null;

  connect(kind: SubmarineKind, target: ConnectTarget, mission: string): Promise<boolean>;
  disconnect(): Promise<void>;
  ingestFrame(frame: InboundFrame): void;
  setLink(status: LinkStatus): void;
  press(action: ControlAction): void;
  release(action: ControlAction): void;
  /** Uvolní všechny klávesy (blur okna, odchod z ponoru). `blurred` zapne alarm. */
  releaseAll(blurred?: boolean): void;
}

const initial = {
  kind: null,
  mission: '',
  diveStartedAt: 0,
  telemetry: null,
  telemetryAt: null,
  ext: null,
  extAt: null,
  pid: null,
  verticalSpeed: null,
  link: CLOSED_LINK_STATUS,
  crcSamples: [],
  pressed: [],
  pumpSince: null,
  blurAlarmUntil: 0,
  connecting: false,
  connectError: null,
} satisfies Partial<SessionState>;

const pumpActive = (pressed: readonly ControlAction[]) => {
  const i = pressed.includes('i');
  const k = pressed.includes('k');
  return i !== k;
};

export const useSession = create<SessionState>((set, get) => ({
  ...initial,

  async connect(kind, target, mission) {
    set({ connecting: true, connectError: null });
    const { settings } = useSettings.getState();
    const res = await window.viridis.connect({
      kind,
      target,
      sendRateHz: clampSendRate(kind, settings.sendRateHz),
      pumpMin: settings.pumpMin,
      mission,
    });
    if (!res.ok) {
      set({ connecting: false, connectError: res.error });
      return false;
    }
    set({
      ...initial,
      kind,
      mission,
      diveStartedAt: Date.now(),
    });
    useUi.getState().setScreen('dive');
    return true;
  },

  async disconnect() {
    get().releaseAll();
    // poslední kousky videa musí dojít dřív, než hlavní proces misi uzavře
    await stopVideoRecording();
    await window.viridis.disconnect();
    useUi.setState({ screen: 'home', drawerOpen: false, helpOpen: false, selectedNode: null });
    set({ ...initial });
  },

  ingestFrame(frame) {
    const now = Date.now();
    switch (frame.type) {
      case 'telemetry':
        set({ telemetry: frame, telemetryAt: now });
        break;
      case 'extPressure': {
        const prev = get();
        let vs = prev.verticalSpeed;
        if (prev.ext && prev.extAt) {
          const dt = (now - prev.extAt) / 1000;
          if (dt > 0.05) {
            const inst = (frame.depthM - prev.ext.depthM) / dt;
            vs = vs === null ? inst : vs * 0.6 + inst * 0.4;
          }
        }
        set({ ext: frame, extAt: now, verticalSpeed: vs });
        break;
      }
      case 'pid':
        set({ pid: frame });
        break;
    }
  },

  setLink(status) {
    const now = Date.now();
    const samples = [...get().crcSamples, { t: now, frames: status.rxFrames, errors: status.checksumErrors }].filter(
      (s) => now - s.t <= CRC_WINDOW_MS + 2000,
    );
    set({ link: status, crcSamples: samples });
  },

  press(action) {
    const { pressed } = get();
    if (pressed.includes(action)) return;
    const next = [...pressed, action];
    set({ pressed: next, pumpSince: pumpActive(next) ? (get().pumpSince ?? Date.now()) : null });
  },

  release(action) {
    const { pressed } = get();
    if (!pressed.includes(action)) return;
    const next = pressed.filter((a) => a !== action);
    set({ pressed: next, pumpSince: pumpActive(next) ? get().pumpSince : null });
  },

  releaseAll(blurred = false) {
    const { pressed, blurAlarmUntil } = get();
    set({
      pressed: [],
      pumpSince: null,
      blurAlarmUntil: blurred && pressed.length > 0 ? Date.now() + BLUR_ALARM_MS : blurAlarmUntil,
    });
  },
}));

/** Zatím neznámý profil pro UI mimo ponor – pomocná zkratka. */
export const profileOf = (kind: SubmarineKind | null) => (kind ? PROFILES[kind] : null);
