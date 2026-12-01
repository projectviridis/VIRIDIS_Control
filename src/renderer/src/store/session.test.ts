import { describe, expect, it } from 'vitest';
import { crcWindowRate } from './session';

describe('podíl CRC chyb za 10 s', () => {
  it('bez dostatku vzorků je 0', () => {
    expect(crcWindowRate([], 1000)).toEqual({ rate: 0, total: 0 });
    expect(crcWindowRate([{ t: 1000, frames: 5, errors: 1 }], 1000)).toEqual({ rate: 0, total: 0 });
  });

  it('počítá rozdíl čítačů v okně', () => {
    const samples = [
      { t: 1000, frames: 100, errors: 10 },
      { t: 6000, frames: 110, errors: 12 },
      { t: 10000, frames: 116, errors: 14 },
    ];
    const r = crcWindowRate(samples, 10500);
    expect(r.total).toBe(20);
    expect(r.rate).toBeCloseTo(0.2);
  });

  it('starší vzorky mimo okno se ignorují', () => {
    const samples = [
      { t: 0, frames: 0, errors: 0 },
      { t: 20000, frames: 100, errors: 50 },
      { t: 25000, frames: 130, errors: 50 },
    ];
    expect(crcWindowRate(samples, 26000)).toMatchObject({ rate: 0, total: 30 });
  });
});
