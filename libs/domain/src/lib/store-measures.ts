/** "Is this your bearing?": compares what a buyer measured with a caliper against the measures of a product. */
import type { StoreDimensions } from './store';

export const STORE_MEASURE_KEYS = ['d', 'D', 'B'] as const;
export type StoreMeasureKey = (typeof STORE_MEASURE_KEYS)[number];

/**
 * How far (mm) a caliper reading may be from the nominal measure and still be the same part. Wide enough for a hand-held reading of a
 * used part, narrower than the gap between the closest standard sizes (25 mm and 25.4 mm, one inch, differ by 0.4).
 */
export const CALIPER_TOLERANCE_MM = 0.3;
/** A difference up to this is worth a second reading before giving up. */
export const CALIPER_RETRY_MM = 1;
/** A reading this close to a whole millimetre is taken as that size when searching (16.25 stays 16.25, 25.4 stays 25.4). */
const SNAP_MM = 0.15;
/** Largest measure accepted: far above any part the store sells. */
const MAX_MM = 2000;
/** Float noise: 25.3 - 25 is 0.30000000000000071. */
const EPSILON = 1e-9;

/** `25`, `25,4`, `25.4 mm`; null for anything else, zero or an absurd size. */
export function parseMeasureInput(text: string): number | null {
  const match = /^\s*(\d{1,4}(?:[.,]\d{1,3})?)\s*(?:mm)?\s*$/i.exec(text);
  if (!match) return null;
  const value = Number(match[1].replace(',', '.'));
  return value > 0 && value <= MAX_MM ? value : null;
}

export type MeasureVerdict = 'match' | 'close' | 'differs';

export function compareMeasure(measured: number, nominal: number): MeasureVerdict {
  const gap = Math.abs(measured - nominal);
  if (gap <= CALIPER_TOLERANCE_MM + EPSILON) return 'match';
  return gap <= CALIPER_RETRY_MM + EPSILON ? 'close' : 'differs';
}

export interface MeasureCheck {
  /** verdict of each measure that was typed and that the product has */
  verdicts: Partial<Record<StoreMeasureKey, MeasureVerdict>>;
  /** `incomplete`: nothing contradicts yet but some measure of the product is missing */
  result: 'incomplete' | 'match' | 'mismatch';
}

export function checkMeasures(product: StoreDimensions, typed: Partial<Record<StoreMeasureKey, number | null>>): MeasureCheck {
  const verdicts: MeasureCheck['verdicts'] = {};
  let pending = false;
  for (const key of STORE_MEASURE_KEYS) {
    const nominal = product[key];
    if (nominal === null) continue;
    const measured = typed[key] ?? null;
    if (measured === null) pending = true;
    else verdicts[key] = compareMeasure(measured, nominal);
  }
  const values = Object.values(verdicts);
  const result = values.some((v) => v !== 'match') ? 'mismatch' : pending || !values.length ? 'incomplete' : 'match';
  return { verdicts, result };
}

/** The sizes to search for with what was typed: readings next to a whole millimetre are rounded to it. */
export function searchMeasures(typed: Partial<Record<StoreMeasureKey, number | null>>): Partial<Record<StoreMeasureKey, number>> {
  const sizes: Partial<Record<StoreMeasureKey, number>> = {};
  for (const key of STORE_MEASURE_KEYS) {
    const value = typed[key];
    if (value === null || value === undefined) continue;
    const whole = Math.round(value);
    sizes[key] = whole > 0 && Math.abs(value - whole) <= SNAP_MM + EPSILON ? whole : value;
  }
  return sizes;
}
