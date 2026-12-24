import { describe, expect, it } from 'vitest';
import { ROBO2027, type Vec3 } from './course';
import { DEFAULT_SIM_PARAMS, NEUTRAL_ML, type SimParams } from './params';
import { RovPhysics, type PhysicsCommand } from './physics';
import { headingDegOf, pitchRollDegOf, qAxisAngle, qMul, quatFromHeading } from './vec';

const P = DEFAULT_SIM_PARAMS.V4;
const idle: PhysicsCommand = { duty: [0, 0, 0, 0, 0, 0], pump: 0 };
const duty = (motors: Record<number, number>): number[] => [1, 2, 3, 4, 5, 6].map((m) => motors[m] ?? 0);

/** Volná voda uprostřed přípravné zóny (daleko od překážek). */
const OPEN: Vec3 = [6, -1.2, 6];

function sim(params: Partial<SimParams> = {}, pos: Vec3 = OPEN, heading = 90): RovPhysics {
  // většina testů běží ponořená s neutrálním balastem (výchozí start je na hladině s prázdným)
  const s = new RovPhysics({ ...P, initialBallastMl: NEUTRAL_ML, ...params }, ROBO2027);
  s.reset(pos, heading);
  return s;
}

function run(s: RovPhysics, seconds: number, cmd: PhysicsCommand = idle, dt = 0.01): void {
  for (let t = 0; t < seconds; t += dt) s.step(dt, cmd);
}

describe('fyzika: vztlak a balast', () => {
  it('s neutrálním balastem se drží v hloubce', () => {
    const s = sim();
    run(s, 20);
    expect(Math.abs(s.pos[1] - OPEN[1])).toBeLessThan(0.03);
  });

  it('s prázdným balastem vyplave a zůstane na hladině (mírně kladný vztlak)', () => {
    const s = sim({ initialBallastMl: 0 });
    run(s, 60);
    const h = P.envelope[1];
    expect(s.pos[1]).toBeGreaterThan(-h / 2);
    expect(s.pos[1]).toBeLessThan(h / 2);
    expect(Math.abs(s.vel[1])).toBeLessThan(0.01);
  });

  it('peristaltické čerpadlo plní 39 ml/min a ponorka klesá', () => {
    const s = sim();
    run(s, 30, { duty: duty({}), pump: 1 });
    expect(s.ballastMl).toBeCloseTo(NEUTRAL_ML + 39 / 2, 0);
    expect(s.pos[1]).toBeLessThan(OPEN[1] - 0.2);
  });

  it('poloviční střída čerpadla = poloviční průtok', () => {
    const s = sim({ initialBallastMl: 50 });
    run(s, 60, { duty: duty({}), pump: -0.5 });
    expect(s.ballastMl).toBeCloseTo(50 - 19.5, 0);
  });

  it('rovné plnění skoro nenaklání (voda se rozdělí do komor po celém obvodu)', () => {
    const s = sim({ initialBallastMl: 0 }, [6, -1.2, 6]);
    let worst = 0;
    for (let t = 0; t < 150; t += 0.01) {
      s.step(0.01, { duty: duty({}), pump: 1 });
      const { pitchDeg, rollDeg } = pitchRollDegOf(s.q);
      worst = Math.max(worst, Math.abs(pitchDeg), Math.abs(rollDeg));
    }
    expect(worst).toBeLessThan(3);
  });

  it('výtlak a střed vztlaku z 3D modelu, neutrál při 15 ml, s neutrálem stojí rovně', () => {
    expect(P.displacedVolume).toBeCloseTo(1.97e-3, 5);
    expect(P.cbOffset[1]).toBeCloseTo(-0.006, 4);
    expect(P.dryMass + NEUTRAL_ML / 1000).toBeCloseTo(P.displacedVolume * 1000, 6);
    const s = sim();
    run(s, 30);
    const { pitchDeg, rollDeg } = pitchRollDegOf(s.q);
    expect(Math.abs(pitchDeg)).toBeLessThan(0.3);
    expect(Math.abs(rollDeg)).toBeLessThan(0.3);
  });
});

describe('fyzika: balast ve dvojité stěně (komory z 3D modelu)', () => {
  /** Překážka drží ponorku `holdS` sekund nakloněnou o 15° na pravobok, pak ji pustí. */
  const knock = (s: RovPhysics, holdS: number) => {
    const tilted = qMul(quatFromHeading(90), qAxisAngle([0, 0, 1], (-15 * Math.PI) / 180));
    for (let t = 0; t < holdS; t += 0.01) {
      s.q = tilted;
      s.w = [0, 0, 0];
      s.step(0.01, idle);
    }
    expect(pitchRollDegOf(s.q).rollDeg).toBeGreaterThan(14);
  };
  const roll = (s: RovPhysics) => pitchRollDegOf(s.q).rollDeg;

  it('krátký náraz (1 s) – voda nestihne přetéct, ponorka se hned srovná', () => {
    const s = sim();
    knock(s, 1);
    run(s, 10);
    expect(Math.abs(roll(s))).toBeLessThan(0.5);
  });

  it('dlouho zaklíněná (20 s) – voda přeteče, náklon pak drží desítky sekund a srovná se pomalu', () => {
    const s = sim();
    knock(s, 20);
    run(s, 3);
    const a3 = roll(s);
    run(s, 27);
    const a30 = roll(s);
    run(s, 150);
    const a180 = roll(s);
    expect(a3).toBeGreaterThan(1.2);
    expect(a30).toBeGreaterThan(0.5);
    expect(a30).toBeLessThan(a3);
    expect(Math.abs(a180)).toBeLessThan(a30 / 2);
  });

  it('bez vody v balastu se srovná hned i po dlouhém náklonu', () => {
    const s = sim({ initialBallastMl: 0 }, [6, -0.5, 6]);
    knock(s, 20);
    run(s, 10);
    expect(Math.abs(roll(s))).toBeLessThan(0.3);
  });
});

describe('fyzika: trysky a odpor', () => {
  it('W (M1 + M6) jede rovně vpřed s rozumnou rychlostí', () => {
    const s = sim();
    run(s, 25, { duty: duty({ 1: 1, 6: 1 }), pump: 0 });
    const speed = Math.hypot(s.vel[0], s.vel[2]);
    expect(speed).toBeGreaterThan(0.12);
    expect(speed).toBeLessThan(0.3);
    expect(s.vel[0]).toBeGreaterThan(0); // kurz 90° = +X
    expect(Math.abs(headingDegOf(s.q) - 90)).toBeLessThan(3);
  });

  it('S (M2 + M5) couvá', () => {
    const s = sim();
    run(s, 10, { duty: duty({ 2: 1, 5: 1 }), pump: 0 });
    expect(s.vel[0]).toBeLessThan(-0.05);
  });

  it('D (M1 + M5) otáčí doprava (kurz roste), rozumnou rychlostí', () => {
    const s = sim();
    run(s, 1, { duty: duty({ 1: 1, 5: 1 }), pump: 0 });
    const h0 = headingDegOf(s.q);
    run(s, 2, { duty: duty({ 1: 1, 5: 1 }), pump: 0 });
    const rate = (((headingDegOf(s.q) - h0 + 540) % 360) - 180) / 2;
    expect(rate).toBeGreaterThan(20);
    expect(rate).toBeLessThan(120);
  });

  it('pod mrtvým pásmem se tryska nerozběhne', () => {
    const s = sim();
    run(s, 5, { duty: duty({ 1: 0.3, 6: 0.3 }), pump: 0 });
    expect(Math.hypot(s.vel[0], s.vel[2])).toBeLessThan(0.005);
  });
});

describe('fyzika: kolize', () => {
  it('neprojede slalomovým sloupkem a kontakt se připíše slalomu', () => {
    const pole = ROBO2027.slalom.poles[0].base;
    const s = sim({}, [pole[0] - 0.4, -1.6, pole[2]], 90);
    let touched = false;
    for (let t = 0; t < 10; t += 0.01) {
      s.step(0.01, { duty: duty({ 1: 1, 6: 1 }), pump: 0 });
      if (s.contacts.has('slalom')) touched = true;
    }
    expect(touched).toBe(true);
    expect(s.pos[0]).toBeLessThan(pole[0]);
  });

  it('nepropadne dnem', () => {
    const s = sim({ initialBallastMl: 150 }, [6, -2.0, 6]);
    run(s, 30);
    expect(s.pos[1] - P.envelope[1] / 2).toBeGreaterThan(-ROBO2027.pool.depth - 0.02);
  });

  it('objekt spadlý vedle desky se přes její hranu nevrátí nahoru', () => {
    const pl = ROBO2027.plate;
    const floor = -ROBO2027.pool.depth;
    const r = pl.pucks[0].radius;
    const [cx, , cz] = pl.topCenter;
    // ze všech čtyř stran: výchozí poloha 5 cm od hrany, rychlost směrem k desce
    for (const [sx, sz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const s = sim();
      const p = s.pucks[0];
      p.pos = [cx + sx * (pl.sizeX / 2 + 0.05), floor, cz + sz * (pl.sizeZ / 2 + 0.05)];
      p.vel = [-sx * 0.6, 0, -sz * 0.6];
      run(s, 2);
      const gap = Math.max(Math.abs(p.pos[0] - cx) - pl.sizeX / 2, Math.abs(p.pos[2] - cz) - pl.sizeZ / 2);
      expect(p.pos[1]).toBeCloseTo(floor, 4);
      expect(gap).toBeGreaterThan(r - 0.003);
      expect(gap).toBeLessThan(0.05);
    }
  });

  it('objekt sjede přes hranu desky na dno', () => {
    const pl = ROBO2027.plate;
    const s = sim();
    const p = s.pucks[0];
    p.pos = [pl.topCenter[0] - pl.sizeX / 2 + 0.02, pl.topCenter[1], pl.topCenter[2]];
    p.vel = [-0.6, 0, 0];
    run(s, 3);
    expect(p.pos[0]).toBeLessThan(pl.topCenter[0] - pl.sizeX / 2);
    expect(p.pos[1]).toBeCloseTo(-ROBO2027.pool.depth, 4);
  });

  it('objekt jde trupem odtlačit po desce', () => {
    const pk = ROBO2027.plate.pucks[2].base;
    const s = sim({}, [pk[0] - 0.25, pk[1] + P.envelope[1] / 2 + 0.005, pk[2]], 90);
    const x0 = s.pucks[2].pos[0];
    run(s, 15, { duty: duty({ 1: 1, 6: 1 }), pump: 0 });
    expect(s.pucks[2].pos[0]).toBeGreaterThan(x0 + 0.05);
    expect(s.pucks[2].pos[1]).toBeCloseTo(ROBO2027.plate.topCenter[1], 3);
  });
});
