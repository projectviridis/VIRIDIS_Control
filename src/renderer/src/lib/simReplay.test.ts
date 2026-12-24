import { describe, expect, it } from 'vitest';
import type { MissionEvent, SimEvtEvent } from '@shared/missions';
import { lastIndexAtOrBefore, parseReplaySim, progressFromEvents } from './simReplay';

const pose = (t: number): MissionEvent => ({ t, k: 'sim', pos: [t, 0, 0], quat: [0, 0, 0, 1], ballastMl: 50, phase: 'running', elapsedS: t / 1000, score: 0, contacts: 0, courseSeed: null });
const evt = (t: number, ev: SimEvtEvent['ev']): SimEvtEvent => ({ t, k: 'simEvt', ev });

describe('rozbor simulátoru', () => {
  it('bez záznamů simulátoru vrací null', () => {
    expect(parseReplaySim([{ t: 0, k: 'evt', name: 'connect' }])).toBeNull();
  });

  it('seřadí polohy a události a udělá stopu', () => {
    const r = parseReplaySim([pose(200), pose(100), evt(150, { t: 0.15, type: 'contact', owner: 'tunnel' })])!;
    expect(r.poses.map((p) => p.t)).toEqual([100, 200]);
    expect(r.track).toEqual([[100, 0, 0], [200, 0, 0]]);
    expect(r.evts).toHaveLength(1);
  });

  it('půlení intervalu najde poslední prvek v čase', () => {
    const items = [{ t: 0 }, { t: 100 }, { t: 200 }];
    expect(lastIndexAtOrBefore(items, -1)).toBe(-1);
    expect(lastIndexAtOrBefore(items, 0)).toBe(0);
    expect(lastIndexAtOrBefore(items, 150)).toBe(1);
    expect(lastIndexAtOrBefore(items, 999)).toBe(2);
    expect(lastIndexAtOrBefore([], 5)).toBe(-1);
  });

  it('postup se skládá z událostí do času kurzoru', () => {
    const evts = [
      evt(1000, { t: 1, type: 'progress', item: 'startGate' }),
      evt(2000, { t: 2, type: 'progress', item: 'slalomEntry' }),
      evt(3000, { t: 3, type: 'progress', item: 'slalomPole', index: 0 }),
      evt(4000, { t: 4, type: 'progress', item: 'object', index: 1 }),
      evt(5000, { t: 5, type: 'contact', owner: 'slalom' }),
    ];
    const p = progressFromEvents(evts, 3500);
    expect(p.startGate).toBe(true);
    expect(p.slalom).toMatchObject({ entry: true, polesDone: 1, exit: false });
    expect(p.objectsInTarget).toEqual([false, false, false]);
    expect(progressFromEvents(evts, 9000).objectsInTarget).toEqual([false, true, false]);
  });

  it('nová jízda ve stejné misi začíná s prázdným postupem', () => {
    const evts = [
      evt(1000, { t: 1, type: 'progress', item: 'startGate' }),
      evt(2000, { t: 2, type: 'progress', item: 'tunnel' }),
      evt(3000, { t: 3, type: 'run', phase: 'finished', reason: 'stopped' }),
      evt(4000, { t: 4, type: 'run', phase: 'ready' }),
      evt(5000, { t: 5, type: 'run', phase: 'running' }),
      evt(6000, { t: 6, type: 'progress', item: 'startGate' }),
    ];
    expect(progressFromEvents(evts, 3500)).toMatchObject({ startGate: true, tunnel: true });
    expect(progressFromEvents(evts, 5500)).toMatchObject({ startGate: false, tunnel: false });
    expect(progressFromEvents(evts, 9000)).toMatchObject({ startGate: true, tunnel: false });
  });

  it('opakovaný vjezd do slalomu počítá sloupky znovu od nuly', () => {
    const evts = [
      evt(1000, { t: 1, type: 'progress', item: 'slalomEntry' }),
      evt(2000, { t: 2, type: 'progress', item: 'slalomPole', index: 0 }),
      evt(3000, { t: 3, type: 'progress', item: 'slalomPole', index: 1 }),
      evt(4000, { t: 4, type: 'progress', item: 'slalomEntry' }),
      evt(5000, { t: 5, type: 'progress', item: 'slalomPole', index: 0 }),
    ];
    expect(progressFromEvents(evts, 3500).slalom.polesDone).toBe(2);
    expect(progressFromEvents(evts, 9000).slalom.polesDone).toBe(1);
  });
});
