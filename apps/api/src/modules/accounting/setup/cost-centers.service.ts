import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CostCenterItem, SaveCostCenterInput } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { isUniqueViolation } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';

type Row = Prisma.CostCenterGetPayload<{ include: { branch: { select: { name: true } } } }>;

const present = (row: Row): CostCenterItem => ({
  id: row.id,
  code: row.code,
  name: row.name,
  branchId: row.branchId,
  branchName: row.branch?.name ?? null,
  status: row.status,
  updatedAt: row.updatedAt.toISOString(),
});

const audited = (row: { code: string; name: string; branchId: string | null; status: string }) => ({ code: row.code, name: row.name, branchId: row.branchId, status: row.status });

/** Cost centers (HU-CON-09): one per branch from the start (decision #68), more can be added. A branch's center is deactivated, never deleted. */
@Injectable()
export class CostCentersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<CostCenterItem[]> {
    const rows = await this.prisma.tenant.costCenter.findMany({ include: { branch: { select: { name: true } } }, orderBy: { code: 'asc' } });
    return rows.map(present);
  }

  async create(input: SaveCostCenterInput): Promise<CostCenterItem> {
    const companyId = this.cls.get('companyId') ?? '';
    try {
      return await this.prisma.tenant.$transaction(async (tx) => {
        if (input.branchId && !(await tx.branch.findFirst({ where: { id: input.branchId }, select: { id: true } }))) throw accountingErrors.branchNotFound();
        const row = await tx.costCenter.create({
          data: { companyId, code: input.code.trim(), name: input.name.trim(), branchId: input.branchId ?? null, status: input.status ?? 'ACTIVE' },
          include: { branch: { select: { name: true } } },
        });
        await this.audit.log({ action: 'accounting.cost-center.create', entity: 'CostCenter', entityId: row.id, after: audited(row) }, tx as unknown as Prisma.TransactionClient);
        return present(row);
      });
    } catch (error) {
      throw this.conflict(error);
    }
  }

  async update(id: string, input: Partial<SaveCostCenterInput>): Promise<CostCenterItem> {
    try {
      return await this.prisma.tenant.$transaction(async (tx) => {
        const current = await tx.costCenter.findFirst({ where: { id } });
        if (!current) throw accountingErrors.costCenterNotFound();
        if (input.branchId && input.branchId !== current.branchId && !(await tx.branch.findFirst({ where: { id: input.branchId }, select: { id: true } }))) {
          throw accountingErrors.branchNotFound();
        }
        const row = await tx.costCenter.update({
          where: { id },
          data: {
            ...(input.code !== undefined ? { code: input.code.trim() } : {}),
            ...(input.name !== undefined ? { name: input.name.trim() } : {}),
            ...(input.branchId !== undefined ? { branchId: input.branchId } : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
          },
          include: { branch: { select: { name: true } } },
        });
        await this.audit.log({ action: 'accounting.cost-center.update', entity: 'CostCenter', entityId: id, before: audited(current), after: audited(row) }, tx as unknown as Prisma.TransactionClient);
        return present(row);
      });
    } catch (error) {
      throw this.conflict(error);
    }
  }

  async remove(id: string): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.costCenter.findFirst({ where: { id } });
      if (!current) throw accountingErrors.costCenterNotFound();
      if (current.branchId) throw accountingErrors.costCenterLinkedToBranch();
      if ((await tx.journalLine.count({ where: { costCenterId: id } })) > 0) throw accountingErrors.costCenterInUse();
      await tx.costCenter.delete({ where: { id } });
      await this.audit.log({ action: 'accounting.cost-center.delete', entity: 'CostCenter', entityId: id, before: audited(current) }, tx as unknown as Prisma.TransactionClient);
    });
  }

  /** The code and the branch have their own unique rule. */
  private conflict(error: unknown): unknown {
    if (!isUniqueViolation(error)) return error;
    const target = String((error as Prisma.PrismaClientKnownRequestError).meta?.['target'] ?? '');
    return target.includes('branch') ? accountingErrors.costCenterBranchTaken() : accountingErrors.costCenterCodeTaken();
  }
}
