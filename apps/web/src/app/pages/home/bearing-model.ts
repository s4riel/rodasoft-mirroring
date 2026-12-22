/**
 * Dimensions and lathe profiles of the procedural ball bearing (a 6205 scaled so the outer radius is 1).
 * Pure numbers, no three.js: the scene turns each run into a `LatheGeometry`. The rotation axis is Y; a profile point is `[radius, y]`.
 * Each run is one smooth surface, so the edges between runs (chamfers, shoulders) stay crisp when the runs are merged.
 */
export type ProfilePoint = readonly [radius: number, y: number];
export type ProfileRun = readonly ProfilePoint[];

export const BEARING = {
  outerRadius: 1,
  boreRadius: 0.48,
  /** Half of the ring width. */
  halfWidth: 0.145,
  chamfer: 0.022,
  /** Radius of the circle the ball centres travel on. */
  pitchRadius: 0.74,
  ballRadius: 0.14,
  ballCount: 9,
  /** The raceway groove is slightly larger than the ball. */
  grooveRadius: 0.15,
  outerShoulder: 0.86,
  innerShoulder: 0.62,
} as const;

const GROOVE_STEPS = 14;

/** Points of the circular raceway groove, from `+y` to `-y`; `sign` is +1 for the outer ring (opens inward), -1 for the inner ring. */
function groove(sign: 1 | -1): ProfilePoint[] {
  const { pitchRadius, grooveRadius } = BEARING;
  // the groove meets the shoulder where the arc reaches the shoulder radius
  const shoulder = sign === 1 ? BEARING.outerShoulder : BEARING.innerShoulder;
  const edge = Math.sqrt(grooveRadius ** 2 - (shoulder - pitchRadius) ** 2);
  const points: ProfilePoint[] = [];
  for (let i = 0; i <= GROOVE_STEPS; i++) {
    const y = edge - (2 * edge * i) / GROOVE_STEPS;
    points.push([pitchRadius + sign * Math.sqrt(grooveRadius ** 2 - y ** 2), y]);
  }
  return points;
}

function mirrorY(run: ProfileRun): ProfilePoint[] {
  return run.map(([r, y]) => [r, -y] as const).reverse();
}

/** Outer ring: outside cylinder, both faces with chamfers, and the grooved inner raceway. */
export function outerRingRuns(): ProfileRun[] {
  const { outerRadius: R, halfWidth: h, chamfer: c, outerShoulder: s } = BEARING;
  const top: ProfileRun[] = [
    [[R, h - c], [R, -(h - c)]],
    [[R, h - c], [R - c, h]],
    [[R - c, h], [s + c, h]],
    [[s + c, h], [s, h - c]],
  ];
  const bottom = top.slice(1).map(mirrorY);
  const raceway: ProfileRun = [[s, h - c], ...groove(1), [s, -(h - c)]];
  return [...top, ...bottom, raceway];
}

/** Inner ring: the bore, both faces with chamfers, and the grooved outside raceway. */
export function innerRingRuns(): ProfileRun[] {
  const { boreRadius: b, halfWidth: h, chamfer: c, innerShoulder: s } = BEARING;
  const top: ProfileRun[] = [
    [[b, h - c], [b, -(h - c)]],
    [[b, h - c], [b + c, h]],
    [[b + c, h], [s - c, h]],
    [[s - c, h], [s, h - c]],
  ];
  const bottom = top.slice(1).map(mirrorY);
  const raceway: ProfileRun = [[s, h - c], ...groove(-1), [s, -(h - c)]];
  return [...top, ...bottom, raceway];
}

/** Angle (radians, around the axis) of ball `i`. */
export function ballAngle(i: number): number {
  return (i * 2 * Math.PI) / BEARING.ballCount;
}
