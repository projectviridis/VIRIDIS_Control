/**
 * Servírování videa ze záznamu misí přes `viridis-media://mission/<id>/<video-N.webm>`.
 * Čisté funkce bez Electronu (testovatelné); registraci protokolu dělá `mediaProtocol.ts`.
 * HTTP Range je implementovaný ručně: bez něj `<video>` neumí skákat.
 */
import { createReadStream, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { isMissionId, isVideoFile } from '../../shared/missions';
import { missionDir } from './missionStore';

export const MEDIA_SCHEME = 'viridis-media';
export const MEDIA_HOST = 'mission';

export type ByteRange = { start: number; end: number };

/**
 * Rozebere hlavičku `Range: bytes=…` pro soubor o `size` bajtech.
 * `null` = hlavička chybí nebo jí nerozumím (odpoví se celým souborem), `'invalid'` = nesplnitelný rozsah (416).
 */
export function parseRange(header: string | null | undefined, size: number): ByteRange | 'invalid' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === '' && b === '') return null;
  if (size <= 0) return 'invalid';
  if (a === '') {
    // poslední n bajtů
    const n = Number(b);
    if (n <= 0) return 'invalid';
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  if (start >= size) return 'invalid';
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  if (end < start) return 'invalid';
  return { start, end };
}

/** URL `viridis-media://mission/<id>/<file>` → cesta k souboru, nebo null (cokoli nesedí do přísných vzorů). */
export function mediaPathFromUrl(rawUrl: string, root: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== `${MEDIA_SCHEME}:` || url.hostname !== MEDIA_HOST) return null;
  const parts = url.pathname.split('/');
  // ['', id, file]; žádné kódování ani tečky: vzory ID a souboru je nepustí
  if (parts.length !== 3 || parts[0] !== '') return null;
  const [, id, file] = parts;
  if (!isMissionId(id) || !isVideoFile(file)) return null;
  const dir = missionDir(root, id);
  return dir ? join(dir, file) : null;
}

/** Odpověď 200 / 206 / 416 pro soubor; `method` HEAD vrací jen hlavičky. */
export async function serveMediaFile(file: string, rangeHeader: string | null, method = 'GET'): Promise<Response> {
  let size: number;
  try {
    const st = await fs.stat(file);
    if (!st.isFile()) return new Response(null, { status: 404 });
    size = st.size;
  } catch {
    return new Response(null, { status: 404 });
  }
  const base = { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const range = parseRange(rangeHeader, size);
  if (range === 'invalid') {
    return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  const length = size === 0 ? 0 : end - start + 1;
  const headers = { ...base, 'Content-Length': String(length) };
  const body =
    method === 'HEAD' || length === 0 ? null : (Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream);
  if (range) return new Response(body, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}` } });
  return new Response(body, { status: 200, headers });
}
