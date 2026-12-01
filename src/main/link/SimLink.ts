/**
 * Simulátor ponorky jako linka: bajty z PC jdou do `SubmarineSimulator`, jeho rámce se vrací jako RX.
 * Navíc posílá stav fyziky (poloha, hodnocení jízdy) ~30× za sekundu přes `onState`.
 *
 * BEZPEČNOST: nic ze simulátoru nesmí vyhodit výjimku do TX smyčky `LinkSession` – `write` i časovače jsou
 * v try/catch (první chyba se zaloguje, další se potlačí).
 */
import type { SubmarineKind } from '../../shared/protocol';
import { SubmarineSimulator } from '../../shared/protocol/simulator';
import { DEFAULT_LANG, makeTranslator, type Translator } from '../../shared/i18n';
import type { SimParams } from '../../shared/sim/params';
import type { RunState, SimState } from '../../shared/sim/types';
import type { Link, LinkHandlers } from './Link';

const STEP_MS = 20;
/** Perioda posílání stavu rendereru (~30 Hz). */
export const STATE_PERIOD_MS = 33;

export interface SimPreset {
  /** Počáteční hloubka středu trupu [m] – jen pro ukázky a snímky. */
  depthM?: number;
}

/** Doplňující údaje ke stavu pro záznam mise. */
export interface SimStateInfo {
  courseId: string;
  /** Poslední dokončená hodnocená jízda. */
  lastRun: RunState | null;
}

export interface SimLinkOptions {
  /** Uložené změny fyziky (nastavení) přes výchozí hodnoty profilu. */
  params?: Partial<SimParams>;
  /** Voláno ~30× za sekundu, dokud je linka otevřená. Výjimka se zachytí. */
  onState?(state: SimState, info: SimStateInfo): void;
}

export class SimLink implements Link {
  readonly simulated = true;
  readonly baud = null;
  private sim: SubmarineSimulator | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stateTimer: ReturnType<typeof setInterval> | null = null;
  private reported = false;

  constructor(
    private readonly kind: SubmarineKind,
    private readonly preset: SimPreset = {},
    private readonly t: Translator = makeTranslator(() => DEFAULT_LANG),
    private readonly opts: SimLinkOptions = {},
  ) {}

  get portName(): string {
    return this.t('common.simulator');
  }

  /** Běžící simulátor (null, dokud linka není otevřená / po zavření). */
  get simulator(): SubmarineSimulator | null {
    return this.sim;
  }

  private fail(e: unknown): void {
    if (this.reported) return;
    this.reported = true;
    console.error('[sim]', e);
  }

  open(handlers: LinkHandlers): Promise<void> {
    const sim = new SubmarineSimulator(this.kind, (bytes) => handlers.onData(bytes), {
      params: this.opts.params,
      startDepthM: this.preset.depthM,
    });
    this.sim = sim;
    let last = Date.now();
    this.timer = setInterval(() => {
      try {
        const now = Date.now();
        const dt = Math.min(100, now - last);
        last = now;
        sim.step(dt);
      } catch (e) {
        this.fail(e);
      }
    }, STEP_MS);
    const onState = this.opts.onState;
    if (onState) {
      this.stateTimer = setInterval(() => {
        try {
          onState(sim.snapshot(), { courseId: sim.course.id, lastRun: sim.lastFinishedRun });
        } catch (e) {
          this.fail(e);
        }
      }, STATE_PERIOD_MS);
    }
    return Promise.resolve();
  }

  write(bytes: Uint8Array): Promise<void> {
    if (!this.sim) return Promise.reject(new Error(this.t('err.simStopped')));
    try {
      this.sim.write(bytes);
    } catch (e) {
      this.fail(e);
    }
    return Promise.resolve();
  }

  close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (this.stateTimer) clearInterval(this.stateTimer);
    this.timer = null;
    this.stateTimer = null;
    this.sim = null;
    return Promise.resolve();
  }
}
