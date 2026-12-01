import { describe, expect, it } from 'vitest';
import { lightStrength, waterColor, waterRgb } from './water';

describe('barva vody podle hloubky', () => {
  it('klíčové body odpovídají tokenům webu', () => {
    expect(waterColor(0)).toBe('#0e5a63');
    expect(waterColor(5)).toBe('#06202e');
    expect(waterColor(15)).toBe('#04101c');
    expect(waterColor(40)).toBe('#04101c');
  });

  it('mezi body se interpoluje a barva tmavne', () => {
    expect(waterRgb(2.5)).toEqual([0x0a, 0x3d, 0x49]);
    const lum = (d: number) => waterRgb(d).reduce((a, b) => a + b, 0);
    expect(lum(0)).toBeGreaterThan(lum(2));
    expect(lum(2)).toBeGreaterThan(lum(8));
    expect(lum(8)).toBeGreaterThan(lum(20));
  });

  it('záporná a neplatná hloubka = hladina', () => {
    expect(waterColor(-1)).toBe('#0e5a63');
    expect(waterColor(Number.NaN)).toBe('#0e5a63');
  });

  it('světlo shora slábne s hloubkou', () => {
    expect(lightStrength(0)).toBe(1);
    expect(lightStrength(6)).toBeCloseTo(0.25);
    expect(lightStrength(12)).toBe(0);
    expect(lightStrength(30)).toBe(0);
  });
});
