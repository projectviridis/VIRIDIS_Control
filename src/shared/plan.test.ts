import { describe, expect, it } from 'vitest';
import { boxToItem, formatMm, planViewBox, projectPlan, thrusterRadius, type Box3Like } from './plan';

const box = (cx: number, cy: number, cz: number, w: number, h: number, d: number): Box3Like => ({
  min: [cx - w / 2, cy - h / 2, cz - d / 2],
  max: [cx + w / 2, cy + h / 2, cz + d / 2],
});

describe('půdorys z bboxů uzlů', () => {
  const boxes = {
    hull: box(0, 0, 0, 0.14, 0.1, 0.2),
    thruster_2: box(-0.034, 0, -0.049, 0.04, 0.05, 0.04),
    thruster_1: box(-0.036, 0, 0.04, 0.04, 0.05, 0.04),
    window: box(0, 0, -0.085, 0.02, 0.02, 0.02),
  };

  it('promítne bbox do roviny XZ (střed a rozměry)', () => {
    const item = boxToItem('hull', boxes.hull);
    expect(item.cx).toBeCloseTo(0);
    expect(item.cz).toBeCloseTo(0);
    expect(item.w).toBeCloseTo(0.14);
    expect(item.d).toBeCloseTo(0.2);
  });

  it('trysky jsou seřazené podle čísla, ostatní uzly se ignorují', () => {
    const plan = projectPlan(boxes)!;
    expect(plan.thrusters.map((t) => t.node)).toEqual(['thruster_1', 'thruster_2']);
    expect(plan.thrusters[0].cz).toBeCloseTo(0.04);
  });

  it('řazení je číselné (thruster_10 až za thruster_2)', () => {
    const plan = projectPlan({ hull: boxes.hull, thruster_10: boxes.thruster_1, thruster_2: boxes.thruster_2 })!;
    expect(plan.thrusters.map((t) => t.node)).toEqual(['thruster_2', 'thruster_10']);
  });

  it('bez trupu plán nevznikne', () => {
    expect(projectPlan({ thruster_1: boxes.thruster_1 })).toBeNull();
  });

  it('obálka zahrnuje trup i trysky vyčnívající za trup', () => {
    const plan = projectPlan({ hull: boxes.hull, thruster_1: box(0.08, 0, 0, 0.04, 0.05, 0.04) })!;
    expect(plan.extent.maxX).toBeCloseTo(0.1);
    expect(plan.extent.minX).toBeCloseTo(-0.07);
  });

  it('viewBox přidá okraj, kóty se formátují v mm', () => {
    const plan = projectPlan(boxes)!;
    const vb = planViewBox(plan, 0.01);
    expect(vb.w).toBeCloseTo(0.14 + 0.02);
    expect(formatMm(0.13986)).toBe('140 mm');
    expect(formatMm(0.19657)).toBe('197 mm');
    expect(thrusterRadius(plan.thrusters[0])).toBeCloseTo(0.02);
  });
});
