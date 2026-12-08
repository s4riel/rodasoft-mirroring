import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ACCOUNT_MAPPING_GROUPS,
  ACCOUNT_MAPPING_GROUP_LABELS,
  ACCOUNT_MAPPING_ROLES,
  CASH_EXPENSE_ROLE_PREFIX,
  CASH_MOVEMENT_CONCEPTS,
  CASH_REGISTER_ROLE_PREFIX,
  PAYMENT_ACCOUNT_ROLE_PREFIX,
  cashRegisterRole,
  isKnownMappingRole,
  paymentAccountRole,
  type AccountMappingGroupItem,
  type AccountMappingItem,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { accountingErrors } from '../accounting.errors';

/**
 * The account each posting role uses (HU-CON-09): static roles plus one per cash register and per payment account. Saving a role refuses an account
 * that does not take entries, so a mapping can never point to a parent or to an inactive account.
 */
/** Spanish label of each cash expense concept (the same words the cash register shows). */
const CASH_EXPENSE_CONCEPT_LABELS: Record<string, string> = {
  FREIGHT: 'Pago de flete',
  PACKAGING: 'Material de embalaje',
  SERVICES: 'Servicios',
  TRAVEL: 'Pasajes y viáticos',
  SUPPLIES: 'Insumos y útiles',
  OTHER: 'Otro',
};

@Injectable()
export class MappingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<AccountMappingGroupItem[]> {
    const [rows, registers, bankAccounts] = await Promise.all([
      this.prisma.tenant.accountMapping.findMany({ include: { account: { select: { id: true, code: true, name: true } } } }),
      this.prisma.tenant.cashRegister.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, branch: { select: { name: true } } }, orderBy: { name: 'asc' } }),
      this.prisma.tenant.paymentAccount.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, bankName: true, currency: true }, orderBy: { name: 'asc' } }),
    ]);
    const byRole = new Map(rows.map((row) => [row.role, row]));
    const item = (role: string, group: AccountMappingItem['group'], label: string): AccountMappingItem => {
      const row = byRole.get(role);
      return { role, group, label, accountId: row?.account?.id ?? null, accountCode: row?.account?.code ?? null, accountName: row?.account?.name ?? null };
    };
    const items: AccountMappingItem[] = [
      ...ACCOUNT_MAPPING_ROLES.map((entry) => item(entry.role, entry.group, entry.label)),
      ...CASH_MOVEMENT_CONCEPTS.EXPENSE.map((concept) => item(`${CASH_EXPENSE_ROLE_PREFIX}${concept}`, 'RESULTS', `Gasto de caja · ${CASH_EXPENSE_CONCEPT_LABELS[concept]}`)),
      ...registers.map((register) => item(cashRegisterRole(register.id), 'CASH_AND_BANKS', `Caja ${register.name} · ${register.branch.name}`)),
      ...bankAccounts.map((account) => item(paymentAccountRole(account.id), 'CASH_AND_BANKS', `Banco ${account.name} · ${account.bankName} (${account.currency})`)),
    ];
    return ACCOUNT_MAPPING_GROUPS.map((group) => ({ group, label: ACCOUNT_MAPPING_GROUP_LABELS[group], items: items.filter((entry) => entry.group === group) }));
  }

  /** Points `role` to the account (or clears it with `null`). */
  async set(role: string, accountId: string | null): Promise<AccountMappingItem> {
    if (!isKnownMappingRole(role) || !(await this.recordExists(role))) throw accountingErrors.mappingRoleUnknown(role);
    await this.prisma.tenant.$transaction(async (tx) => {
      if (accountId) {
        // locked so a concurrent deactivation cannot commit between this check and the write
        await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`;
        const account = await tx.account.findFirst({ where: { id: accountId }, select: { isPostable: true, status: true } });
        if (!account) throw accountingErrors.accountNotFound();
        if (!account.isPostable || account.status !== 'ACTIVE') throw accountingErrors.mappingAccountNotPostable();
      }
      const current = await tx.accountMapping.findFirst({ where: { role }, include: { account: { select: { code: true } } } });
      const updatedById = this.cls.get('userId') ?? null;
      if (current) await tx.accountMapping.update({ where: { id: current.id }, data: { accountId, updatedById } });
      else await tx.accountMapping.create({ data: { companyId: this.cls.get('companyId') ?? '', role, accountId, updatedById } });
      await this.audit.log(
        { action: 'accounting.mapping.set', entity: 'AccountMapping', entityId: current?.id, before: { role, accountId: current?.accountId ?? null }, after: { role, accountId } },
        tx as unknown as Prisma.TransactionClient,
      );
    });
    const group = (await this.list()).flatMap((entry) => entry.items).find((entry) => entry.role === role);
    return group as AccountMappingItem;
  }

  /** A per-record role needs its record in this company. */
  private async recordExists(role: string): Promise<boolean> {
    if (role.startsWith(CASH_REGISTER_ROLE_PREFIX)) {
      return (await this.prisma.tenant.cashRegister.count({ where: { id: role.slice(CASH_REGISTER_ROLE_PREFIX.length) } })) > 0;
    }
    if (role.startsWith(PAYMENT_ACCOUNT_ROLE_PREFIX)) {
      return (await this.prisma.tenant.paymentAccount.count({ where: { id: role.slice(PAYMENT_ACCOUNT_ROLE_PREFIX.length) } })) > 0;
    }
    return true;
  }
}
