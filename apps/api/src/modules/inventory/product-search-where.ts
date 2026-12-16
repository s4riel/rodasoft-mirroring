import type { Prisma } from '@prisma/client';
import { parseMeasurementSearch, type MeasureRange, type MeasurementSearch } from '@rodasoft/domain';

/**
 * Where-conditions of the "type a code, a measurement or a brand" product search. A measurement may be partial (17.5, 17.5x40, 17.5x40x12) and each value matches within half a unit of its last decimal; it is one more way to match, never a replacement of the code and name search. The exact code is its own query: with a
 * short text many products match by name or brand, and the one typed in full must not be cut before it is ranked (Enter
 * adds the first result). Used by the POS (HU-VEN-02); transfers and adjustments still keep their own copy.
 */
export function productSearchWhere(search: string): { exact: Prisma.ProductWhereInput; matching: Prisma.ProductWhereInput } {
  const measurement = parseMeasurementSearch(search);
  return {
    exact: {
      OR: [{ manufacturerCode: { equals: search, mode: 'insensitive' } }, { sku: { equals: search, mode: 'insensitive' } }],
    },
    matching: {
      OR: [
        { manufacturerCode: { contains: search, mode: 'insensitive' } },
        { sku: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
        { brand: { name: { contains: search, mode: 'insensitive' } } },
        ...(measurement ? [{ dimensions: { is: dimensionsWhere(measurement) } }] : []),
      ],
    },
  };
}

const within = ({ min, max }: MeasureRange) => ({ gte: min, lte: max });

/** The typed measures (one, two or three) each within their tolerance; a bare number is only the inner diameter. */
function dimensionsWhere(measurement: MeasurementSearch): Prisma.ProductDimensionWhereInput {
  return {
    innerDiameter: within(measurement.innerDiameter),
    ...(measurement.outerDiameter ? { outerDiameter: within(measurement.outerDiameter) } : {}),
    ...(measurement.width ? { width: within(measurement.width) } : {}),
  };
}

/** 0 for the exact code, 1 for a code that starts with the text, 2 for the rest. */
export function codeRank(code: string, search: string): number {
  const c = code.toLowerCase();
  const s = search.toLowerCase();
  return c === s ? 0 : c.startsWith(s) ? 1 : 2;
}
