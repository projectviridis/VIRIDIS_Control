import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkSession, HEARTBEAT_TIMEOUT_MS, sanitizeControl, type EffectiveCommand } from './session';
import type { Link, LinkHandlers } from './link/Link';
import { FLAG_BITS } from '../shared/protocol';
import { makeTranslator, type Lang } from '../shared/i18n';

class FakeLink implements Link {
  simulated = false;
  portName = 'FAKE';
  baud = 9600;
  written: Uint8Array[] = [];
  handlers: LinkHandlers | null = null;
  open(h: LinkHandlers) {
    this.handlers = h;
    return Promise.resolve();
  }
  write(b: Uint8Array) {
    this.written.push(b);
    return Promise.resolve();
  }
  close() {
    return Promise.resolve();
  }
  commands() {
    return this.written.filter((f) => f[0] === 0xbb);
  }
}

const hooks = { onFrame: vi.fn(), onStatus: vi.fn() };
const control = { pressed: ['w' as const], motorPwm: [200, 200, 200, 200, 200, 200], pumpLimit: 100 };

describe('LinkSession: TX smyčka a bezpečnost', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function setup(kind: 'V4' | 'V6' = 'V4', ignoreFocus = false) {
    const link = new FakeLink();
    const s = new LinkSession({ kind, link, sendRateHz: 10, pumpMin: 20, ignoreFocus }, hooks);
    await s.start();
    return { s, link };
  }

  it('odesílá řídicí rámce ve zvolené frekvenci', async () => {
    const { s, link } = await setup();
    s.setControl(control);
    await vi.advanceTimersByTimeAsync(1000);
    expect(link.commands().length).toBeGreaterThanOrEqual(9);
    expect(link.commands().length).toBeLessThanOrEqual(11);
    await s.stop();
  });

  it('stisknuté klávesy projdou, dokud renderer posílá heartbeat', async () => {
    const { s, link } = await setup();
    s.setControl(control);
    await vi.advanceTimersByTimeAsync(150);
    expect(link.commands().at(-1)![1]).toBe(FLAG_BITS.w);
    await s.stop();
  });

  it('bez heartbeatu z rendereru > 500 ms se klávesy ignorují', async () => {
    const { s, link } = await setup();
    s.setControl(control);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_TIMEOUT_MS + 300);
    expect(link.commands().at(-1)![1]).toBe(0);
    await s.stop();
  });

  it('ztráta fokusu okna vynuluje flags, návrat fokusu je vrátí', async () => {
    const { s, link } = await setup();
    s.setControl(control);
    s.setFocused(false);
    await vi.advanceTimersByTimeAsync(250);
    expect(link.commands().at(-1)![1]).toBe(0);
    s.setFocused(true);
    s.setControl(control);
    await vi.advanceTimersByTimeAsync(150);
    expect(link.commands().at(-1)![1]).toBe(FLAG_BITS.w);
    await s.stop();
  });

  it('V6: minimum čerpadla se pošle až po prvním řídicím rámci', async () => {
    const { s, link } = await setup('V6');
    expect(await s.setPumpMin(30)).toMatchObject({ ok: false });
    s.setControl(control);
    await vi.advanceTimersByTimeAsync(150);
    const firstCmd = link.written.findIndex((f) => f[0] === 0xbb);
    const pumpMin = link.written.findIndex((f) => f[0] === 0xbf);
    expect(firstCmd).toBeGreaterThanOrEqual(0);
    expect(pumpMin).toBeGreaterThan(firstCmd);
    expect(await s.setPumpMin(30)).toEqual({ ok: true });
    await s.stop();
  });

  it('V4 minimum čerpadla neposílá, nulování hloubky jde jen na V4', async () => {
    const v4 = await setup('V4');
    v4.s.setControl(control);
    await vi.advanceTimersByTimeAsync(150);
    expect(v4.link.written.some((f) => f[0] === 0xbf)).toBe(false);
    expect(await v4.s.setPumpMin(30)).toMatchObject({ ok: false });
    expect(await v4.s.tareDepth()).toEqual({ ok: true });
    await v4.s.stop();
    const v6 = await setup('V6');
    expect(await v6.s.tareDepth()).toMatchObject({ ok: false });
    await v6.s.stop();
  });

  it('chybové hlášky jdou v jazyce z překladače (výchozí čeština)', async () => {
    const cz = await setup('V6');
    expect(await cz.s.tareDepth()).toEqual({ ok: false, error: 'Tato verze ponorky nemá externí hloubkoměr.' });
    await cz.s.stop();
    let lang: Lang = 'cs';
    const link = new FakeLink();
    const s = new LinkSession({ kind: 'V6', link, sendRateHz: 10, pumpMin: 20, t: makeTranslator(() => lang) }, hooks);
    await s.start();
    lang = 'en';
    expect(await s.tareDepth()).toEqual({ ok: false, error: 'This vehicle version has no external depth sensor.' });
    await s.stop();
  });

  it('při zastavení pošle stop rámec (flags 0, PWM 0)', async () => {
    const { s, link } = await setup();
    s.setControl(control);
    await vi.advanceTimersByTimeAsync(150);
    await s.stop();
    const last = link.written.at(-1)!;
    expect([...last]).toEqual([0xbb, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it('ve snímkovém režimu se fokus okna ignoruje', async () => {
    const { s, link } = await setup('V4', true);
    s.setControl(control);
    s.setFocused(false);
    await vi.advanceTimersByTimeAsync(150);
    expect(link.commands().at(-1)![1]).toBe(FLAG_BITS.w);
    await s.stop();
  });
});

describe('LinkSession: hook onCommand (záznam efektivního příkazu)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = async (onCommand: (c: EffectiveCommand) => void) => {
    const link = new FakeLink();
    const s = new LinkSession({ kind: 'V4', link, sendRateHz: 10, pumpMin: 20 }, { ...hooks, onCommand });
    await s.start();
    return { s, link };
  };

  it('ohlásí příkaz jen při změně, ne při každém rámci', async () => {
    const onCommand = vi.fn();
    const { s } = await make(onCommand);
    s.setControl(control);
    await vi.advanceTimersByTimeAsync(450); // ~4 rámce se stejným příkazem (pod limitem heartbeatu 500 ms)
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand.mock.calls[0][0]).toEqual({ flags: FLAG_BITS.w, pwm: [200, 200, 0, 0, 200, 200], pump: 100, gated: false });

    s.setControl({ ...control, pressed: [] });
    await vi.advanceTimersByTimeAsync(300);
    expect(onCommand).toHaveBeenCalledTimes(2);
    expect(onCommand.mock.calls[1][0]).toMatchObject({ flags: 0, gated: false });
    await s.stop();
  });

  it('efektivní příkaz: bez heartbeatu se zaznamená gated s nulovými flags a stop rámec při zastavení', async () => {
    const onCommand = vi.fn();
    const { s } = await make(onCommand);
    s.setControl(control);
    await vi.advanceTimersByTimeAsync(HEARTBEAT_TIMEOUT_MS + 400);
    const calls = onCommand.mock.calls.map((c) => c[0] as EffectiveCommand);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ flags: 0, gated: true });
    await s.stop();
    expect(onCommand.mock.calls.at(-1)![0]).toEqual({ flags: 0, pwm: [0, 0, 0, 0, 0, 0], pump: 0, gated: false });
  });

  it('výjimka z hooku TX smyčku nezastaví ani nezdrží', async () => {
    const { s, link } = await make(() => {
      throw new Error('disk plný');
    });
    s.setControl(control);
    await vi.advanceTimersByTimeAsync(1000);
    expect(link.commands().length).toBeGreaterThanOrEqual(9);
    expect(link.commands().some((f) => f[1] === FLAG_BITS.w)).toBe(true); // příkazy dál odcházejí (po 500 ms bez heartbeatu s flags 0)
    await expect(s.stop()).resolves.toBeUndefined();
  });
});

describe('sanitizeControl', () => {
  it('zahodí neznámé akce a ořeže PWM', () => {
    const s = sanitizeControl({ pressed: ['w', 'x' as never], motorPwm: [999, -5, Number.NaN], pumpLimit: 1000 });
    expect(s.pressed).toEqual(['w']);
    expect(s.motorPwm).toEqual([254, 0, 0, 0, 0, 0]);
    expect(s.pumpLimit).toBe(254);
  });

  it('nesmyslný vstup nevyhodí výjimku', () => {
    expect(sanitizeControl(null as never)).toEqual({ pressed: [], motorPwm: [0, 0, 0, 0, 0, 0], pumpLimit: 0 });
  });
});
