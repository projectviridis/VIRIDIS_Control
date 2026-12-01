import { create } from 'zustand';
import { IDLE_RECORDING, type RecordingStatus } from '@shared/ipc';

interface RecordingState {
  status: RecordingStatus;
  /** Id naposledy nahrávané mise (zůstává i po odpojení: úvodní obrazovka ji zvýrazní). */
  lastMissionId: string | null;
  /** Právě se nahrává video segment (kontrolka REC). */
  videoActive: boolean;
  setStatus(status: RecordingStatus): void;
  setVideoActive(active: boolean): void;
}

export const useRecording = create<RecordingState>((set, get) => ({
  status: IDLE_RECORDING,
  lastMissionId: null,
  videoActive: false,
  setStatus: (status) => set({ status, lastMissionId: status.missionId ?? get().lastMissionId }),
  setVideoActive: (videoActive) => set({ videoActive }),
}));
