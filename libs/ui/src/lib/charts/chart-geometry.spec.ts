import { chartColor, labelIndexes, niceAxis, niceMax, scale, summarize, ticks } from './chart-geometry';

describe('chart geometry', () => {
  it('rounds the axis end up to a clean number', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(1280)).toBe(2000);
    expect(niceMax(2200)).toBe(2500);
    expect(niceMax(4100)).toBe(5000);
    expect(niceMax(100)).toBe(100);
  });

  it('places ticks and values', () => {
    expect(ticks(100, 4)).toEqual([0, 25, 50, 75, 100]);
    expect(scale(50, 200, 100)).toBe(25);
    expect(scale(-5, 200, 100)).toBe(0);
    expect(scale(5, 0, 100)).toBe(0);
  });

  it('keeps the first and the last label and thins the rest', () => {
    expect(labelIndexes(4, 6).size).toBe(4);
    const picked = labelIndexes(31, 6);
    expect(picked.has(0) && picked.has(30)).toBe(true);
    expect(picked.size).toBeLessThanOrEqual(6);
  });

  it('colors by position and never runs past the sixth', () => {
    expect(chartColor(0)).toBe('var(--chart-1)');
    expect(chartColor(5)).toBe('var(--chart-6)');
    expect(chartColor(9)).toBe('var(--chart-6)');
  });

  it('builds an axis that covers negative values with 0 on a tick', () => {
    expect(niceAxis([120, 300])).toEqual({ min: 0, max: 500, ticks: [0, 125, 250, 375, 500] });
    expect(niceAxis([-1000])).toEqual({ min: -1000, max: 0, ticks: [-1000, -750, -500, -250, 0] });
    const mixed = niceAxis([-127.56, 50]);
    expect(mixed.min).toBeLessThanOrEqual(-127.56);
    expect(mixed.max).toBeGreaterThanOrEqual(50);
    expect(mixed.ticks).toContain(0);
    expect(niceAxis([])).toEqual({ min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1] });
  });

  it('summarizes for a screen reader', () => {
    expect(summarize('Ventas por sucursal', ['A', 'B', 'C'], ['10', '20', '30'], 2)).toBe('Ventas por sucursal. A: 10; B: 20 y 1 más.');
  });
});
