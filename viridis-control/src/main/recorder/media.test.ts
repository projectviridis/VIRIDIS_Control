import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mediaPathFromUrl, parseRange, serveMediaFile } from './media';

describe('parseRange (HTTP Range)', () => {
  it('rozsah od–do, otevřený konec, poslední n bajtů', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 });
    expect(parseRange('bytes=0-0', 1000)).toEqual({ start: 0, end: 0 });
  });

  it('konec za koncem souboru se ořízne', () => {
    expect(parseRange('bytes=990-5000', 1000)).toEqual({ start: 990, end: 999 });
  });

  it('nesplnitelný rozsah = invalid (416)', () => {
    expect(parseRange('bytes=1000-', 1000)).toBe('invalid');
    expect(parseRange('bytes=2000-3000', 1000)).toBe('invalid');
    expect(parseRange('bytes=50-10', 1000)).toBe('invalid');
    expect(parseRange('bytes=-0', 1000)).toBe('invalid');
    expect(parseRange('bytes=0-10', 0)).toBe('invalid');
  });

  it('chybějící nebo nesrozumitelná hlavička = null (celý soubor)', () => {
    expect(parseRange(null, 1000)).toBeNull();
    expect(parseRange(undefined, 1000)).toBeNull();
    expect(parseRange('', 1000)).toBeNull();
    expect(parseRange('items=0-1', 1000)).toBeNull();
    expect(parseRange('bytes=0-1,5-9', 1000)).toBeNull();
    expect(parseRange('bytes=-', 1000)).toBeNull();
    expect(parseRange('bytes=a-b', 1000)).toBeNull();
  });
});

describe('mediaPathFromUrl: jen video-N.webm platné mise', () => {
  const root = join(tmpdir(), 'viridis-media-root');
  const ok = 'viridis-media://mission/20261201-093000-prehrada/video-2.webm';

  it('platná adresa vede do složky mise', () => {
    expect(mediaPathFromUrl(ok, root)).toBe(join(root, '20261201-093000-prehrada', 'video-2.webm'));
  });

  it('cokoli jiného je null: špatný host / protokol, traversal, jiné soubory, kódovaná tečka a lomítko', () => {
    const bad = [
      'viridis-media://other/20261201-093000-prehrada/video-2.webm',
      'https://mission/20261201-093000-prehrada/video-2.webm',
      'viridis-media://mission/20261201-093000-prehrada/mission.json',
      'viridis-media://mission/20261201-093000-prehrada/events.ndjson',
      'viridis-media://mission/20261201-093000-prehrada/video-2.webm/x',
      'viridis-media://mission/20261201-093000-prehrada/../video-2.webm',
      'viridis-media://mission/%2e%2e/video-2.webm',
      'viridis-media://mission/20261201-093000-prehrada/%2e%2e%2fvideo-2.webm',
      'viridis-media://mission/20261201-093000-prehrada%2f..%2fx/video-2.webm',
      'viridis-media://mission/20261201-093000-prehrada/video-2.webm.tmp',
      'viridis-media://mission//video-2.webm',
      'viridis-media://mission/video-2.webm',
      'nesmysl',
    ];
    for (const url of bad) expect(mediaPathFromUrl(url, root), url).toBeNull();
  });
});

describe('serveMediaFile', () => {
  let dir: string;
  let file: string;
  const bytes = Buffer.from(Array.from({ length: 100 }, (_, i) => i));
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'viridis-serve-'));
    file = join(dir, 'video-1.webm');
    writeFileSync(file, bytes);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const body = async (r: Response) => Buffer.from(await r.arrayBuffer());

  it('bez Range: 200, celý soubor, Accept-Ranges', async () => {
    const r = await serveMediaFile(file, null);
    expect(r.status).toBe(200);
    expect(r.headers.get('accept-ranges')).toBe('bytes');
    expect(r.headers.get('content-length')).toBe('100');
    expect(r.headers.get('content-type')).toBe('video/webm');
    expect(await body(r)).toEqual(bytes);
  });

  it('Range: 206, Content-Range a přesně požadované bajty', async () => {
    const r = await serveMediaFile(file, 'bytes=10-19');
    expect(r.status).toBe(206);
    expect(r.headers.get('content-range')).toBe('bytes 10-19/100');
    expect(r.headers.get('content-length')).toBe('10');
    expect(await body(r)).toEqual(bytes.subarray(10, 20));
    const tail = await serveMediaFile(file, 'bytes=-5');
    expect(tail.headers.get('content-range')).toBe('bytes 95-99/100');
    expect(await body(tail)).toEqual(bytes.subarray(95));
    const open = await serveMediaFile(file, 'bytes=90-');
    expect(await body(open)).toEqual(bytes.subarray(90));
  });

  it('nesplnitelný rozsah: 416 s Content-Range */velikost', async () => {
    const r = await serveMediaFile(file, 'bytes=500-');
    expect(r.status).toBe(416);
    expect(r.headers.get('content-range')).toBe('bytes */100');
  });

  it('chybějící soubor: 404; HEAD vrací hlavičky bez těla', async () => {
    expect((await serveMediaFile(join(dir, 'video-9.webm'), null)).status).toBe(404);
    const head = await serveMediaFile(file, 'bytes=0-9', 'HEAD');
    expect(head.status).toBe(206);
    expect(head.headers.get('content-length')).toBe('10');
    expect((await body(head)).length).toBe(0);
  });
});
