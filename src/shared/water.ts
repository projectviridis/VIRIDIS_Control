/**
 * Barva vody podle hloubky – stejný princip jako `--water-now` / `--dive-progress` na webu:
 * hladina #0e5a63 → ~5 m #06202e → ≥15 m #04101c. Světlo shora slábne s hloubkou.
 */
export const WATER_SURFACE = [0x0e, 0x5a, 0x63] as const;
export const WATER_MID = [0x06, 0x20, 0x2e] as const;
export const WATER_DEEP = [0x04, 0x10, 0x1c] as const;

export const MID_DEPTH_M = 5;
export const DEEP_DEPTH_M = 15;

type Rgb = readonly [number, number, number];

const mix = (a: Rgb, b: Rgb, t: number): [number, number, number] => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

export function waterRgb(depthM: number): [number, number, number] {
  const d = Number.isFinite(depthM) ? Math.max(0, depthM) : 0;
  if (d <= MID_DEPTH_M) return mix(WATER_SURFACE, WATER_MID, d / MID_DEPTH_M);
  if (d >= DEEP_DEPTH_M) return [...WATER_DEEP];
  return mix(WATER_MID, WATER_DEEP, (d - MID_DEPTH_M) / (DEEP_DEPTH_M - MID_DEPTH_M));
}

const hex = (n: number) => n.toString(16).padStart(2, '0');

export function waterColor(depthM: number): string {
  const [r, g, b] = waterRgb(depthM);
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** Průhlednost světelného gradientu shora: 1 na hladině, 0 od ~12 m. */
export function lightStrength(depthM: number): number {
  const d = Number.isFinite(depthM) ? Math.max(0, depthM) : 0;
  const t = Math.min(1, d / 12);
  return (1 - t) * (1 - t);
}
