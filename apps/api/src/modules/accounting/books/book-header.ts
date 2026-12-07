import type { PrismaService } from '../../../common/prisma/prisma.service';
import { dmy, type BookHeader } from './book-pdf';

/**
 * The header of a book for a range of days (`from` null = since the beginning): the company and its NIT, the range in words, and whether the file is a
 * draft because a month of the range is still open.
 */
export async function loadBookHeader(prisma: PrismaService, companyId: string, from: string | null, to: string): Promise<BookHeader> {
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { legalName: true, nit: true } });
  const openMonths = await prisma.tenant.accountingPeriod.count({
    where: { status: 'OPEN', endDate: { gte: from ? new Date(`${from}T00:00:00Z`) : new Date(0) }, startDate: { lte: new Date(`${to}T00:00:00Z`) } },
  });
  return { company: company?.legalName ?? '', nit: company?.nit ?? '', range: `${from ? dmy(from) : 'Inicio'} al ${dmy(to)}`, draft: openMonths > 0 };
}
