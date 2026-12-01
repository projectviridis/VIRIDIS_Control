import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixWebmFileDuration, patchWebmDuration } from './webm';

/** Element EBML: id (bajty) + velikost jako vint dané šířky + data. */
function el(id: number[], payload: Buffer, sizeLen = 1): Buffer {
  const size = Buffer.alloc(sizeLen);
  let v = payload.length;
  for (let i = sizeLen - 1; i >= 0; i--) {
    size[i] = v % 256;
    v = Math.floor(v / 256);
  }
  size[0] |= 0x80 >> (sizeLen - 1);
  return Buffer.concat([Buffer.from(id), size, payload]);
}
const UNKNOWN8 = Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);

const ebmlHeader = () => el([0x1a, 0x45, 0xdf, 0xa3], el([0x42, 0x82], Buffer.from('webm')));
const timecodeScale = (ns = 1_000_000) => el([0x2a, 0xd7, 0xb1], Buffer.from([(ns >> 16) & 255, (ns >> 8) & 255, ns & 255]));
const info = (children: Buffer[]) => el([0x15, 0x49, 0xa9, 0x66], Buffer.concat(children));
const tracks = () => el([0x16, 0x54, 0xae, 0x6b], Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]));
const cluster = (n: number) => Buffer.concat([Buffer.from([0x1f, 0x43, 0xb6, 0x75]), UNKNOWN8, el([0xe7], Buffer.from([0])), Buffer.alloc(n, 0xab)]);

/** Jako z MediaRecorderu: Segment s neznámou velikostí, Info bez Duration. */
function liveWebm(clusterBytes = 100, infoChildren = [timecodeScale(), el([0x4d, 0x80], Buffer.from('Chrome'))]): { file: Buffer; tail: Buffer } {
  const tail = Buffer.concat([tracks(), cluster(clusterBytes)]);
  const file = Buffer.concat([ebmlHeader(), Buffer.from([0x18, 0x53, 0x80, 0x67]), UNKNOWN8, info(infoChildren), tail]);
  return { file, tail };
}

/** Najde element Duration a vrátí jeho hodnotu (nebo null). */
function durationOf(buf: Buffer): number | null {
  const i = buf.indexOf(Buffer.from([0x44, 0x89, 0x88]));
  return i >= 0 ? buf.readDoubleBE(i + 3) : null;
}

describe('patchWebmDuration', () => {
  it('připíše Duration do Info (ms při výchozím TimecodeScale), zbytek souboru zůstane bajt po bajtu', () => {
    const { file, tail } = liveWebm();
    expect(durationOf(file)).toBeNull();
    const out = patchWebmDuration(file, 12_345)!;
    expect(out).not.toBeNull();
    expect(out.length).toBe(file.length + 11);
    expect(durationOf(out)).toBe(12_345);
    expect(out.subarray(out.length - tail.length)).toEqual(tail);
    // hlavička před Info beze změny, Segment má dál neznámou velikost
    expect(out.subarray(0, 28)).toEqual(file.subarray(0, 28)); // EBML + Segment + id Info
    // nová velikost Info sedí: za Info hned začíná Tracks
    const infoStart = out.indexOf(Buffer.from([0x15, 0x49, 0xa9, 0x66]));
    const size = out[infoStart + 4] & 0x7f;
    expect(out.subarray(infoStart + 5 + size, infoStart + 9 + size)).toEqual(Buffer.from([0x16, 0x54, 0xae, 0x6b]));
  });

  it('respektuje jiný TimecodeScale (1 µs → hodnota v mikrosekundách)', () => {
    const { file } = liveWebm(50, [timecodeScale(1000)]);
    expect(durationOf(patchWebmDuration(file, 2000)!)).toBe(2_000_000);
  });

  it('Segment se známou velikostí se o přidané bajty zvětší', () => {
    const body = Buffer.concat([info([timecodeScale()]), tracks(), cluster(30)]);
    const known = Buffer.concat([ebmlHeader(), Buffer.from([0x18, 0x53, 0x80, 0x67]), Buffer.from([0x01, 0, 0, 0, 0, 0, 0, body.length]), body]);
    const out = patchWebmDuration(known, 1000)!;
    const segSizeAt = out.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67])) + 4;
    expect(out[segSizeAt]).toBe(0x01);
    expect(out[segSizeAt + 7]).toBe(body.length + 11);
    expect(out.length - (segSizeAt + 8)).toBe(body.length + 11);
  });

  it('Duration už je a je kladná: nic se nemění (null); nulová se přepíše na místě', () => {
    const dur = (ms: number) => {
      const b = Buffer.alloc(8);
      b.writeDoubleBE(ms);
      return el([0x44, 0x89], b);
    };
    expect(patchWebmDuration(liveWebm(10, [timecodeScale(), dur(500)]).file, 9000)).toBeNull();
    const zero = liveWebm(10, [timecodeScale(), dur(0)]).file;
    const out = patchWebmDuration(zero, 9000)!;
    expect(out.length).toBe(zero.length);
    expect(durationOf(out)).toBe(9000);
  });

  it('nesrozumitelná hlavička nebo nulová délka: null, nic se nerozbije', () => {
    expect(patchWebmDuration(Buffer.from('tohle neni webm'), 1000)).toBeNull();
    expect(patchWebmDuration(Buffer.alloc(0), 1000)).toBeNull();
    expect(patchWebmDuration(liveWebm().file, 0)).toBeNull();
    expect(patchWebmDuration(liveWebm().file, Number.NaN)).toBeNull();
    expect(patchWebmDuration(liveWebm().file.subarray(0, 40), 1000)).toBeNull(); // useknutá hlavička
  });
});

describe('fixWebmFileDuration', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'viridis-webm-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('přepíše soubor větší než hlavička (stream) a zachová celý zbytek; opakované volání nic nemění', async () => {
    const { file, tail } = liveWebm(300_000); // > 64 kB hlavičky
    const path = join(dir, 'video-1.webm');
    writeFileSync(path, file);
    expect(await fixWebmFileDuration(path, 7000)).toBe(true);
    const out = readFileSync(path);
    expect(out.length).toBe(file.length + 11);
    expect(durationOf(out)).toBe(7000);
    expect(out.subarray(out.length - tail.length).equals(tail)).toBe(true);
    expect(existsSync(`${path}.tmp`)).toBe(false);
    expect(await fixWebmFileDuration(path, 7000)).toBe(false);
    expect(readFileSync(path).equals(out)).toBe(true);
  });

  it('soubor, kterému nerozumí, nechá být', async () => {
    const path = join(dir, 'video-1.webm');
    writeFileSync(path, 'nic');
    expect(await fixWebmFileDuration(path, 5000)).toBe(false);
    expect(readFileSync(path, 'utf8')).toBe('nic');
  });
});
