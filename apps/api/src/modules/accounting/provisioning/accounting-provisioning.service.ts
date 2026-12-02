import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { provisionAccounting, type ProvisionResult } from './provision-accounting';

/**
 * Provisions accounting for a company (HU-CON-07, 09): the chart, the current fiscal year, the cost centers and the default mappings.
 * Call it with the `tx` of whatever creates a company, a branch, a cash register or a payment account; running it again changes nothing that exists.
 */
@Injectable()
export class AccountingProvisioningService {
  constructor(private readonly prisma: PrismaService) {}

  provision(companyId: string, tx?: Prisma.TransactionClient): Promise<ProvisionResult> {
    return provisionAccounting(tx ?? this.prisma, companyId);
  }
}
