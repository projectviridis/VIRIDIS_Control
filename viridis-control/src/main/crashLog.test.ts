import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { clean, CrashLog, sanitizeRendererReport } from './crashLog';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'viridis-log-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const day = (iso: string) => () => new Date(iso);

describe('CrashLog', () => {
  it('zapíše řádek se zdrojem a u chyby i stack (bez zdvojené první řádky)', () => {
    const d = tmp();
    const log = new CrashLog(d, day('2026-12-01T10:00:00Z'));
    log.info('app', 'start');
    log.error('main', new TypeError('bum'), 'nezachycená výjimka');
    const text = readFileSync(join(d, 'viridis-2026-12-01.log'), 'utf8');
    expect(text).toMatch(/^2026-12-01T10:00:00.000Z INFO  app +start$/m);
    expect(text).toMatch(/ERROR main +nezachycená výjimka: TypeError: bum/);
    expect(text).toMatch(/^ {4}at /m);
    expect(text.match(/TypeError: bum/g)).toHaveLength(1);
  });

  it('nové dny jdou do nových souborů, starší než 14 souborů se smažou', () => {
    const d = tmp();
    for (let i = 1; i <= 20; i++) writeFileSync(join(d, `viridis-2026-11-${String(i).padStart(2, '0')}.log`), 'x\n');
    writeFileSync(join(d, 'cizi.txt'), 'nechat');
    new CrashLog(d, day('2026-12-01T00:00:00Z')).info('app', 'start');
    const files = readdirSync(d).sort();
    expect(files).toContain('cizi.txt');
    expect(files).toContain('viridis-2026-12-01.log');
    expect(files.filter((f) => f.startsWith('viridis-'))).toHaveLength(15);
    expect(files).not.toContain('viridis-2026-11-01.log');
  });

  it('přeplněný soubor: jedno varování, další záznamy ten den nejdou', () => {
    const d = tmp();
    const file = join(d, 'viridis-2026-12-01.log');
    writeFileSync(file, 'x'.repeat(5 * 1024 * 1024 + 10));
    const log = new CrashLog(d, day('2026-12-01T00:00:00Z'));
    log.error('main', new Error('a'));
    log.error('main', new Error('b'));
    const tail = readFileSync(file, 'utf8').slice(5 * 1024 * 1024 + 10);
    expect(tail.match(/WARN/g)).toHaveLength(1);
    expect(tail).not.toContain('Error');
  });

  it('nikdy nevyhodí výjimku, ani když do složky nejde zapisovat', () => {
    const d = tmp();
    const blocker = join(d, 'soubor');
    writeFileSync(blocker, '');
    const log = new CrashLog(join(blocker, 'logs')); // „složka“ uvnitř souboru
    expect(() => log.error('main', new Error('x'))).not.toThrow();
    expect(() => log.error('main', { cyklus: undefined })).not.toThrow();
  });
});

describe('hlášení chyb z rendereru', () => {
  it('ověří tvar, ořízne a odstraní řídicí znaky', () => {
    expect(sanitizeRendererReport(null)).toBeNull();
    expect(sanitizeRendererReport({ where: 'x' })).toBeNull();
    const r = sanitizeRendererReport({ where: 'kompas\nX', message: 'a\u0000b'.padEnd(10000, 'c'), stack: 'line1\nline2', extra: 1 });
    expect(r?.where).toBe('kompas X');
    expect(r?.message.startsWith('a b')).toBe(true);
    expect(r?.message.length).toBeLessThanOrEqual(4001);
    expect(r?.stack).toBe('line1\nline2');
    expect(r).not.toHaveProperty('extra');
    expect(sanitizeRendererReport({ message: 'm' })?.where).toBe('renderer');
  });

  it('clean: řádky jen když se chtějí', () => {
    expect(clean('a\nb\tc', 10)).toBe('a b c');
    expect(clean('a\nb', 10, true)).toBe('a\nb');
    expect(clean('abcdef', 3)).toBe('abc…');
  });
});
