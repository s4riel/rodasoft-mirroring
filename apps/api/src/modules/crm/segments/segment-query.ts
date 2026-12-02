import { Prisma } from '@prisma/client';
import type { SegmentRules } from '@rodasoft/domain';

/**
 * The customers that meet the rules of a segment, as one parameterized query (HU-CRM-04): only active customers of the company; every rule
 * that is set narrows it. Nothing from the rules is concatenated into the text: each value is a bound parameter, so a rule cannot inject SQL.
 * `ownerOnly` limits the result to the customers assigned to a seller (visibility `OWN`).
 */
export function segmentMembersQuery(companyId: string, rules: SegmentRules, ownerOnly: string | null): Prisma.Sql {
  const conditions: Prisma.Sql[] = [Prisma.sql`c.company_id = ${companyId}::uuid`, Prisma.sql`c.status = 'ACTIVE'`];
  if (ownerOnly) conditions.push(Prisma.sql`c.assigned_user_id = ${ownerOnly}::uuid`);
  if (rules.sectorId) conditions.push(Prisma.sql`c.sector_id = ${rules.sectorId}::uuid`);
  if (rules.assignedUserId) conditions.push(Prisma.sql`c.assigned_user_id = ${rules.assignedUserId}::uuid`);
  if (rules.minDiscountPercent) conditions.push(Prisma.sql`(c.discount_type = 'PERCENT' AND c.discount_value >= ${rules.minDiscountPercent}::numeric)`);
  if (rules.creditTerm) {
    if (rules.creditTerm.mode === 'CASH') conditions.push(Prisma.sql`c.credit_enabled = false`);
    else if (rules.creditTerm.mode === 'UNTIL') conditions.push(Prisma.sql`(c.credit_enabled = true AND c.credit_until IS NOT NULL)`);
    else conditions.push(Prisma.sql`(c.credit_enabled = true AND c.credit_term_days = ${rules.creditTerm.days}::int)`);
  }
  if (rules.lastPurchaseOverDays) {
    // no completed sale in the last N days: it covers a customer that never bought
    conditions.push(
      Prisma.sql`NOT EXISTS (SELECT 1 FROM sales s WHERE s.customer_id = c.id AND s.status = 'COMPLETED' AND s.created_at >= now() - make_interval(days => ${rules.lastPurchaseOverDays}::int))`,
    );
  }
  return Prisma.sql`SELECT c.id FROM customers c WHERE ${Prisma.join(conditions, ' AND ')} ORDER BY c.code ASC`;
}
