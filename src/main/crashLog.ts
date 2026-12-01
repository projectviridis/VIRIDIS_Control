/**
 * Zápis chyb a důležitých událostí do souboru – aby po pádu na soutěži bylo z čeho zjistit, co se stalo.
 *
 * Soubory: `<userData>/logs/viridis-YYYY-MM-DD.log`, jeden řádek na záznam (čas, úroveň, zdroj, text,
 * u chyb i stack odsazený pod ním). Zápis je synchronní (appendFileSync): po nezachycené výjimce se
 * proces může každou chvíli ukončit a asynchronní zápis by se ztratil. Logy starší než `KEEP_FILES`
 * dní se mažou, jeden soubor má strop `MAX_FILE_BYTES` (pak se dál nezapisuje, aby zacyklená chyba
 * nezaplnila disk). Logger nikdy nevyhodí výjimku – chyba logování nesmí shodit aplikaci.
 */
import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error';

const KEEP_FILES = 14;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TEXT = 4000;
const FILE_RE = /^viridis-\d{4}-\d{2}-\d{2}\.log$/;

export class CrashLog {
  private full = false;

  constructor(
    readonly dir: string,
    private readonly now: () => Date = () => new Date(),
  ) {
    try {
      mkdirSync(dir, { recursive: true });
      this.prune();
    } catch {
      // složku nejde vytvořit (práva, plný disk) – logovat se prostě nebude
    }
  }

  get file(): string {
    return join(this.dir, `viridis-${this.now().toISOString().slice(0, 10)}.log`);
  }

  info(source: string, text: string): void {
    this.write('info', source, text);
  }

  warn(source: string, text: string): void {
    this.write('warn', source, text);
  }

  /** Chyba z čehokoli (Error, řetězec, objekt) – se stackem, pokud ho má. */
  error(source: string, err: unknown, context?: string): void {
    const { message, stack } = describe(err);
    this.write('error', source, context ? `${context}: ${message}` : message, stack);
  }

  write(level: LogLevel, source: string, text: string, stack?: string): void {
    try {
      const file = this.file;
      let size = 0;
      try {
        size = statSync(file).size;
      } catch {
        this.full = false; // nový den = nový soubor
      }
      if (size > MAX_FILE_BYTES) {
        if (!this.full) {
          this.full = true;
          appendFileSync(file, `${this.now().toISOString()} WARN  log    soubor dosáhl ${MAX_FILE_BYTES} B, další záznamy se dnes nezapisují\n`);
        }
        return;
      }
      const head = `${this.now().toISOString()} ${level.toUpperCase().padEnd(5)} ${clean(source, 40).padEnd(6)} ${clean(text, MAX_TEXT)}`;
      const body = stack ? `\n${clean(stack, MAX_TEXT * 2, true).split('\n').map((l) => `    ${l}`).join('\n')}` : '';
      appendFileSync(file, `${head}${body}\n`);
    } catch {
      // nic – logování nesmí shodit aplikaci
    }
  }

  /** Smaže logy nad limit (nejstarší první). */
  private prune(): void {
    const files = readdirSync(this.dir)
      .filter((f) => FILE_RE.test(f))
      .sort();
    for (const f of files.slice(0, Math.max(0, files.length - KEEP_FILES))) {
      try {
        unlinkSync(join(this.dir, f));
      } catch {
        // soubor drží jiný proces – zkusí se příště
      }
    }
  }
}

function describe(err: unknown): { message: string; stack?: string } {
  if (err instanceof Error) {
    // stack už obsahuje první řádek se zprávou – ten se nezdvojuje
    const stack = err.stack?.split('\n').slice(1).join('\n').trim();
    return { message: `${err.name}: ${err.message}`, stack: stack || undefined };
  }
  if (typeof err === 'string') return { message: err };
  try {
    return { message: JSON.stringify(err) ?? String(err) };
  } catch {
    return { message: String(err) };
  }
}

/** Ořízne text a odstraní řídicí znaky (data z rendereru jsou nedůvěryhodná). */
export function clean(s: unknown, max: number, keepNewlines = false): string {
  const str = typeof s === 'string' ? s : String(s);
  const stripped = keepNewlines ? str.replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ') : str.replace(/[\x00-\x1f\x7f]/g, ' ');
  return stripped.length > max ? `${stripped.slice(0, max)}…` : stripped;
}

/** Hlášení chyby z rendereru (přes IPC) – ověří tvar, nic jiného nepustí dál. */
export interface RendererErrorReport {
  where: string;
  message: string;
  stack?: string;
  componentStack?: string;
}

export function sanitizeRendererReport(raw: unknown): RendererErrorReport | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.message !== 'string') return null;
  const opt = (v: unknown, max: number) => (typeof v === 'string' && v.length > 0 ? clean(v, max, true) : undefined);
  return {
    where: typeof r.where === 'string' ? clean(r.where, 60) : 'renderer',
    message: clean(r.message, MAX_TEXT),
    stack: opt(r.stack, MAX_TEXT * 2),
    componentStack: opt(r.componentStack, MAX_TEXT),
  };
}
