/**
 * Půdorys (2D PLÁN) počítaný za běhu z 3D modelu. Vstupem jsou bounding boxy uzlů v metrech
 * (rám modelu: nahoru +Y, příď −Z, pravobok +X); výstupem rozložení v rovině XZ.
 * V SVG výkresu je X doprava a Z dolů, takže příď (−Z) je nahoře a pravobok vpravo.
 */
export interface Box3Like {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

export interface PlanItem {
  node: string;
  /** Střed v metrech v rovině XZ. */
  cx: number;
  cz: number;
  /** Rozměr v ose X (šířka) a Z (délka) v metrech. */
  w: number;
  d: number;
}

export interface PlanLayout {
  hull: PlanItem;
  thrusters: PlanItem[];
  /** Obálka všech uzlů (m). */
  extent: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export function boxToItem(node: string, b: Box3Like): PlanItem {
  return {
    node,
    cx: (b.min[0] + b.max[0]) / 2,
    cz: (b.min[2] + b.max[2]) / 2,
    w: b.max[0] - b.min[0],
    d: b.max[2] - b.min[2],
  };
}

const THRUSTER_RE = /^thruster_(\d+)$/;

/** Vrátí null, pokud model nemá trup. Trysky jsou řazené podle čísla v názvu uzlu. */
export function projectPlan(boxes: Record<string, Box3Like>, hullNode = 'hull'): PlanLayout | null {
  const hullBox = boxes[hullNode];
  if (!hullBox) return null;
  const hull = boxToItem(hullNode, hullBox);
  const thrusters = Object.keys(boxes)
    .filter((n) => THRUSTER_RE.test(n))
    .sort((a, b) => Number(THRUSTER_RE.exec(a)![1]) - Number(THRUSTER_RE.exec(b)![1]))
    .map((n) => boxToItem(n, boxes[n]));

  let minX = hull.cx - hull.w / 2;
  let maxX = hull.cx + hull.w / 2;
  let minZ = hull.cz - hull.d / 2;
  let maxZ = hull.cz + hull.d / 2;
  for (const t of thrusters) {
    minX = Math.min(minX, t.cx - t.w / 2);
    maxX = Math.max(maxX, t.cx + t.w / 2);
    minZ = Math.min(minZ, t.cz - t.d / 2);
    maxZ = Math.max(maxZ, t.cz + t.d / 2);
  }
  return { hull, thrusters, extent: { minX, maxX, minZ, maxZ } };
}

/** Rozměr v metrech jako „140 mm“. */
export function formatMm(m: number): string {
  return `${Math.round(m * 1000)} mm`;
}

/** Průměr kruhu trysky v plánu: menší z rozměrů bboxu v rovině XZ (válcová tryska stojí svisle nebo leží). */
export function thrusterRadius(t: PlanItem): number {
  return Math.min(t.w, t.d) / 2;
}

/** viewBox okolo obálky s okrajem `pad` metrů. */
export function planViewBox(layout: PlanLayout, pad: number): { x: number; y: number; w: number; h: number } {
  const { minX, maxX, minZ, maxZ } = layout.extent;
  return { x: minX - pad, y: minZ - pad, w: maxX - minX + pad * 2, h: maxZ - minZ + pad * 2 };
}
