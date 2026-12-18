import type { PrismaService, TenantTransaction } from '../../common/prisma/prisma.service';

/**
 * Runs `read` in a tenant transaction whose statements stop after `ms`: a provider the dashboard gave up on does not keep scanning. The timeout is an
 * integer built here (SET does not take bound parameters).
 */
export function withStatementTimeout<T>(prisma: PrismaService, ms: number, read: (tx: TenantTransaction) => Promise<T>): Promise<T> {
  const timeout = Math.trunc(ms);
  return prisma.tenant.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${timeout}`);
    return read(tx);
  });
}
