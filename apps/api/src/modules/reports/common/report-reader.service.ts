import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { reportErrors } from '../reports.errors';

export const REPORT_STATEMENT_TIMEOUT_MS = 15_000;
const QUERY_CANCELED = '57014';

export interface ReadOptions {
  /** Longest a statement may run; the default is 15 s. */
  statementTimeoutMs?: number;
}

/**
 * The only door of the reports to raw SQL: a read-only transaction with a statement timeout. The callback receives the company id of the
 * request, to put in every query (`ofCompany`): the raw client is not tenant-scoped.
 */
@Injectable()
export class ReportReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
  ) {}

  async read<T>(fn: (tx: Prisma.TransactionClient, companyId: string) => Promise<T>, options: ReadOptions = {}): Promise<T> {
    const companyId = this.cls.get('companyId');
    if (!companyId) throw new Error('A report needs the company of the request');
    const timeout = Math.trunc(options.statementTimeoutMs ?? REPORT_STATEMENT_TIMEOUT_MS);

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
          // `timeout` is an integer built here, not user input; SET does not take bound parameters
          await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${timeout}`);
          return fn(tx, companyId);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 5_000, timeout: timeout + 5_000 },
      );
    } catch (error) {
      if (isStatementTimeout(error)) throw reportErrors.timeout();
      throw error;
    }
  }
}

function isStatementTimeout(error: unknown): boolean {
  const text = error instanceof Error ? error.message : '';
  return text.includes(QUERY_CANCELED) || /statement timeout/i.test(text);
}
