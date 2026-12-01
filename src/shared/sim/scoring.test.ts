import { describe, expect, it } from 'vitest';
import { ROBO2027 as C, type CourseElementId, type Vec3 } from './course';
import { RunScorer, type ScoredBody } from './scoring';

/** Falešná ponorka: osově zarovnaná obálka 140 × 120 × 195 mm (delší osa ve směru X). */
class Body implements ScoredBody {
  pos: Vec3;
  contacts = new Map<CourseElementId, number>();
  pucks = C.plate.pucks.map((p) => ({ pos: [...p.base] as Vec3 }));
  constructor(p: Vec3) {
    this.pos = [...p];
  }
  envelopeCorners(): Vec3[] {
    const out: Vec3[] = [];
    for (const dx of [-0.0975, 0.0975]) for (const dy of [-0.06, 0.06]) for (const dz of [-0.07, 0.07]) out.push([this.pos[0] + dx, this.pos[1] + dy, this.pos[2] + dz]);
    return out;
  }
}

const FLOOR = -C.pool.depth;
const Y = FLOOR + 0.5; // výška pro průjezd branami a tunelem
const gz = C.startGate.floorCenter[2];

function setup() {
  const sc = new RunScorer(C, 195);
  const b = new Body([C.start.pos[0], Y, gz]);
  sc.startRun(null);
  sc.update(0.01, b, true); // první pohyb spustí hodiny
  return { sc, b };
}

/** Projede body cesty po krocích 2 cm (10 ms na krok). */
function drive(sc: RunScorer, b: Body, path: Vec3[]): void {
  for (const target of path) {
    const d = Math.hypot(target[0] - b.pos[0], target[1] - b.pos[1], target[2] - b.pos[2]);
    const n = Math.max(1, Math.ceil(d / 0.02));
    const start = [...b.pos];
    for (let i = 1; i <= n; i++) {
      b.pos = [0, 1, 2].map((k) => start[k] + ((target[k] - start[k]) * i) / n) as Vec3;
      sc.update(0.01, b, true);
    }
  }
}

const gateX = (g: { floorCenter: Vec3 }) => g.floorCenter[0];
const poleX = (i: number) => C.slalom.poles[i].base[0];

describe('hodnocení jízdy ROBO 2027', () => {
  it('hodiny se spustí až prvním pohybem', () => {
    const sc = new RunScorer(C, 195);
    const b = new Body([C.start.pos[0], Y, gz]);
    sc.startRun(null);
    sc.update(1, b, false);
    expect(sc.state.phase).toBe('ready');
    expect(sc.state.elapsedS).toBe(0);
    sc.update(0.5, b, true);
    expect(sc.state.phase).toBe('running');
    expect(sc.state.elapsedS).toBeCloseTo(0.5);
  });

  it('startovní brána: počítá se jen průjezd otvorem a celou ponorkou', () => {
    const { sc, b } = setup();
    drive(sc, b, [[gateX(C.startGate) + 0.05, Y, gz]]);
    expect(sc.state.progress.startGate).toBe(false); // střed za rovinou, záď ještě ne
    drive(sc, b, [[gateX(C.startGate) + 0.3, Y, gz]]);
    expect(sc.state.progress.startGate).toBe(true);
    expect(sc.state.scoreBreakdown.startGate).toBe(10);
  });

  it('nad sloupky brány se průjezd nepočítá', () => {
    const { sc, b } = setup();
    drive(sc, b, [[C.start.pos[0], -0.5, gz], [gateX(C.startGate) + 0.5, -0.5, gz]]);
    expect(sc.state.progress.startGate).toBe(false);
  });

  it('slalom bez projeté startovní brány se nepočítá', () => {
    const { sc, b } = setup();
    // objet bránu bokem
    drive(sc, b, [[C.start.pos[0], Y, gz + 1.5], [gateX(C.slalom.entry) - 0.3, Y, gz + 1.5], [gateX(C.slalom.entry) - 0.3, Y, gz]]);
    drive(sc, b, [[poleX(0) - 0.2, Y, gz + 0.4], [poleX(1), Y, gz - 0.4], [poleX(2), Y, gz + 0.4], [gateX(C.slalom.exit) + 0.4, Y, gz]]);
    expect(sc.state.progress.slalom.done).toBe(false);
  });

  const weave = (side: number): Vec3[] => [
    [gateX(C.slalom.entry) + 0.3, Y, gz],
    [poleX(0), Y, gz + side * 0.4],
    [poleX(1), Y, gz - side * 0.4],
    [poleX(2), Y, gz + side * 0.4],
    [gateX(C.slalom.exit) - 0.3, Y, gz],
    [gateX(C.slalom.exit) + 0.4, Y, gz],
  ];

  it('slalom: střídavě kolem tří sloupků mezi branami', () => {
    const { sc, b } = setup();
    drive(sc, b, [[gateX(C.startGate) + 0.3, Y, gz], ...weave(1)]);
    expect(sc.state.progress.slalom).toMatchObject({ entry: true, polesDone: 3, exit: true, done: true });
    expect(sc.state.scoreBreakdown.slalom).toBe(10);
  });

  it('slalom: rovně (všechny sloupky z jedné strany) se nepočítá', () => {
    const { sc, b } = setup();
    drive(sc, b, [
      [gateX(C.startGate) + 0.3, Y, gz],
      [gateX(C.slalom.entry) + 0.3, Y, gz],
      [poleX(0), Y, gz + 0.4],
      [poleX(2), Y, gz + 0.4],
      [gateX(C.slalom.exit) + 0.4, Y, gz],
    ]);
    expect(sc.state.progress.slalom.done).toBe(false);
  });

  it('slalom jde projet i v opačném směru', () => {
    const { sc, b } = setup();
    const back: Vec3[] = weave(-1)
      .slice(0, 5)
      .reverse()
      .map((p) => [p[0], p[1], p[2]] as Vec3);
    drive(sc, b, [
      [gateX(C.startGate) + 0.3, Y, gz],
      [gateX(C.startGate) + 0.3, Y, gz + 1.5],
      [gateX(C.slalom.exit) + 0.5, Y, gz + 1.5],
      [gateX(C.slalom.exit) + 0.5, Y, gz],
      ...back,
      [gateX(C.slalom.entry) - 0.4, Y, gz],
    ]);
    expect(sc.state.progress.slalom.done).toBe(true);
  });

  it('tunel: celý průjezd uvnitř průřezu', () => {
    const { sc, b } = setup();
    const [tx, , tz] = C.tunnel.floorCenter;
    const ty = FLOOR + 0.29;
    drive(sc, b, [[gateX(C.startGate) + 0.3, Y, gz], [tx, ty, tz - 1.6], [tx, ty, tz + 1.3]]);
    expect(sc.state.progress.tunnel).toBe(true);
  });

  it('tunel: vyjetí bokem uprostřed průjezd zruší', () => {
    const { sc, b } = setup();
    const [tx, , tz] = C.tunnel.floorCenter;
    const ty = FLOOR + 0.29;
    drive(sc, b, [[gateX(C.startGate) + 0.3, Y, gz], [tx, ty, tz - 1.6], [tx, ty, tz], [tx, ty + 0.5, tz], [tx, ty + 0.5, tz + 1.3]]);
    expect(sc.state.progress.tunnel).toBe(false);
  });

  it('objekt se počítá, jen když leží celý v cíli', () => {
    const { sc, b } = setup();
    drive(sc, b, [[gateX(C.startGate) + 0.3, Y, gz]]);
    const t = C.plate.target.center;
    b.pucks[0].pos = [t[0] + 0.05, t[1], t[2]];
    b.pucks[1].pos = [t[0] + 0.12, t[1], t[2]]; // přečnívá přes okraj
    sc.update(0.01, b, true);
    expect(sc.state.progress.objectsInTarget).toEqual([true, false, false]);
    expect(sc.state.scoreBreakdown.objects).toBe(10);
  });

  it('dok: 30 s v kuse uvnitř ukončí jízdu', () => {
    const { sc, b } = setup();
    drive(sc, b, [[gateX(C.startGate) + 0.3, Y, gz]]);
    const [dx, , dz] = C.dock.floorCenter;
    drive(sc, b, [[dx, Y, dz]]);
    for (let i = 0; i < 1500; i++) sc.update(0.01, b, true);
    b.pos = [dx + 0.3, Y, dz]; // vyjel → počítání znovu
    sc.update(0.01, b, true);
    expect(sc.state.progress.dockHoldS).toBe(0);
    b.pos = [dx, Y, dz];
    for (let i = 0; i < 3010 && sc.state.phase === 'running'; i++) sc.update(0.01, b, true);
    expect(sc.state.phase).toBe('finished');
    expect(sc.state.endReason).toBe('docked');
    expect(sc.state.scoreBreakdown.dock).toBe(15);
  });

  it('dok (holding position): odpočet běží jen v klidu a ve stálé hloubce', () => {
    const { sc, b } = setup();
    drive(sc, b, [[gateX(C.startGate) + 0.3, Y, gz]]);
    const [dx, , dz] = C.dock.floorCenter;
    drive(sc, b, [[dx, Y, dz]]);
    // pomalé kroužení uvnitř (5 cm/s) se nepočítá
    for (let i = 0; i < 1000; i++) {
      b.pos = [dx + 0.05 * Math.sin(i / 100), Y, dz + 0.05 * Math.cos(i / 100)];
      sc.update(0.01, b, true);
    }
    expect(sc.state.progress.dockHoldS).toBe(0);
    expect(sc.state.progress.dockInside).toBe(true);
    // v klidu běží
    for (let i = 0; i < 1000; i++) sc.update(0.01, b, true);
    expect(sc.state.progress.dockHoldS).toBeCloseTo(10, 0);
    // pomalé klesání (1 cm/s) je pod mezí rychlosti, ale po 5 cm hloubky se počítá znovu
    for (let i = 0; i < 600; i++) {
      b.pos = [b.pos[0], b.pos[1] - 0.0001, b.pos[2]];
      sc.update(0.01, b, true);
    }
    expect(sc.state.progress.dockHoldS).toBeLessThan(1.5);
    expect(sc.state.progress.dock).toBe(false);
  });

  it('dotyk desky s objekty, objektů a dna se nepenalizuje, sloupek u desky ano', () => {
    const { sc, b } = setup();
    for (const owner of ['plate', 'puck', 'pool'] as const) {
      b.contacts.set(owner, 1);
      for (let i = 0; i < 20; i++) sc.update(0.01, b, true);
      b.contacts.clear();
    }
    expect(sc.state.contacts).toBe(0);
    b.contacts.set('objects', 1);
    sc.update(0.01, b, true);
    expect(sc.state.contacts).toBe(1);
  });

  it('dotyky: jeden incident na souvislý dotyk, −2 body za každý', () => {
    const { sc, b } = setup();
    b.contacts.set('slalom', 1);
    for (let i = 0; i < 50; i++) sc.update(0.01, b, true);
    b.contacts.clear();
    for (let i = 0; i < 200; i++) sc.update(0.01, b, true);
    b.contacts.set('tunnel', 1);
    sc.update(0.01, b, true);
    b.contacts.set('pool', 1); // stěna/dno bazénu není prvek trati
    sc.update(0.01, b, true);
    expect(sc.state.contacts).toBe(2);
    expect(sc.state.penalty).toBe(4);
  });

  it('časový limit 10 min ukončí jízdu; kompaktnost se počítá vždy', () => {
    const { sc, b } = setup();
    for (let i = 0; i < 601; i++) sc.update(1, b, true);
    expect(sc.state.phase).toBe('finished');
    expect(sc.state.endReason).toBe('timeout');
    expect(sc.state.elapsedS).toBe(600);
    expect(sc.state.score).toBe(9.2);
  });
});
