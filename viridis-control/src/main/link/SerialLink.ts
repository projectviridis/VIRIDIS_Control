/**
 * Sériový port přes `serialport`. Nativní modul se načítá líně a v try/catch:
 * když na tomto stroji nejde načíst, aplikace dál funguje v režimu Simulátor.
 */
import type { SerialPort as SerialPortType } from 'serialport';
import type { PortInfo, SerialAvailability } from '../../shared/ipc';
import { DEFAULT_LANG, makeTranslator, type Translator } from '../../shared/i18n';
import type { Link, LinkHandlers } from './Link';

type SerialModule = typeof import('serialport');

let cached: { mod: SerialModule | null; reason?: string } | null = null;

function loadSerial(): { mod: SerialModule | null; reason?: string } {
  if (cached) return cached;
  try {
    // require místo import(): modul je externí a musí se načíst z node_modules / app.asar.unpacked
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = { mod: require('serialport') as SerialModule };
  } catch (e) {
    cached = { mod: null, reason: e instanceof Error ? e.message : String(e) };
  }
  return cached;
}

export function serialAvailability(): SerialAvailability {
  const { mod, reason } = loadSerial();
  return mod ? { available: true } : { available: false, reason };
}

export async function listSerialPorts(): Promise<PortInfo[]> {
  const { mod } = loadSerial();
  if (!mod) return [];
  const ports = await mod.SerialPort.list();
  return ports
    .map((p) => {
      // Windows dává friendlyName ve tvaru „Popis (COM5)“ – cesta už je v řádku zvlášť
      const friendly = p.friendlyName?.replace(/\s*\(COM\d+\)\s*$/, '');
      const parts = [friendly, p.manufacturer].filter((s): s is string => !!s);
      const label = parts.length > 0 ? [...new Set(parts)].join(' · ') : '';
      return { path: p.path, label };
    })
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}

export class SerialLink implements Link {
  readonly simulated = false;
  private serial: SerialPortType | null = null;
  private closing = false;

  constructor(
    readonly path: string,
    readonly baud: number,
    private readonly t: Translator = makeTranslator(() => DEFAULT_LANG),
  ) {}

  get portName(): string {
    return this.path;
  }

  open(handlers: LinkHandlers): Promise<void> {
    const { mod, reason } = loadSerial();
    if (!mod) return Promise.reject(new Error(this.t('err.serialUnavailable', { reason: reason ?? this.t('err.serialModule') })));
    this.closing = false;
    const port = new mod.SerialPort({ path: this.path, baudRate: this.baud, autoOpen: false });
    this.serial = port;
    port.on('data', (buf: Buffer) => handlers.onData(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)));
    port.on('error', (err: Error) => handlers.onError(err.message));
    port.on('close', () => {
      if (!this.closing) handlers.onClose();
    });
    return new Promise((resolve, reject) => {
      port.open((err) => (err ? reject(new Error(err.message)) : resolve()));
    });
  }

  write(bytes: Uint8Array): Promise<void> {
    const port = this.serial;
    if (!port || !port.isOpen) return Promise.reject(new Error(this.t('err.portClosed')));
    return new Promise((resolve, reject) => {
      port.write(Buffer.from(bytes), (err) => (err ? reject(new Error(err.message)) : resolve()));
    });
  }

  async close(): Promise<void> {
    const port = this.serial;
    this.closing = true;
    this.serial = null;
    if (!port || !port.isOpen) return;
    await new Promise<void>((resolve) => {
      port.drain(() => port.close(() => resolve()));
    });
  }
}
