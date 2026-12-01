/**
 * Doplnění délky do WebM souboru z MediaRecorderu.
 *
 * Chromium zapisuje WebM „za běhu“: Segment má neznámou velikost a v Info chybí `Duration`, takže
 * přehrávač hlásí délku Infinity a skákání je nespolehlivé. Tady se do Info připíše element Duration
 * (11 bajtů) a soubor se přepíše streamem; do paměti se čte jen hlavička. Důvod vlastního řešení místo
 * knihovny `fix-webm-duration`: ta vyžaduje FileReader (v Node není) a drží celý soubor v paměti.
 * Kapitoly (Cues) se nedoplňují: ověřeno, že Chromium s doplněnou délkou skáče i bez nich
 * (čte soubor přes Range a hledá po shlucích), viz README.
 */
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const ID_EBML = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_CLUSTER = 0x1f43b675;
const ID_TIMECODE_SCALE = 0x2ad7b1;
const ID_DURATION = 0x4489;
const DEFAULT_TIMECODE_SCALE = 1_000_000;
/** Kolik bajtů souboru se čte jako hlavička (Info je hned za EBML hlavičkou, pod 1 kB). */
const HEAD_BYTES = 64 * 1024;

interface Vint {
  value: number;
  len: number;
  /** Všechny datové bity jedničky = neznámá velikost (živý zápis). */
  unknown: boolean;
}

function vintLength(first: number): number {
  for (let i = 0; i < 8; i++) if (first & (0x80 >> i)) return i + 1;
  return 0;
}

/** ID elementu (značka délky zůstává součástí hodnoty). */
function readId(buf: Buffer, pos: number): Vint | null {
  if (pos >= buf.length) return null;
  const len = vintLength(buf[pos]);
  if (len === 0 || len > 4 || pos + len > buf.length) return null;
  let value = 0;
  for (let i = 0; i < len; i++) value = value * 256 + buf[pos + i];
  return { value, len, unknown: false };
}

function readSize(buf: Buffer, pos: number): Vint | null {
  if (pos >= buf.length) return null;
  const len = vintLength(buf[pos]);
  if (len === 0 || pos + len > buf.length) return null;
  let value = buf[pos] & (0xff >> len);
  let ones = value === 0xff >> len;
  for (let i = 1; i < len; i++) {
    value = value * 256 + buf[pos + i];
    if (buf[pos + i] !== 0xff) ones = false;
  }
  return { value, len, unknown: ones };
}

/** Velikost jako vint o šířce aspoň `minLen`; null, když se do 8 bajtů nevejde. */
function encodeSize(value: number, minLen: number): Buffer | null {
  for (let len = Math.max(1, minLen); len <= 8; len++) {
    // poslední hodnota (samé jedničky) je vyhrazená pro „neznámou velikost“
    if (value < 2 ** (7 * len) - 1) {
      const out = Buffer.alloc(len);
      let v = value;
      for (let i = len - 1; i >= 0; i--) {
        out[i] = v % 256;
        v = Math.floor(v / 256);
      }
      out[0] |= 0x80 >> (len - 1);
      return out;
    }
  }
  return null;
}

function readUint(buf: Buffer, pos: number, len: number): number {
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + buf[pos + i];
  return v;
}

/**
 * Vrátí hlavičku souboru s doplněnou délkou, nebo null, když není co dělat (délka už je) nebo
 * hlavičce nerozumím (pak se soubor nechá beze změny). `head` musí obsahovat celý element Info.
 * Délka se zapisuje v jednotkách TimecodeScale (výchozí 1 ms).
 */
export function patchWebmDuration(head: Buffer, durationMs: number): Buffer | null {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  let pos = 0;

  const ebml = readId(head, pos);
  if (!ebml || ebml.value !== ID_EBML) return null;
  const ebmlSize = readSize(head, pos + ebml.len);
  if (!ebmlSize || ebmlSize.unknown) return null;
  pos += ebml.len + ebmlSize.len + ebmlSize.value;

  const seg = readId(head, pos);
  if (!seg || seg.value !== ID_SEGMENT) return null;
  const segSizePos = pos + seg.len;
  const segSize = readSize(head, segSizePos);
  if (!segSize) return null;
  pos = segSizePos + segSize.len;

  // najdi Info mezi potomky Segmentu
  for (;;) {
    const id = readId(head, pos);
    if (!id || id.value === ID_CLUSTER) return null;
    const size = readSize(head, pos + id.len);
    if (!size || size.unknown) return null;
    const dataStart = pos + id.len + size.len;
    const dataEnd = dataStart + size.value;
    if (dataEnd > head.length) return null;
    if (id.value !== ID_INFO) {
      pos = dataEnd;
      continue;
    }

    // uvnitř Info: TimecodeScale a případná Duration
    let scale = DEFAULT_TIMECODE_SCALE;
    let p = dataStart;
    while (p < dataEnd) {
      const cid = readId(head, p);
      const csize = cid ? readSize(head, p + cid.len) : null;
      if (!cid || !csize || csize.unknown) return null;
      const cData = p + cid.len + csize.len;
      if (cData + csize.value > dataEnd) return null;
      if (cid.value === ID_TIMECODE_SCALE) scale = readUint(head, cData, csize.value) || DEFAULT_TIMECODE_SCALE;
      if (cid.value === ID_DURATION) {
        const existing = csize.value === 8 ? head.readDoubleBE(cData) : csize.value === 4 ? head.readFloatBE(cData) : 0;
        if (existing > 0) return null; // délka už je
        // nulová délka z živého zápisu: přepsat na místě
        const units = (durationMs * 1_000_000) / scale;
        const out = Buffer.from(head);
        if (csize.value === 8) out.writeDoubleBE(units, cData);
        else if (csize.value === 4) out.writeFloatBE(units, cData);
        else return null;
        return out;
      }
      p = cData + csize.value;
    }

    const units = (durationMs * 1_000_000) / scale;
    const elem = Buffer.alloc(11);
    elem[0] = 0x44;
    elem[1] = 0x89;
    elem[2] = 0x88;
    elem.writeDoubleBE(units, 3);

    const newInfoSize = encodeSize(size.value + elem.length, size.len);
    if (!newInfoSize) return null;
    const delta = elem.length + (newInfoSize.length - size.len);

    const parts = [head.subarray(0, pos + id.len), newInfoSize, head.subarray(dataStart, dataEnd), elem, head.subarray(dataEnd)];
    const out = Buffer.concat(parts);
    if (!segSize.unknown) {
      const newSeg = encodeSize(segSize.value + delta, segSize.len);
      if (!newSeg || newSeg.length !== segSize.len) return null; // šířka pole by se změnila, nechat být
      newSeg.copy(out, segSizePos);
    }
    return out;
  }
}

/**
 * Doplní délku do souboru `file` (přepis přes dočasný soubor). Vrací true, když se soubor změnil.
 * Chyby se propagují volajícímu, který je zvládne ignorovat (video zůstane přehratelné i bez délky).
 */
export async function fixWebmFileDuration(file: string, durationMs: number): Promise<boolean> {
  const fh = await fs.open(file, 'r');
  let head: Buffer;
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
    head = buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
  const patched = patchWebmDuration(head, durationMs);
  if (!patched) return false;

  const tmp = `${file}.tmp`;
  try {
    const out = createWriteStream(tmp);
    out.write(patched);
    // zbytek souboru za původní hlavičkou beze změny
    await pipeline(createReadStream(file, { start: head.length }), out);
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
  return true;
}
