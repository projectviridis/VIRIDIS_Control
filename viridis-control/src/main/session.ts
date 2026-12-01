/**
 * Relace spojení s ponorkou: vlastní linku, RX parser a TX smyčku.
 *
 * TX smyčka běží v hlavním procesu (renderer může být přiškrcený nebo spadnout). Renderer jen
 * průběžně hlásí stav ovládání. Bezpečnost: stisknuté klávesy se ignorují (pressed = prázdné), když
 *  - okno ztratilo fokus,
 *  - renderer se > 500 ms neozval (pád, reload, zamrznutí).
 */
import {
  CAL_CMD_BMI160,
  CAL_CMD_EXT_PRESSURE_TARE,
  encodeCalibration,
  encodeCommand,
  encodePid,
  encodePidRead,
  encodePumpMin,
  encodeStop,
  ALL_ACTIONS,
  FrameParser,
  PROFILES,
  type ControlAction,
  type InboundFrame,
  type PidValues,
  type SubmarineKind,
  type SubmarineProfile,
} from '../shared/protocol';
import { clampSendRate } from '../shared/settings';
import { CLOSED_LINK_STATUS, type CommandResult, type ControlState, type LinkStatus } from '../shared/ipc';
import { DEFAULT_LANG, makeTranslator, type Translator } from '../shared/i18n';
import type { Link } from './link/Link';

export const HEARTBEAT_TIMEOUT_MS = 500;
const STATUS_PERIOD_MS = 250;
const RECONNECT_PERIOD_MS = 2000;
/** Okno pro měření frekvence odesílání (delší okno = méně skákavé číslo). */
const TX_WINDOW_MS = 3000;

/** Příkaz, který TX smyčka skutečně poslala (po zohlednění fokusu a heartbeatu). */
export interface EffectiveCommand {
  flags: number;
  /** PWM motorů 1..6 přesně tak, jak šlo do rámce. */
  pwm: number[];
  pump: number;
  /** Stisknuté klávesy se ignorovaly (okno bez fokusu / ticho z rendereru). */
  gated: boolean;
}

export interface SessionHooks {
  onFrame(frame: InboundFrame): void;
  onStatus(status: LinkStatus): void;
  /**
   * Zavolá se jen když se efektivní příkaz změní (a se stop rámcem při zastavení). Výjimka z hooku
   * TX smyčku nikdy neovlivní; hook musí být rychlý (záznam jen přidá do bufferu).
   */
  onCommand?(cmd: EffectiveCommand): void;
}

export interface SessionOptions {
  kind: SubmarineKind;
  link: Link;
  sendRateHz: number;
  pumpMin: number;
  /** Ve snímkovém režimu se fokus okna ignoruje (okno nemusí být aktivní). */
  ignoreFocus?: boolean;
  /** Překladač chybových hlášek pro UI (jazyk se čte z nastavení při každém volání). Výchozí čeština. */
  t?: Translator;
}

const clampPwm = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(254, Math.round(v))) : 0);

/** Ořeže stav ovládání z IPC na známé akce a platný rozsah PWM. */
export function sanitizeControl(state: ControlState): ControlState {
  const pressed = Array.isArray(state?.pressed) ? state.pressed.filter((a): a is ControlAction => ALL_ACTIONS.includes(a)) : [];
  const motorPwm = Array.from({ length: 6 }, (_, i) => clampPwm(Array.isArray(state?.motorPwm) ? state.motorPwm[i] : 0));
  return { pressed, motorPwm, pumpLimit: clampPwm(state?.pumpLimit) };
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class LinkSession {
  readonly profile: SubmarineProfile;
  private readonly link: Link;
  private readonly t: Translator;
  private readonly parser = new FrameParser();
  private control: ControlState;
  private lastControlAt = 0;
  private focused = true;
  private sendRateHz: number;
  private pumpMin: number;
  private txTimer: ReturnType<typeof setTimeout> | null = null;
  private nextTxAt = 0;
  private statusTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private txTimes: number[] = [];
  private commandsSent = 0;
  private linkError: string | null = null;
  private open = false;
  private stopping = false;
  private startupSent = false;
  private lastCmdKey: string | null = null;

  constructor(
    private readonly opts: SessionOptions,
    private readonly hooks: SessionHooks,
  ) {
    this.profile = PROFILES[opts.kind];
    this.link = opts.link;
    this.t = opts.t ?? makeTranslator(() => DEFAULT_LANG);
    this.sendRateHz = clampSendRate(opts.kind, opts.sendRateHz);
    this.pumpMin = opts.pumpMin;
    this.control = { pressed: [], motorPwm: [0, 0, 0, 0, 0, 0], pumpLimit: 0 };
  }

  async start(): Promise<void> {
    await this.link.open({
      onData: (bytes) => this.onData(bytes),
      onError: (m) => {
        this.linkError = m;
      },
      onClose: () => this.onUnexpectedClose(),
    });
    this.open = true;
    this.restartTx();
    this.statusTimer = setInterval(() => this.emitStatus(), STATUS_PERIOD_MS);
    this.emitStatus();
  }

  /** Heartbeat z rendereru (data z IPC se neberou slepě: akce a PWM se ověří). */
  setControl(state: ControlState): void {
    this.control = sanitizeControl(state);
    this.lastControlAt = Date.now();
  }

  setFocused(focused: boolean): void {
    this.focused = focused;
  }

  setSendRate(hz: number): number {
    this.sendRateHz = clampSendRate(this.opts.kind, hz);
    if (this.open) this.restartTx();
    return this.sendRateHz;
  }

  /** Pošle stop, zavře linku a vypne časovače. */
  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    if (this.txTimer) clearTimeout(this.txTimer);
    if (this.statusTimer) clearInterval(this.statusTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.txTimer = this.statusTimer = this.reconnectTimer = null;
    if (this.open) {
      try {
        const stop = encodeStop();
        await this.link.write(stop);
        this.noteCommand(stop, false);
      } catch {
        // linka už je pryč – stop se nedá poslat, failsafe ve firmwaru zastaví motory sám
      }
    }
    this.open = false;
    await this.link.close().catch(() => undefined);
    this.hooks.onStatus({ ...CLOSED_LINK_STATUS, sendRateHz: this.sendRateHz });
  }

  // ---- jednorázové příkazy ----

  setPid(pid: PidValues): Promise<CommandResult> {
    return this.sendOnce(encodePid(pid));
  }

  readPid(): Promise<CommandResult> {
    return this.sendOnce(encodePidRead());
  }

  setPumpMin(value: number): Promise<CommandResult> {
    this.pumpMin = value;
    if (!this.profile.supportsPumpMin) return Promise.resolve({ ok: false, error: this.t('err.noPumpMin') });
    if (this.commandsSent === 0) {
      return Promise.resolve({ ok: false, error: this.t('err.pumpMinEarly') });
    }
    return this.sendOnce(encodePumpMin(value));
  }

  calibrateBmi(): Promise<CommandResult> {
    return this.sendOnce(encodeCalibration(CAL_CMD_BMI160));
  }

  tareDepth(): Promise<CommandResult> {
    if (!this.profile.supportsExternalPressure) {
      return Promise.resolve({ ok: false, error: this.t('err.noExtPressure') });
    }
    return this.sendOnce(encodeCalibration(CAL_CMD_EXT_PRESSURE_TARE));
  }

  // ---- interní ----

  private async sendOnce(bytes: Uint8Array): Promise<CommandResult> {
    if (!this.open) return { ok: false, error: this.t('err.linkClosed') };
    try {
      await this.link.write(bytes);
      return { ok: true };
    } catch (e) {
      this.linkError = errMsg(e);
      return { ok: false, error: errMsg(e) };
    }
  }

  private restartTx(): void {
    if (this.txTimer) clearTimeout(this.txTimer);
    this.nextTxAt = Date.now();
    this.scheduleTx();
  }

  /**
   * Samoplánovací smyčka s kompenzací driftu: na Windows má časovač hrubé rozlišení (~15,6 ms),
   * holé setInterval(100) by proto běželo na ~9 Hz místo 10 Hz.
   */
  private scheduleTx(): void {
    const period = 1000 / this.sendRateHz;
    const now = Date.now();
    this.nextTxAt += period;
    if (this.nextTxAt < now - period) this.nextTxAt = now; // hodně pozadu: nezkoušet dohánět dávkou
    this.txTimer = setTimeout(() => {
      this.tick();
      if (!this.stopping) this.scheduleTx();
    }, Math.max(0, this.nextTxAt - now));
  }

  private gated(now: number): boolean {
    const focusOk = this.opts.ignoreFocus || this.focused;
    return !focusOk || now - this.lastControlAt > HEARTBEAT_TIMEOUT_MS;
  }

  private tick(): void {
    if (!this.open) return;
    const now = Date.now();
    const gated = this.gated(now);
    const pressed = gated ? [] : this.control.pressed;
    const frame = encodeCommand(this.profile, pressed, this.control.motorPwm, this.control.pumpLimit);
    const written = this.link.write(frame);
    this.noteCommand(frame, gated);
    written.then(
      () => {
        this.commandsSent++;
        this.linkError = null;
        this.txTimes.push(Date.now());
        if (!this.startupSent) {
          this.startupSent = true;
          this.afterFirstCommand();
        }
      },
      (e: unknown) => {
        this.linkError = errMsg(e);
      },
    );
  }

  /** Ohlásí efektivní příkaz hooku, ale jen při změně; chyba hooku TX smyčku nerozbije. */
  private noteCommand(frame: Uint8Array, gated: boolean): void {
    const hook = this.hooks.onCommand;
    if (!hook) return;
    const cmd: EffectiveCommand = { flags: frame[1], pwm: Array.from(frame.subarray(2, 8)), pump: frame[8], gated };
    const key = `${cmd.flags}|${cmd.pwm.join(',')}|${cmd.pump}|${gated ? 1 : 0}`;
    if (key === this.lastCmdKey) return;
    this.lastCmdKey = key;
    try {
      hook(cmd);
    } catch {
      // záznam nesmí zasáhnout do řízení
    }
  }

  /** Po prvním řídicím rámci: minimum čerpadla (V6, firmware ho dřív ořízne) a dotaz na PID. */
  private afterFirstCommand(): void {
    if (this.profile.supportsPumpMin) void this.sendOnce(encodePumpMin(this.pumpMin));
    setTimeout(() => {
      if (this.open) void this.sendOnce(encodePidRead());
    }, 300);
  }

  private onData(bytes: Uint8Array): void {
    for (const frame of this.parser.push(bytes)) this.hooks.onFrame(frame);
  }

  private onUnexpectedClose(): void {
    if (this.stopping) return;
    this.open = false;
    this.linkError = this.t('err.portLost');
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopping) return;
    this.reconnectTimer = setTimeout(() => {
      this.link
        .open({
          onData: (bytes) => this.onData(bytes),
          onError: (m) => {
            this.linkError = m;
          },
          onClose: () => this.onUnexpectedClose(),
        })
        .then(
          () => {
            this.open = true;
            this.linkError = null;
            this.startupSent = false;
            this.commandsSent = 0;
          },
          () => this.scheduleReconnect(),
        );
    }, RECONNECT_PERIOD_MS);
  }

  private emitStatus(): void {
    const now = Date.now();
    this.txTimes = this.txTimes.filter((t) => now - t <= TX_WINDOW_MS);
    const stats = this.parser.stats;
    this.hooks.onStatus({
      open: this.open,
      simulated: this.link.simulated,
      kind: this.opts.kind,
      port: this.link.portName,
      baud: this.link.baud,
      sendRateHz: this.sendRateHz,
      txHz: Math.round((this.txTimes.length / TX_WINDOW_MS) * 1000 * 10) / 10,
      commandsSent: this.commandsSent,
      rxFrames: stats.frames,
      checksumErrors: stats.checksumErrors,
      droppedBytes: stats.droppedBytes,
      linkError: this.linkError,
      controlGated: this.gated(now),
    });
  }
}
