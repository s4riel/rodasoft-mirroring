import type { Prisma } from '@prisma/client';
import type { TenantTransaction } from '../../common/prisma/prisma.service';

/** Services that write many rows (receipts, import files) need more room than Prisma's default 5 s transaction timeout. */
export const LONG_WRITE_TRANSACTION_OPTIONS = { timeout: 120_000, maxWait: 30_000 } as const;

/** The tenant transaction as the plain Prisma client the audit and outbox helpers expect. */
export const asClient = (tx: TenantTransaction): Prisma.TransactionClient => tx as unknown as Prisma.TransactionClient;
