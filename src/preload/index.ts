import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC, type ViridisApi } from '../shared/ipc';
import { SIM_IPC } from '../shared/sim/types';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const handler = (_e: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const api: ViridisApi = {
  listPorts: () => ipcRenderer.invoke(IPC.listPorts),
  connect: (req) => ipcRenderer.invoke(IPC.connect, req),
  disconnect: () => ipcRenderer.invoke(IPC.disconnect),
  sendControl: (state) => ipcRenderer.send(IPC.control, state),
  setSendRate: (hz) => ipcRenderer.invoke(IPC.setSendRate, hz),
  setPid: (pid) => ipcRenderer.invoke(IPC.setPid, pid),
  readPid: () => ipcRenderer.invoke(IPC.readPid),
  setPumpMin: (value) => ipcRenderer.invoke(IPC.setPumpMin, value),
  calibrateBmi: () => ipcRenderer.invoke(IPC.calibrateBmi),
  tareDepth: () => ipcRenderer.invoke(IPC.tareDepth),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  saveSettings: (patch) => ipcRenderer.invoke(IPC.saveSettings, patch),
  getBootConfig: () => ipcRenderer.invoke(IPC.bootConfig),
  listMissions: () => ipcRenderer.invoke(IPC.listMissions),
  loadMission: (id) => ipcRenderer.invoke(IPC.loadMission, id),
  deleteMission: (id) => ipcRenderer.invoke(IPC.deleteMission, id),
  openMissionFolder: (id) => ipcRenderer.invoke(IPC.openMissionFolder, id),
  exportMissionCsv: (id) => ipcRenderer.invoke(IPC.exportMissionCsv, id),
  recVideoStart: () => ipcRenderer.invoke(IPC.recVideoStart),
  recVideoChunk: (file, data) => ipcRenderer.send(IPC.recVideoChunk, file, data),
  recVideoStop: (file) => ipcRenderer.invoke(IPC.recVideoStop, file),
  onFrame: (cb) => subscribe(IPC.frame, cb),
  onLinkStatus: (cb) => subscribe(IPC.linkStatus, cb),
  onRecording: (cb) => subscribe(IPC.recording, cb),
  onWindowFocus: (cb) => subscribe(IPC.windowFocus, cb),
  logError: (report) => ipcRenderer.send(IPC.logError, report),
  openLogs: () => ipcRenderer.invoke(IPC.openLogs),
  sim: {
    onState: (cb) => subscribe(SIM_IPC.state, cb),
    startRun: () => ipcRenderer.invoke(SIM_IPC.startRun),
    stopRun: () => ipcRenderer.invoke(SIM_IPC.stopRun),
    reset: () => ipcRenderer.invoke(SIM_IPC.reset),
    setJitter: (seed) => ipcRenderer.invoke(SIM_IPC.setJitter, seed),
    setParams: (p) => ipcRenderer.invoke(SIM_IPC.setParams, p),
    getParams: () => ipcRenderer.invoke(SIM_IPC.getParams),
  },
};

contextBridge.exposeInMainWorld('viridis', api);
