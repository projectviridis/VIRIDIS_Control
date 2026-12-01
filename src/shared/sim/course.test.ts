import { describe, expect, it } from 'vitest';
import { compactnessScore, jitterCourse, ROBO2027 as C } from './course';

const close = (a: number, b: number, tol = 0.03) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('trať ROBO 2027 odpovídá kótám z výkresů', () => {
  it('celá trať leží v soutěžní polovině bazénu a pod hladinou', () => {
    const pts = [...C.pipes.flatMap((p) => [p.a, p.b]), ...C.boxes.flatMap((b) => [b.min, b.max])];
    for (const [x, y, z] of pts) {
      expect(x).toBeGreaterThanOrEqual(C.pool.zoneSplitX);
      expect(x).toBeLessThanOrEqual(C.pool.length);
      expect(z).toBeGreaterThanOrEqual(0);
      expect(z).toBeLessThanOrEqual(C.pool.width);
      expect(y).toBeLessThan(0);
      expect(y).toBeGreaterThanOrEqual(-C.pool.depth);
    }
  });

  it('start: na hladině u boční stěny před startovní branou, přídí do bazénu', () => {
    expect(C.start.pos[0]).toBeLessThan(C.startGate.floorCenter[0]);
    expect(C.start.pos[0]).toBeGreaterThan(C.pool.zoneSplitX);
    expect(C.start.pos[1]).toBeGreaterThan(-0.1); // vršek trupu (+60 mm) u hladiny
    expect(C.start.pos[1]).toBeLessThan(0);
    expect(C.start.pos[2]).toBeLessThan(0.5);
    expect(C.start.headingDeg).toBe(180);
  });

  it('rozestupy stanic hlavní trati (880 / 1790 / 880 / 880 / 880 světle + trubky)', () => {
    const xs = [C.startGate, C.slalom.entry].map((g) => g.floorCenter[0]).concat(C.slalom.poles.map((p) => p.base[0]), [C.slalom.exit.floorCenter[0]]);
    const gaps = xs.slice(1).map((x, i) => x - xs[i]);
    [0.905, 1.84, 0.905, 0.905, 0.905].forEach((g, i) => close(gaps[i], g, 0.03));
    close(xs[xs.length - 1] - xs[0], 5.46, 0.01);
  });

  it('světlosti: brána 615, tunel 580 × 580 × 2000, dok 600, cíl Ø300', () => {
    close(C.startGate.halfWidth * 2, 0.615, 1e-9);
    expect([C.tunnel.clearWidth, C.tunnel.clearHeight, C.tunnel.length]).toEqual([0.58, 0.58, 2.0]);
    close(C.dock.clearSize + 0.032, 0.6, 1e-9);
    close(C.plate.target.radius * 2, 0.3, 1e-9);
  });

  it('odstupy z Obr. 4: deska → tunel 2800, dok → deska 245 / 640', () => {
    const plateRight = C.plate.topCenter[0] + C.plate.sizeX / 2;
    const tunnelLeft = C.tunnel.floorCenter[0] - C.tunnel.clearWidth / 2 - 0.032;
    close(tunnelLeft - plateRight, 2.8, 0.05);
    const dockRight = C.dock.floorCenter[0] + 0.3;
    const plateLeft = C.plate.topCenter[0] - C.plate.sizeX / 2;
    close(plateLeft - dockRight, 0.245, 0.03);
    const plateBottom = C.plate.topCenter[2] + C.plate.sizeZ / 2;
    const dockTop = C.dock.floorCenter[2] - 0.3;
    close(dockTop - plateBottom, 0.64, 0.03);
  });

  it('všechny tři objekty leží na desce mimo cíl', () => {
    for (const p of C.plate.pucks) {
      const d = Math.hypot(p.base[0] - C.plate.target.center[0], p.base[2] - C.plate.target.center[2]);
      expect(d).toBeGreaterThan(C.plate.target.radius);
      expect(Math.abs(p.base[0] - C.plate.topCenter[0])).toBeLessThan(C.plate.sizeX / 2);
      expect(Math.abs(p.base[2] - C.plate.topCenter[2])).toBeLessThan(C.plate.sizeZ / 2);
    }
  });

  it('posun v toleranci pořadatele nepřekročí 100 mm a je deterministický', () => {
    const a = jitterCourse(C, 42);
    const b = jitterCourse(C, 42);
    expect(a).toEqual(b);
    const d = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[2] - q[2]);
    expect(d(a.startGate.floorCenter, C.startGate.floorCenter)).toBeLessThanOrEqual(0.1 + 1e-9);
    expect(d(a.tunnel.floorCenter, C.tunnel.floorCenter)).toBeLessThanOrEqual(0.1 + 1e-9);
    expect(d(a.dock.floorCenter, C.dock.floorCenter)).toBeLessThanOrEqual(0.1 + 1e-9);
    // podélná trubka se posune spolu s branami
    close(a.pipes[0].a[0] - C.pipes[0].a[0], a.startGate.floorCenter[0] - C.startGate.floorCenter[0], 1e-9);
    expect(a.pipes.length).toBe(C.pipes.length);
  });

  it('kompaktnost 15 × (500 − Dmax) / 500', () => {
    expect(compactnessScore(197)).toBe(9.1);
    expect(compactnessScore(195)).toBe(9.2);
    expect(compactnessScore(500)).toBe(0);
    expect(compactnessScore(501)).toBe(0);
  });
});
