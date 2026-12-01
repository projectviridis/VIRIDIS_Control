import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeCommand, FrameParser, PROFILES, type InboundFrame } from '../../shared/protocol';
import type { SimState } from '../../shared/sim/types';
import { SimLink, STATE_PERIOD_MS, type SimStateInfo } from './SimLink';

describe('SimLink: stav simulátoru pro renderer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function open(opts: ConstructorParameters<typeof SimLink>[3] = {}, kind: 'V4' | 'V6' = 'V4') {
    const states: SimState[] = [];
    const infos: SimStateInfo[] = [];
    const frames: InboundFrame[] = [];
    const parser = new FrameParser();
    const link = new SimLink(kind, {}, undefined, {
      ...opts,
      onState: (s, i) => {
        states.push(s);
        infos.push(i);
        opts.onState?.(s, i);
      },
    });
    await link.open({ onData: (b) => frames.push(...parser.push(b)), onError: () => undefined, onClose: () => undefined });
    return { link, states, infos, frames };
  }

  it('posílá stav ~30× za sekundu ve tvaru SimState', async () => {
    const { link, states, infos } = await open();
    vi.advanceTimersByTime(1000);
    expect(STATE_PERIOD_MS).toBe(33);
    expect(states.length).toBeGreaterThanOrEqual(28);
    expect(states.length).toBeLessThanOrEqual(31);
    const s = states.at(-1)!;
    expect(s).toMatchObject({
      kind: 'V4',
      pumping: 'off',
      failsafe: true, // žádný příkaz nepřišel
      touching: null,
      courseSeed: null,
    });
    expect(s.t).toBeGreaterThan(0.9);
    expect(s.rov.pos).toHaveLength(3);
    expect(s.rov.quat).toHaveLength(4);
    expect(s.vel).toHaveLength(3);
    expect(s.angVel).toHaveLength(3);
    expect(s.thrust).toHaveLength(6);
    expect(s.pucks).toHaveLength(3);
    expect(s.run.phase).toBe('free');
    expect(s.events).toEqual([]);
    expect(infos.at(-1)).toEqual({ courseId: expect.any(String), lastRun: null });
    await link.close();
  });

  it('příkazy 0xBB hýbou ponorkou a události trati se doručí právě jednou', async () => {
    const { link, states } = await open();
    const sim = link.simulator!;
    sim.startRun();
    const prof = PROFILES.V4;
    for (let i = 0; i < 40; i++) {
      await link.write(encodeCommand(prof, ['w'], [200, 200, 200, 200, 200, 200], 200));
      vi.advanceTimersByTime(100);
    }
    // start je u stěny z = 0 přídí do bazénu (kurz 180° = +Z)
    const z0 = states[0].rov.pos[2];
    const last = states.at(-1)!;
    expect(last.rov.pos[2]).toBeGreaterThan(z0);
    expect(Math.max(...last.thrust)).toBeGreaterThan(0.1);
    expect(last.run.phase).toBe('running');
    const all = states.flatMap((s) => s.events);
    expect(all.filter((e) => e.type === 'run' && e.phase === 'ready')).toHaveLength(1);
    await link.close();
  });

  it('počáteční fyzika z nastavení se použije', async () => {
    const { link } = await open({ params: { thrustMaxN: 0.4, dryMass: 2.2 } });
    expect(link.simulator!.currentParams.thrustMaxN).toBe(0.4);
    expect(link.simulator!.currentParams.dryMass).toBe(2.2);
    await link.close();
  });

  it('chyba simulátoru ani posluchače stavu nevyhodí výjimku do TX smyčky', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { link, states } = await open({
      onState: () => {
        throw new Error('posluchač');
      },
    });
    link.simulator!.write = () => {
      throw new Error('simulátor');
    };
    await expect(link.write(new Uint8Array([0xbb, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).resolves.toBeUndefined();
    expect(() => vi.advanceTimersByTime(500)).not.toThrow();
    expect(states.length).toBeGreaterThan(5); // časovač běží dál
    expect(err).toHaveBeenCalledTimes(1); // první chyba se zaloguje, další ne
    err.mockRestore();
    await link.close();
  });

  it('po zavření stav ani rámce nejdou dál a zápis je odmítnut', async () => {
    const { link, states } = await open();
    vi.advanceTimersByTime(200);
    await link.close();
    const n = states.length;
    vi.advanceTimersByTime(500);
    expect(states.length).toBe(n);
    expect(link.simulator).toBeNull();
    await expect(link.write(new Uint8Array([0]))).rejects.toThrow();
  });
});
