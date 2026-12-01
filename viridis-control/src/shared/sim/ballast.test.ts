import { describe, expect, it } from 'vitest';
import { BallastNetwork, buildBallastGeometry } from './ballast';
import { BALLAST_HALF_CELLS, BALLAST_MODEL_ML } from './ballastGeometry';
import type { Vec3 } from './course';

const UP: Vec3 = [0, 1, 0];
const deg = Math.PI / 180;
/** „Nahoru“ v tělesové soustavě při náklonu na pravobok o `a` (pravobok +X jde dolů). */
const rolled = (a: number): Vec3 => [-Math.sin(a * deg), Math.cos(a * deg), 0];
/** Příď (−Z) dolů o `a`. */
const bowDown = (a: number): Vec3 => [0, Math.cos(a * deg), Math.sin(a * deg)];

function net(ml: number, up: Vec3 = UP, cap = 166): BallastNetwork {
  const n = new BallastNetwork(buildBallastGeometry(cap));
  n.setTotal(ml, up);
  return n;
}

describe('balast: geometrie z 3D modelu', () => {
  it('48 komor, objem modelu ~166 ml, přeškálování na zadanou kapacitu', () => {
    expect(BALLAST_HALF_CELLS.length * 2).toBe(48);
    expect(BALLAST_MODEL_ML).toBeGreaterThan(150);
    expect(BALLAST_MODEL_ML).toBeLessThan(175);
    expect(new BallastNetwork(buildBallastGeometry(166)).capacityMl).toBeCloseTo(166, 6);
    expect(new BallastNetwork(buildBallastGeometry(100)).capacityMl).toBeCloseTo(100, 6);
  });

  it('ve vodorovné poloze je voda souměrně po bocích, dole', () => {
    const n = net(50);
    const cg = n.cg(UP);
    expect(Math.abs(cg[0])).toBeLessThan(1e-9);
    expect(cg[1]).toBeLessThan(-0.035);
    expect(n.totalMl).toBeCloseTo(50, 6);
  });
});

describe('balast: přelévání otvory mezi komorami', () => {
  it('voda se nikam neztrácí', () => {
    const n = net(50);
    for (let i = 0; i < 3000; i++) n.step(0.01, rolled(20), 0, 2e-6);
    expect(n.totalMl).toBeCloseTo(50, 6);
  });

  it('při náklonu přetéká do nižších komor pomalu (desítky sekund)', () => {
    const target = net(50, rolled(15)).cg(rolled(15))[0];
    expect(target).toBeGreaterThan(0.005);
    const n = net(50);
    const x = (sec: number) => {
      for (let t = 0; t < sec; t += 0.01) n.step(0.01, rolled(15), 0, 2e-6);
      return n.cg(rolled(15))[0] / target;
    };
    expect(x(1)).toBeLessThan(0.15);
    expect(x(29)).toBeGreaterThan(0.2);
    expect(x(170)).toBeGreaterThan(0.7);
  });

  it('větší otvory = rychlejší přelévání', () => {
    const after = (hole: number) => {
      const n = net(50);
      for (let t = 0; t < 10; t += 0.01) n.step(0.01, bowDown(10), 0, hole);
      return n.cg(bowDown(10))[2];
    };
    // příď dolů → voda k přídi (−Z)
    expect(after(8e-6)).toBeLessThan(after(2e-6));
    expect(after(2e-6)).toBeLessThan(net(50).cg(UP)[2]);
  });

  it('čerpadlo plní rovnoměrně – hladina ve všech komorách stejná, těžiště uprostřed', () => {
    const n = net(0);
    for (let t = 0; t < 60; t += 0.01) n.step(0.01, UP, 39 / 60, 2e-6);
    expect(n.totalMl).toBeCloseTo(39, 1);
    expect(Math.abs(n.cg(UP)[0])).toBeLessThan(1e-6);
    const ref = net(39);
    // plné malé komory pod oknem kamery drží pár setin ml „pod tlakem“ navíc (model tlaku)
    for (let i = 0; i < n.vol.length; i++) expect(Math.abs(n.vol[i] - ref.vol[i])).toBeLessThan(0.1);
  });

  it('s přívodem z CAD čerpadlo plní a vypouští jen jeho komoru (prázdná = saje vzduch)', () => {
    const g = buildBallastGeometry(166, true);
    expect(g.inlet).not.toBeNull();
    const n = new BallastNetwork(g);
    n.setTotal(0, UP);
    n.step(1, UP, 2, 3.8e-6);
    expect(n.vol[g.inlet!]).toBeGreaterThan(1.5);
    expect(n.totalMl).toBeCloseTo(2, 6);
    const m = new BallastNetwork(g);
    m.setTotal(20, UP);
    m.vol[g.inlet!] = 0;
    const before = m.totalMl;
    m.step(0.01, UP, -10, 3.8e-6);
    expect(m.totalMl).toBeCloseTo(before, 9); // prázdný přívod: čerpadlo nic nevysaje
    expect(buildBallastGeometry(166).inlet).toBeNull();
  });

  it('vypouštění nejde pod nulu', () => {
    const n = net(5);
    for (let t = 0; t < 30; t += 0.01) n.step(0.01, UP, -39 / 60, 2e-6);
    expect(n.totalMl).toBeGreaterThanOrEqual(0);
    expect(n.totalMl).toBeLessThan(0.01);
  });
});
