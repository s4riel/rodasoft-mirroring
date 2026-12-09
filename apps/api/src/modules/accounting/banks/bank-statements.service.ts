import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  BANK_STATEMENT_MAX_LINES,
  Decimal,
  checkStatementBalance,
  fingerprintLines,
  isValidStatementTemplate,
  parseStatement,
  periodsOfDays,
  suggestStatementBalances,
  type StatementDetail,
  type StatementPreview,
  type StatementRow,
  type StatementsResponse,
  type StatementTemplate,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { accountingErrors } from '../accounting.errors';
import type { StatementUploadDto } from './banks.dto';
import { dayOf, WRITE_OPTIONS } from './banks.shared';
import { readStatementRows, type StatementUpload } from './statement-file';

const SAMPLE_ROWS = 12;

/**
 * Bank statement import (HU-CON-17). The same upload goes through `preview` (nothing is written) and `commit`: the file is parsed with the column mapping
 * of the account, every line gets a fingerprint and the lines already imported are skipped, so importing a file twice changes nothing.
 * Opening balance = the closing balance of the previous statement; opening + the new lines must equal the closing (or the user confirms it does not).
 */
@Injectable()
export class BankStatementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
  ) {}

  async preview(file: StatementUpload | undefined, input: StatementUploadDto): Promise<StatementPreview> {
    if (!file) throw accountingErrors.fileRequired();
    const parsed = await this.parse(file, input);
    const { template, rows, lines, errors } = parsed;
    const statuses = await this.duplicates(input.bankAccountId, parsed.prints);
    const fresh = lines.filter((_, index) => !statuses.has(parsed.prints[index] as string));
    const previous = await this.previousClosing(input.bankAccountId);
    const suggested = suggestStatementBalances(fresh.length === lines.length ? lines : fresh);
    const opening = previous ?? input.openingBalance ?? suggested?.opening ?? null;
    const closing = input.closingBalance ?? suggested?.closing ?? null;
    return {
      fileName: file.originalname,
      sample: rows.slice(0, SAMPLE_ROWS),
      template,
      lines: lines.map((line, index) => ({ ...line, fingerprint: parsed.prints[index] as string, duplicate: statuses.has(parsed.prints[index] as string) })),
      errors,
      duplicateCount: lines.length - fresh.length,
      newCount: fresh.length,
      openingBalance: opening,
      openingLocked: previous !== null,
      closingBalance: closing,
      periods: periodsOfDays(fresh.map((line) => line.date)),
      balanceCheck: opening !== null && closing !== null && fresh.length > 0 ? checkStatementBalance(opening, fresh, closing) : null,
    };
  }

  async commit(file: StatementUpload | undefined, input: StatementUploadDto): Promise<StatementDetail> {
    const companyId = this.requireCompany();
    const userId = this.requireUser();
    if (!file) throw accountingErrors.fileRequired();
    const parsed = await this.parse(file, input);
    if (!parsed.template) throw accountingErrors.templateRequired();
    if (parsed.errors.length > 0) throw accountingErrors.statementInvalidRows(parsed.errors.length);
    const id = await this.prisma.tenant.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bank-statement'), hashtext(${input.bankAccountId}))`;
      const duplicates = new Set((await tx.bankStatementLine.findMany({ where: { bankAccountId: input.bankAccountId, fingerprint: { in: parsed.prints } }, select: { fingerprint: true } })).map((row) => row.fingerprint));
      const fresh = parsed.lines.map((line, index) => ({ line, fingerprint: parsed.prints[index] as string })).filter((entry) => !duplicates.has(entry.fingerprint));
      if (fresh.length === 0) throw accountingErrors.statementNothingNew();
      const periods = periodsOfDays(fresh.map((entry) => entry.line.date));
      const closed = await tx.bankReconciliation.count({ where: { bankAccountId: input.bankAccountId, status: 'CLOSED', period: { in: periods } } });
      if (closed > 0) throw accountingErrors.reconciliationClosed();

      const previous = await tx.bankStatement.findFirst({ where: { bankAccountId: input.bankAccountId }, orderBy: [{ period: 'desc' }, { createdAt: 'desc' }], select: { closingBalance: true } });
      const opening = previous ? previous.closingBalance.toFixed(2) : input.openingBalance;
      if (opening === undefined) throw accountingErrors.openingBalanceRequired();
      if (previous && input.openingBalance !== undefined && !Decimal.of(input.openingBalance).eq(Decimal.of(opening))) throw accountingErrors.statementOpeningMismatch(opening);
      if (input.closingBalance === undefined) throw accountingErrors.closingBalanceRequired();
      const check = checkStatementBalance(opening, fresh.map((entry) => entry.line), input.closingBalance);
      if (!check.ok && !input.confirmUnbalanced) throw accountingErrors.statementUnbalanced(check.expectedClosing, check.difference);

      const period = periods[periods.length - 1] as string;
      const statement = await tx.bankStatement.create({
        select: { id: true },
        data: {
          companyId,
          bankAccountId: input.bankAccountId,
          period,
          fileName: file.originalname.slice(0, 200),
          openingBalance: Decimal.of(opening).toString(),
          closingBalance: Decimal.of(input.closingBalance).toString(),
          lineCount: fresh.length,
          importedById: userId,
        },
      });
      await tx.bankStatementLine.createMany({
        data: fresh.map((entry) => ({
          companyId,
          statementId: statement.id,
          bankAccountId: input.bankAccountId,
          date: new Date(`${entry.line.date}T00:00:00Z`),
          description: entry.line.description,
          reference: entry.line.reference,
          amount: entry.line.amount,
          balance: entry.line.balance,
          fingerprint: entry.fingerprint,
        })),
      });
      await this.audit.log(
        {
          action: 'accounting.bank-statement.import',
          entity: 'BankStatement',
          entityId: statement.id,
          after: { bankAccountId: input.bankAccountId, period, fileName: file.originalname, lines: fresh.length, skipped: duplicates.size, opening, closing: input.closingBalance, unbalanced: !check.ok },
        },
        tx as unknown as Prisma.TransactionClient,
      );
      return statement.id;
    }, WRITE_OPTIONS);
    return this.detail(id);
  }

  async list(bankAccountId?: string): Promise<StatementsResponse> {
    const rows = await this.prisma.tenant.bankStatement.findMany({
      where: bankAccountId ? { bankAccountId } : {},
      orderBy: [{ createdAt: 'desc' }],
      take: 200,
      include: { bankAccount: { select: { id: true, name: true } }, _count: { select: { lines: true } } },
    });
    const users = await this.users(rows.map((row) => row.importedById));
    const matched = await this.matchedCounts(rows.map((row) => row.id));
    return { rows: rows.map((row) => toRow(row, users, matched)) };
  }

  async detail(id: string): Promise<StatementDetail> {
    const row = await this.prisma.tenant.bankStatement.findFirst({
      where: { id },
      include: { bankAccount: { select: { id: true, name: true } }, lines: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], include: { matches: { select: { id: true } } } } },
    });
    if (!row) throw accountingErrors.statementNotFound();
    const users = await this.users([row.importedById]);
    const matchedCount = row.lines.filter((line) => line.matches.length > 0).length;
    return {
      ...toRow(row, users, new Map([[row.id, matchedCount]])),
      lines: row.lines.map((line) => ({
        id: line.id,
        date: dayOf(line.date),
        description: line.description,
        reference: line.reference,
        amount: line.amount.toFixed(2),
        balance: line.balance?.toFixed(2) ?? null,
        matched: line.matches.length > 0,
      })),
    };
  }

  /** Deletes a statement and its lines, only while none of them is matched. */
  async remove(id: string): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const statement = await tx.bankStatement.findFirst({ where: { id }, select: { id: true, bankAccountId: true, fileName: true, period: true, lineCount: true } });
      if (!statement) throw accountingErrors.statementNotFound();
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('bank-statement'), hashtext(${statement.bankAccountId}))`;
      if ((await tx.bankMatch.count({ where: { statementLine: { statementId: id } } })) > 0) throw accountingErrors.statementLinesMatched();
      await tx.bankStatement.delete({ where: { id } });
      await this.audit.log({ action: 'accounting.bank-statement.delete', entity: 'BankStatement', entityId: id, before: statement }, tx as unknown as Prisma.TransactionClient);
    }, WRITE_OPTIONS);
  }

  // ── Internals ──

  private async parse(file: StatementUpload, input: StatementUploadDto) {
    const account = await this.prisma.tenant.paymentAccount.findFirst({ where: { id: input.bankAccountId }, select: { id: true, statementTemplate: true } });
    if (!account) throw accountingErrors.bankAccountNotFound();
    const rows = await readStatementRows(file);
    let template: StatementTemplate | null = isValidStatementTemplate(account.statementTemplate) ? account.statementTemplate : null;
    if (input.template) {
      let candidate: unknown;
      try {
        candidate = JSON.parse(input.template);
      } catch {
        throw accountingErrors.templateInvalid();
      }
      if (!isValidStatementTemplate(candidate)) throw accountingErrors.templateInvalid();
      template = candidate;
    }
    const { lines, errors } = template ? parseStatement(rows, template) : { lines: [], errors: [] };
    if (lines.length > BANK_STATEMENT_MAX_LINES) throw accountingErrors.statementTooLong(BANK_STATEMENT_MAX_LINES);
    return { rows, template, lines, errors, prints: fingerprintLines(lines) };
  }

  /** Fingerprints that are already in the database for the account. */
  private async duplicates(bankAccountId: string, prints: readonly string[]): Promise<Set<string>> {
    if (prints.length === 0) return new Set();
    const rows = await this.prisma.tenant.bankStatementLine.findMany({ where: { bankAccountId, fingerprint: { in: [...prints] } }, select: { fingerprint: true } });
    return new Set(rows.map((row) => row.fingerprint));
  }

  private async previousClosing(bankAccountId: string): Promise<string | null> {
    const previous = await this.prisma.tenant.bankStatement.findFirst({ where: { bankAccountId }, orderBy: [{ period: 'desc' }, { createdAt: 'desc' }], select: { closingBalance: true } });
    return previous ? previous.closingBalance.toFixed(2) : null;
  }

  private async users(ids: string[]): Promise<Map<string, string>> {
    const rows = await this.prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  private async matchedCounts(ids: string[]): Promise<Map<string, number>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.tenant.bankStatementLine.findMany({ where: { statementId: { in: ids }, matches: { some: {} } }, select: { statementId: true } });
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.statementId, (counts.get(row.statementId) ?? 0) + 1);
    return counts;
  }

  private requireCompany(): string {
    const id = this.cls.get('companyId');
    if (!id) throw accountingErrors.statementNotFound();
    return id;
  }

  private requireUser(): string {
    const id = this.cls.get('userId');
    if (!id) throw accountingErrors.statementNotFound();
    return id;
  }
}

function toRow(
  row: { id: string; bankAccount: { id: string; name: string }; period: string; fileName: string; openingBalance: Prisma.Decimal; closingBalance: Prisma.Decimal; lineCount: number; createdAt: Date; importedById: string },
  users: Map<string, string>,
  matched: Map<string, number>,
): StatementRow {
  return {
    id: row.id,
    bankAccount: row.bankAccount,
    period: row.period,
    fileName: row.fileName,
    openingBalance: row.openingBalance.toFixed(2),
    closingBalance: row.closingBalance.toFixed(2),
    lineCount: row.lineCount,
    importedAt: row.createdAt.toISOString(),
    importedBy: users.get(row.importedById) ?? null,
    matchedCount: matched.get(row.id) ?? 0,
  };
}
