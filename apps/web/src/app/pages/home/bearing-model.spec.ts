import { ballAngle, BEARING, innerRingRuns, outerRingRuns } from './bearing-model';

describe('bearing model', () => {
  it('keeps every outer ring point between the shoulder and the outside radius', () => {
    for (const run of outerRingRuns()) {
      for (const [r] of run) {
        expect(r).toBeGreaterThanOrEqual(BEARING.outerShoulder - 1e-9);
        expect(r).toBeLessThanOrEqual(BEARING.outerRadius + 1e-9);
      }
    }
  });

  it('keeps every inner ring point between the bore and the shoulder', () => {
    for (const run of innerRingRuns()) {
      for (const [r] of run) {
        expect(r).toBeGreaterThanOrEqual(BEARING.boreRadius - 1e-9);
        expect(r).toBeLessThanOrEqual(BEARING.innerShoulder + 1e-9);
      }
    }
  });

  it('cuts the raceway groove deeper than the shoulders so the balls sit in it', () => {
    const raceway = outerRingRuns().slice(-1)[0] ?? [];
    const middle = raceway[Math.floor(raceway.length / 2)];
    expect(middle[0]).toBeGreaterThan(BEARING.outerShoulder);
    const innerRace = innerRingRuns().slice(-1)[0] ?? [];
    const innerMiddle = innerRace[Math.floor(innerRace.length / 2)];
    expect(innerMiddle[0]).toBeLessThan(BEARING.innerShoulder);
  });

  it('spreads the balls evenly around the axis', () => {
    expect(ballAngle(0)).toBe(0);
    expect(ballAngle(BEARING.ballCount)).toBeCloseTo(2 * Math.PI);
  });
});
