import { Prisma } from '@prisma/client';
import type { ScopeRange } from './report-scope.service';

/**
 * Fragments for the raw queries of the reports. The column is a `Prisma.sql` fragment (`Prisma.sql\`s.sold_at\``), so a column name
 * never comes from a string built by hand; every value is a bound parameter.
 */

/** `column` inside the range: `fromAt` included, `toAt` excluded (business days of La Paz). */
export const inRange = (column: Prisma.Sql, range: ScopeRange): Prisma.Sql => Prisma.sql`${column} >= ${range.fromAt} AND ${column} < ${range.toAt}`;

/** `column` in the branches of the scope; no restriction when the scope covers every branch. */
export const inBranches = (column: Prisma.Sql, scope: { branchIds: string[] | null }): Prisma.Sql =>
  scope.branchIds === null ? Prisma.sql`TRUE` : Prisma.sql`${column} = ANY(${scope.branchIds}::uuid[])`;

/** Every raw query carries the company: raw SQL does not go through `prisma.tenant`. */
export const ofCompany = (column: Prisma.Sql, companyId: string): Prisma.Sql => Prisma.sql`${column} = ${companyId}::uuid`;
