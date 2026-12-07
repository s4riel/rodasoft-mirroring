import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { deriveShortCode, type BranchItem, type SaveBranchInput, type UpdateBranchInput } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { isUniqueViolation } from '../settings-validation';
import { settingsErrors } from '../settings.errors';

type Row = Prisma.BranchGetPayload<{ include: { _count: { select: { warehouses: true; pointsOfSale: true } } } }>;

const INCLUDE = { _count: { select: { warehouses: true, pointsOfSale: true } } } as const;

const present = (row: Row): BranchItem => ({
  id: row.id,
  code: row.code,
  name: row.name,
  shortCode: row.shortCode,
  address: row.address,
  city: row.city,
  phone: row.phone,
  latitude: row.latitude?.toString() ?? null,
  longitude: row.longitude?.toString() ?? null,
  status: row.status,
  warehouseCount: row._count.warehouses,
  pointOfSaleCount: row._count.pointsOfSale,
  isHeadOffice: row.code === 0,
});

const audited = (row: { code: number; name: string; shortCode: string | null; address: string | null; city: string; phone: string | null; status: string }) => ({
  code: row.code,
  name: row.name,
  shortCode: row.shortCode,
  address: row.address,
  city: row.city,
  phone: row.phone,
  status: row.status,
});

/** Branches of the company (HU-CFG-01). Warehouses and points of sale keep their own screens; here they are only counted. */
@Injectable()
export class BranchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<BranchItem[]> {
    const rows = await this.prisma.tenant.branch.findMany({ include: INCLUDE, orderBy: { code: 'asc' } });
    return rows.map(present);
  }

  async create(input: SaveBranchInput): Promise<BranchItem> {
    const companyId = this.cls.get('companyId') ?? '';
    try {
      return await this.prisma.tenant.$transaction(async (tx) => {
        const taken = new Set((await tx.branch.findMany({ select: { shortCode: true } })).flatMap((branch) => (branch.shortCode ? [branch.shortCode] : [])));
        if (input.shortCode && taken.has(input.shortCode)) throw settingsErrors.duplicateBranchShortCode(input.shortCode);
        const shortCode = input.shortCode ?? deriveShortCode(input.name, input.code, taken);
        const row = await tx.branch.create({
          data: { companyId, code: input.code, name: input.name, shortCode, address: input.address ?? null, city: input.city ?? 'Cochabamba', phone: input.phone ?? null, latitude: input.latitude ?? null, longitude: input.longitude ?? null },
          include: INCLUDE,
        });
        await this.audit.log({ action: 'settings.branch.create', entity: 'Branch', entityId: row.id, after: audited(row) }, tx as unknown as Prisma.TransactionClient);
        return present(row);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw input.shortCode ? settingsErrors.duplicateBranchShortCode(input.shortCode) : settingsErrors.duplicateBranchCode(input.code);
      throw error;
    }
  }

  async update(id: string, input: UpdateBranchInput): Promise<BranchItem> {
    return this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.branch.findFirst({ where: { id } });
      if (!current) throw settingsErrors.branchNotFound();
      if (input.shortCode && input.shortCode !== current.shortCode && (await tx.branch.findFirst({ where: { shortCode: input.shortCode, id: { not: id } }, select: { id: true } }))) {
        throw settingsErrors.duplicateBranchShortCode(input.shortCode);
      }
      const row = await tx.branch.update({ where: { id }, data: input, include: INCLUDE });
      await this.audit.log({ action: 'settings.branch.update', entity: 'Branch', entityId: id, before: audited(current), after: audited(row) }, tx as unknown as Prisma.TransactionClient);
      return present(row);
    });
  }

  /** The head office (code 0) stays; a branch with an open cash shift cannot close. */
  async deactivate(id: string): Promise<BranchItem> {
    return this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.branch.findFirst({ where: { id } });
      if (!current) throw settingsErrors.branchNotFound();
      if (current.code === 0) throw settingsErrors.headOfficeLocked();
      const open = await tx.cashShift.count({ where: { status: 'OPEN', register: { branchId: id } } });
      if (open > 0) throw settingsErrors.branchHasOpenCash();
      return this.setStatus(tx, current, 'INACTIVE', 'settings.branch.deactivate');
    });
  }

  async reactivate(id: string): Promise<BranchItem> {
    return this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.branch.findFirst({ where: { id } });
      if (!current) throw settingsErrors.branchNotFound();
      return this.setStatus(tx, current, 'ACTIVE', 'settings.branch.reactivate');
    });
  }

  private async setStatus(tx: Parameters<Parameters<PrismaService['tenant']['$transaction']>[0]>[0], current: { id: string; code: number; name: string; shortCode: string | null; address: string | null; city: string; phone: string | null; status: string }, status: 'ACTIVE' | 'INACTIVE', action: string): Promise<BranchItem> {
    const row = await tx.branch.update({ where: { id: current.id }, data: { status }, include: INCLUDE });
    await this.audit.log({ action, entity: 'Branch', entityId: current.id, before: audited(current), after: audited(row) }, tx as unknown as Prisma.TransactionClient);
    return present(row);
  }
}
