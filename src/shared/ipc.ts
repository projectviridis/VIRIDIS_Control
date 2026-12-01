/** Společné typy a kanály IPC mezi main, preload a rendererem. */
import type { ControlAction, InboundFrame, PidValues, SubmarineKind } from './protocol';
import type { MissionData, MissionListItem } from './missions';
import type { Settings } from './settings';
import type { SimApi } from './sim/types';

export const IPC = {
  listPorts: 'link:list-ports',
  connect: 'link:connect',
  disconnect: 'link:disconnect',
  control: 'link:control',
  setSendRate: 'link:set-send-rate',
  setPid: 'cmd:set-pid',
  readPid: 'cmd:read-pid',
  setPumpMin: 'cmd:set-pump-min',
  calibrateBmi: 'cmd:calibrate-bmi',
  tareDepth: 'cmd:tare-depth',
  getSettings: 'settings:get',
  saveSettings: 'settings:save',
  bootConfig: 'app:boot-config',
  listMissions: 'missions:list',
  loadMission: 'missions:load',
  deleteMission: 'missions:delete',
  openMissionFolder: 'missions:open-folder',
  exportMissionCsv: 'missions:export-csv',
  recVideoStart: 'rec:video-start',
  recVideoChunk: 'rec:video-chunk',
  recVideoStop: 'rec:video-stop',
  frame: 'evt:frame',
  recording: 'evt:recording',
  linkStatus: 'evt:link-status',
  windowFocus: 'evt:window-focus',
  logError: 'app:log-error',
  openLogs: 'app:open-logs',
} as const;

/** Chyba z UI pro log hlavního procesu. */
export interface UiErrorReport {
  /** Kde (název ErrorBoundary nebo „window“). */
  where: string;
  message: string;
  stack?: string;
  componentStack?: string;
}

export interface PortInfo {
  path: string;
  /** Čitelný popis (výrobce / čip), pokud ho systém dává. */
  label: string;
}

export interface SerialAvailability {
  available: boolean;
  /** Proč není sériový port k dispozici (např. nativní modul nejde načíst). */
  reason?: string;
}

export type ConnectTarget = { type: 'sim' } | { type: 'serial'; path: string; baud: number };

export interface ConnectRequest {
  kind: SubmarineKind;
  target: ConnectTarget;
  sendRateHz: number;
  /** Minimum PWM čerpadla, které se po prvním řídicím rámci pošle ponorce V6. */
  pumpMin: number;
  /** Název mise (jde do názvu složky se záznamem). */
  mission?: string;
}

export type CommandResult = { ok: true } | { ok: false; error: string };

/** Stav ovládání, který renderer průběžně posílá (heartbeat). */
export interface ControlState {
  pressed: ControlAction[];
  /** PWM motorů 1..6 (0–254). */
  motorPwm: number[];
  pumpLimit: number;
}

export interface LinkStatus {
  open: boolean;
  simulated: boolean;
  kind: SubmarineKind | null;
  port: string | null;
  baud: number | null;
  sendRateHz: number;
  /** Naměřená frekvence odesílaných řídicích rámců. */
  txHz: number;
  commandsSent: number;
  rxFrames: number;
  checksumErrors: number;
  droppedBytes: number;
  /** Poslední chyba zápisu / linky (null = v pořádku). */
  linkError: string | null;
  /** Hlavní proces ignoruje stisknuté klávesy (blur okna nebo ticho z rendereru). */
  controlGated: boolean;
}

export const CLOSED_LINK_STATUS: LinkStatus = {
  open: false,
  simulated: false,
  kind: null,
  port: null,
  baud: null,
  sendRateHz: 10,
  txHz: 0,
  commandsSent: 0,
  rxFrames: 0,
  checksumErrors: 0,
  droppedBytes: 0,
  linkError: null,
  controlGated: false,
};

/** Stav záznamu mise (hlavní proces ho hlásí rendereru). */
export interface RecordingStatus {
  /** Záznam právě běží (zapisuje se do složky mise). */
  active: boolean;
  /** Id mise, která se právě nahrává nebo se naposledy nahrála. */
  missionId: string | null;
  /** Chyba zápisu: záznam se vypnul, ponor a ovládání běží dál. */
  error: string | null;
}

export const IDLE_RECORDING: RecordingStatus = { active: false, missionId: null, error: null };

export type VideoStartResult = { ok: true; file: string } | { ok: false; error: string };
export type LoadMissionResult = { ok: true; data: MissionData } | { ok: false; error: string };
export type ExportResult = { ok: true; path: string } | { ok: false; error: string; canceled?: boolean };

/** Konfigurace spuštění (proměnné prostředí pro snímky a ladění). */
export interface BootConfig {
  autostart: { kind: SubmarineKind } | 'home' | null;
  snapshot: boolean;
  snapshotKeys: string;
  twin: 'plan' | '3d' | null;
  drawer: string | null;
  mission: string | null;
  /**
   * Snímkový režim: krátký simulovaný ponor a odpojení; `open` = pak otevřít uložený záznam v rozboru,
   * jinak zůstat na úvodní obrazovce (seznam záznamů se zvýrazněnou novou misí).
   */
  review: { recordMs: number; open: boolean } | null;
  /** Snímkový režim: zapnout (falešnou) kameru, ať se nahraje i video. */
  camera: boolean;
}

export interface ViridisApi {
  listPorts(): Promise<{ availability: SerialAvailability; ports: PortInfo[] }>;
  connect(req: ConnectRequest): Promise<CommandResult>;
  disconnect(): Promise<void>;
  sendControl(state: ControlState): void;
  setSendRate(hz: number): Promise<number>;
  setPid(pid: PidValues): Promise<CommandResult>;
  readPid(): Promise<CommandResult>;
  setPumpMin(value: number): Promise<CommandResult>;
  calibrateBmi(): Promise<CommandResult>;
  tareDepth(): Promise<CommandResult>;
  getSettings(): Promise<Settings>;
  saveSettings(patch: Partial<Settings>): Promise<Settings>;
  getBootConfig(): Promise<BootConfig>;
  listMissions(): Promise<MissionListItem[]>;
  loadMission(id: string): Promise<LoadMissionResult>;
  deleteMission(id: string): Promise<CommandResult>;
  openMissionFolder(id: string): Promise<CommandResult>;
  exportMissionCsv(id: string): Promise<ExportResult>;
  /** Začátek video segmentu aktuální mise; hlavní proces vrátí název souboru. */
  recVideoStart(): Promise<VideoStartResult>;
  /** Kousek videa (MediaRecorder, ~1 s) se připíše do souboru segmentu. */
  recVideoChunk(file: string, data: ArrayBuffer): void;
  recVideoStop(file: string): Promise<CommandResult>;
  onFrame(cb: (frame: InboundFrame) => void): () => void;
  onLinkStatus(cb: (status: LinkStatus) => void): () => void;
  onRecording(cb: (status: RecordingStatus) => void): () => void;
  /** Hlavní proces hlásí změnu fokusu okna (false = okno ztratilo fokus). */
  onWindowFocus(cb: (focused: boolean) => void): () => void;
  /** Tréninkový simulátor (fyzika běží v hlavním procesu; mimo simulátor vrací null / nic nedělá). */
  sim: SimApi;
  /** Zapíše chybu z UI do logu (fire-and-forget). */
  logError(report: UiErrorReport): void;
  /** Otevře složku s logy v průzkumníku souborů. */
  openLogs(): Promise<CommandResult>;
}
