import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { NUMBERING_PADDING_MAX, NUMBERING_PREFIX_RULE, NUMBERING_SERIES, printSeriesNumber, READ_ONLY_NUMBERING, type NumberingSeries, type UpdateNumberingInput } from '@rodasoft/domain';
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

/**
 * Numbering of the company's documents (HU-CFG-04): prefix, digits and next number of each series. The next number can only go
 * forward: lowering it could repeat a number already printed (`SEQUENCE_BACKWARDS`).
 */
@Injectable()
export class NumberingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<NumberingSeries[]> {
    const rows = await this.prisma.tenant.documentSequence.findMany();
    const byKey = new Map(rows.map((row) => [row.key, row]));
    const editable = NUMBERING_SERIES.map((def) => {
      const row = byKey.get(def.key);
      return this.present(def, { last: row?.last ?? 0n, prefix: row?.prefix ?? null, padding: row?.padding ?? null });
    });
    const readOnly = READ_ONLY_NUMBERING.map(
      (entry): NumberingSeries => ({ key: null, module: entry.module, label: entry.label, prefix: '', padding: 0, last: 0, next: 0, example: entry.note, readOnly: true, link: entry.link, defaultPrefix: '', defaultPadding: 0 }),
    );
    return [...editable, ...readOnly];
  }

  async update(key: string, input: UpdateNumberingInput): Promise<NumberingSeries> {
    const def = NUMBERING_SERIES.find((series) => series.key === key);
    if (!def) throw settingsErrors.sequenceUnknown();
    if (input.prefix !== undefined && !NUMBERING_PREFIX_RULE.test(input.prefix)) throw settingsErrors.sequenceInvalid();
    if (input.padding !== undefined && !(Number.isInteger(input.padding) && input.padding >= 1 && input.padding <= NUMBERING_PADDING_MAX)) throw settingsErrors.sequenceInvalid();
    const companyId = this.cls.get('companyId') ?? '';
    return this.prisma.tenant.$transaction(async (tx) => {
      // the row is created on first use and locked for the rest of the transaction, so a sale taking a number waits for this change
      await tx.$executeRaw`INSERT INTO document_sequences (id, company_id, key, last) VALUES (gen_random_uuid(), ${companyId}::uuid, ${key}, 0) ON CONFLICT (company_id, key) DO NOTHING`;
      const [row] = await tx.$queryRaw<Counter[]>`SELECT last, prefix, padding FROM document_sequences WHERE company_id = ${companyId}::uuid AND key = ${key} FOR UPDATE`;
      const last = Number(row.last);
      if (input.prefix !== undefined) await this.assertPrefixFree(tx, companyId, key, input.prefix);
      if (input.next !== undefined && input.next <= last) throw settingsErrors.sequenceBackwards(last);
      const next: Counter = {
        last: input.next !== undefined ? BigInt(input.next - 1) : row.last,
        prefix: input.prefix ?? row.prefix,
        padding: input.padding ?? row.padding,
      };
      await tx.$executeRaw`UPDATE document_sequences SET last = ${next.last}, prefix = ${next.prefix}, padding = ${next.padding} WHERE company_id = ${companyId}::uuid AND key = ${key}`;
      const before = this.present(def, row);
      const after = this.present(def, next);
      await this.audit.log(
        { action: 'settings.numbering.update', entity: 'DocumentSequence', entityId: key, before: { prefix: before.prefix, padding: before.padding, next: before.next }, after: { prefix: after.prefix, padding: after.padding, next: after.next } },
        tx as unknown as Prisma.TransactionClient,
      );
      return after;
    });
  }

  /** Two series printing the same prefix would repeat numbers (VT-000001 in two documents): refused (`SEQUENCE_PREFIX_TAKEN`). */
  private async assertPrefixFree(tx: TenantTransaction, companyId: string, key: string, prefix: string): Promise<void> {
    // changes of prefixes of the company wait for each other, so two series cannot both take the same one
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`numbering-prefix:${companyId}`}))`;
    const rows = await tx.$queryRaw<{ key: string; prefix: string | null }[]>`SELECT key, prefix FROM document_sequences WHERE company_id = ${companyId}::uuid`;
    const stored = new Map(rows.map((row) => [row.key, row.prefix]));
    const wanted = prefix.toUpperCase();
    const clash = NUMBERING_SERIES.some((def) => def.key !== key && (stored.get(def.key) ?? def.prefix).toUpperCase() === wanted);
    if (clash) throw settingsErrors.sequencePrefixTaken();
  }

  private present(def: (typeof NUMBERING_SERIES)[number], counter: Counter): NumberingSeries {
    const prefix = counter.prefix ?? def.prefix;
    const padding = counter.padding ?? def.digits;
    const last = Number(counter.last);
    return {
      key: def.key,
      module: def.module,
      label: def.label,
      prefix,
      padding,
      last,
      next: last + 1,
      example: printSeriesNumber(prefix, padding, last + 1),
      readOnly: false,
      link: null,
      defaultPrefix: def.prefix,
      defaultPadding: def.digits,
    };
  }
}
