import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { NUMBERING_PADDING_MAX, NUMBERING_PREFIX_RULE, NUMBERING_SERIES, printSeriesNumber, READ_ONLY_NUMBERING, type NumberingSeries, type NumberingSeriesDef, type UpdateNumberingInput } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { settingsErrors } from '../settings.errors';

interface Counter {
  last: bigint;
  prefix: string | null;
  padding: number | null;
}

interface BranchRef {
  id: string;
  name: string;
  shortCode: string | null;
}

/**
 * Numbering of the company's documents (HU-CFG-04). A series is a document type and a branch (a quote, a supplier or a CRM record
 * has one series for the whole company): prefix, digits and next number of each one. The next number can only go forward: lowering
 * it could repeat a number already printed (`SEQUENCE_BACKWARDS`). The series of a branch that has not issued a number yet is
 * shown with its starting values and is created on its first number or its first change.
 */
@Injectable()
export class NumberingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<NumberingSeries[]> {
    const [rows, branches] = await Promise.all([
      this.prisma.tenant.documentSequence.findMany(),
      this.prisma.tenant.branch.findMany({ where: { status: 'ACTIVE' }, select: { id: true, name: true, shortCode: true }, orderBy: { code: 'asc' } }),
    ]);
    const stored = new Map(rows.map((row) => [this.slot(row.key, row.branchId), row]));
    const editable: NumberingSeries[] = [];
    for (const def of NUMBERING_SERIES) {
      if (!def.perBranch) {
        editable.push(this.present(def, null, this.counterOf(stored.get(this.slot(def.key, null)))));
        continue;
      }
      // a branch with no row yet starts like the company-wide row says (prefix and digits) at 1
      const template = stored.get(this.slot(def.key, null));
      for (const branch of branches) {
        const row = stored.get(this.slot(def.key, branch.id));
        editable.push(this.present(def, branch, row ? this.counterOf(row) : { last: 0n, prefix: template?.prefix ?? null, padding: template?.padding ?? null }));
      }
    }
    const readOnly = READ_ONLY_NUMBERING.map(
      (entry): NumberingSeries => ({
        key: null,
        branchId: null,
        branchName: null,
        branchShortCode: null,
        perBranch: false,
        module: entry.module,
        label: entry.label,
        prefix: '',
        padding: 0,
        last: 0,
        next: 0,
        example: entry.note,
        readOnly: true,
        link: entry.link,
        defaultPrefix: '',
        defaultPadding: 0,
      }),
    );
    return [...editable, ...readOnly];
  }

  async update(key: string, input: UpdateNumberingInput): Promise<NumberingSeries> {
    const def = NUMBERING_SERIES.find((series) => series.key === key);
    if (!def) throw settingsErrors.sequenceUnknown();
    if (input.prefix !== undefined && !NUMBERING_PREFIX_RULE.test(input.prefix)) throw settingsErrors.sequenceInvalid();
    if (input.padding !== undefined && !(Number.isInteger(input.padding) && input.padding >= 1 && input.padding <= NUMBERING_PADDING_MAX)) throw settingsErrors.sequenceInvalid();
    // a per-branch document needs its branch; a company-wide one cannot have one
    if (def.perBranch !== (input.branchId !== undefined)) throw settingsErrors.sequenceInvalid();
    const companyId = this.cls.get('companyId') ?? '';
    return this.prisma.tenant.$transaction(async (tx) => {
      const branch = input.branchId ? await this.branchOf(tx, input.branchId) : null;
      // the row is created on first use and locked for the rest of the transaction, so a sale taking a number waits for this change
      const row = await this.lockSeries(tx, companyId, key, branch?.id ?? null);
      const last = Number(row.last);
      if (input.prefix !== undefined) await this.assertPrefixFree(tx, companyId, key, input.prefix);
      if (input.next !== undefined && input.next <= last) throw settingsErrors.sequenceBackwards(last);
      const next: Counter = {
        last: input.next !== undefined ? BigInt(input.next - 1) : row.last,
        prefix: input.prefix ?? row.prefix,
        padding: input.padding ?? row.padding,
      };
      if (branch) {
        await tx.$executeRaw`UPDATE document_sequences SET last = ${next.last}, prefix = ${next.prefix}, padding = ${next.padding} WHERE company_id = ${companyId}::uuid AND key = ${key} AND branch_id = ${branch.id}::uuid`;
      } else {
        await tx.$executeRaw`UPDATE document_sequences SET last = ${next.last}, prefix = ${next.prefix}, padding = ${next.padding} WHERE company_id = ${companyId}::uuid AND key = ${key} AND branch_id IS NULL`;
      }
      const before = this.present(def, branch, row);
      const after = this.present(def, branch, next);
      await this.audit.log(
        {
          action: 'settings.numbering.update',
          entity: 'DocumentSequence',
          entityId: branch ? `${key}:${branch.id}` : key,
          before: { prefix: before.prefix, padding: before.padding, next: before.next },
          after: { prefix: after.prefix, padding: after.padding, next: after.next },
        },
        tx as unknown as Prisma.TransactionClient,
      );
      return after;
    });
  }

  private slot(key: string, branchId: string | null): string {
    return `${key}|${branchId ?? ''}`;
  }

  private counterOf(row: Counter | undefined): Counter {
    return { last: row?.last ?? 0n, prefix: row?.prefix ?? null, padding: row?.padding ?? null };
  }

  private async branchOf(tx: TenantTransaction, branchId: string): Promise<BranchRef> {
    const branch = await tx.branch.findFirst({ where: { id: branchId }, select: { id: true, name: true, shortCode: true } });
    if (!branch) throw settingsErrors.branchNotFound();
    return branch;
  }

  /** Creates the series row when it does not exist (a branch's copies the prefix and digits of the company-wide row) and locks it. */
  private async lockSeries(tx: TenantTransaction, companyId: string, key: string, branchId: string | null): Promise<Counter> {
    if (branchId) {
      await tx.$executeRaw`
        INSERT INTO document_sequences (id, company_id, key, branch_id, last, prefix, padding)
        SELECT gen_random_uuid(), ${companyId}::uuid, ${key}, ${branchId}::uuid, 0, template.prefix, template.padding
        FROM (SELECT 1) AS one
        LEFT JOIN document_sequences template ON template.company_id = ${companyId}::uuid AND template.key = ${key} AND template.branch_id IS NULL
        ON CONFLICT (company_id, key, branch_id) WHERE branch_id IS NOT NULL DO NOTHING`;
      const [row] = await tx.$queryRaw<Counter[]>`SELECT last, prefix, padding FROM document_sequences WHERE company_id = ${companyId}::uuid AND key = ${key} AND branch_id = ${branchId}::uuid FOR UPDATE`;
      return row;
    }
    await tx.$executeRaw`INSERT INTO document_sequences (id, company_id, key, last) VALUES (gen_random_uuid(), ${companyId}::uuid, ${key}, 0) ON CONFLICT (company_id, key) WHERE branch_id IS NULL DO NOTHING`;
    const [row] = await tx.$queryRaw<Counter[]>`SELECT last, prefix, padding FROM document_sequences WHERE company_id = ${companyId}::uuid AND key = ${key} AND branch_id IS NULL FOR UPDATE`;
    return row;
  }

  /**
   * Two series of different documents printing the same prefix would repeat numbers (VT-000001 in two documents): refused
   * (`SEQUENCE_PREFIX_TAKEN`). It looks at the series of every branch; the series of one document in two branches may share it,
   * because the branch code tells their numbers apart.
   */
  private async assertPrefixFree(tx: TenantTransaction, companyId: string, key: string, prefix: string): Promise<void> {
    // changes of prefixes of the company wait for each other, so two series cannot both take the same one
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`numbering-prefix:${companyId}`}))`;
    const rows = await tx.$queryRaw<{ key: string; branch_id: string | null; prefix: string | null }[]>`SELECT key, branch_id, prefix FROM document_sequences WHERE company_id = ${companyId}::uuid`;
    const wanted = prefix.toUpperCase();
    const clash = NUMBERING_SERIES.some((def) => def.key !== key && this.effectivePrefixes(def, rows).some((effective) => effective.toUpperCase() === wanted));
    if (clash) throw settingsErrors.sequencePrefixTaken();
  }

  /** Every prefix a document type prints now: one per stored series, and its default while the company-wide row does not exist. */
  private effectivePrefixes(def: NumberingSeriesDef, rows: { key: string; branch_id: string | null; prefix: string | null }[]): string[] {
    const own = rows.filter((row) => row.key === def.key);
    const prefixes = own.map((row) => row.prefix ?? def.prefix);
    if (!own.some((row) => row.branch_id === null)) prefixes.push(def.prefix);
    return prefixes;
  }

  private present(def: NumberingSeriesDef, branch: BranchRef | null, counter: Counter): NumberingSeries {
    const prefix = counter.prefix ?? def.prefix;
    const padding = counter.padding ?? def.digits;
    const last = Number(counter.last);
    return {
      key: def.key,
      branchId: branch?.id ?? null,
      branchName: branch?.name ?? null,
      branchShortCode: branch?.shortCode ?? null,
      perBranch: def.perBranch,
      module: def.module,
      label: def.label,
      prefix,
      padding,
      last,
      next: last + 1,
      example: printSeriesNumber(prefix, padding, last + 1, branch?.shortCode),
      readOnly: false,
      link: null,
      defaultPrefix: def.prefix,
      defaultPadding: def.digits,
    };
  }
}
