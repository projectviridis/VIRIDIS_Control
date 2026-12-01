/**
 * Proudový parser příchozích bajtů. Pracuje vždy od začátku bufferu (zarovnaně na hranice rámců):
 * na začátku buď platný rámec, nebo se zahodí 1 bajt. Tím se vyhýbá chybě staré aplikace,
 * která hledala marker 0xBD kdekoli v bufferu a poškozovala telemetrické rámce.
 */
import {
  decodeExtPressure,
  decodePid,
  decodeTelemetry,
  EXT_PRESSURE_FRAME_SIZE,
  FRAME_HEADER,
  FRAME_TYPE_EXT_PRESSURE,
  FRAME_TYPE_TELEMETRY,
  PID_FRAME_SIZE,
  PID_MARKER,
  TELEMETRY_FRAME_SIZE,
  type InboundFrame,
} from './frames';

export interface ParserStats {
  frames: number;
  /** Kandidáti na rámec (správná hlavička a délka), kteří neprošli CRC/XOR. */
  checksumErrors: number;
  /** Bajty zahozené mimo rámce (šum, ladicí výpisy, rozbité rámce). */
  droppedBytes: number;
}

const MAX_BUFFER = 4096;

export class FrameParser {
  private buf: number[] = [];
  readonly stats: ParserStats = { frames: 0, checksumErrors: 0, droppedBytes: 0 };

  /** Přidá přijatá data a vrátí všechny kompletní rámce, které z nich vznikly. */
  push(chunk: ArrayLike<number>): InboundFrame[] {
    for (let i = 0; i < chunk.length; i++) this.buf.push(chunk[i]);
    if (this.buf.length > MAX_BUFFER) {
      const drop = this.buf.length - MAX_BUFFER;
      this.buf.splice(0, drop);
      this.stats.droppedBytes += drop;
    }

    const out: InboundFrame[] = [];
    while (this.buf.length > 0) {
      const first = this.buf[0];

      if (first === FRAME_HEADER) {
        if (this.buf.length < 2) break;
        const type = this.buf[1];
        const size =
          type === FRAME_TYPE_TELEMETRY ? TELEMETRY_FRAME_SIZE : type === FRAME_TYPE_EXT_PRESSURE ? EXT_PRESSURE_FRAME_SIZE : 0;
        if (size === 0) {
          this.dropOne();
          continue;
        }
        if (this.buf.length < size) break;
        const raw = Uint8Array.from(this.buf.slice(0, size));
        const frame = type === FRAME_TYPE_TELEMETRY ? decodeTelemetry(raw) : decodeExtPressure(raw);
        if (frame) {
          this.take(size, frame, out);
        } else {
          this.stats.checksumErrors++;
          this.dropOne();
        }
        continue;
      }

      if (first === PID_MARKER) {
        if (this.buf.length < PID_FRAME_SIZE) break;
        const frame = decodePid(Uint8Array.from(this.buf.slice(0, PID_FRAME_SIZE)));
        if (frame) {
          this.take(PID_FRAME_SIZE, frame, out);
        } else {
          // 0xBD se může vyskytnout i v datech – nepočítat jako chybu kontrolního součtu
          this.dropOne();
        }
        continue;
      }

      this.dropOne();
    }
    return out;
  }

  reset(): void {
    this.buf = [];
    this.stats.frames = 0;
    this.stats.checksumErrors = 0;
    this.stats.droppedBytes = 0;
  }

  private dropOne() {
    this.buf.shift();
    this.stats.droppedBytes++;
  }

  private take(size: number, frame: InboundFrame, out: InboundFrame[]) {
    this.buf.splice(0, size);
    this.stats.frames++;
    out.push(frame);
  }
}
