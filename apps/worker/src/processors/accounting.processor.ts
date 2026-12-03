import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { AccountingPostingService } from '../accounting/accounting-posting.service';
import { QUEUE } from '../common/queues';

interface AccountingJob {
  outboxId?: string;
  companyId?: string;
  payload?: Record<string, unknown>;
}

/**
 * Automatic journal entries from the events of sales, cash and purchasing (HU-CON-02). `entry.generate` retries a waiting item of the "En espera" inbox.
 * An event that cannot be booked yet is parked by the writer, so the job completes; only an unexpected error is thrown, to be retried by the queue.
 */
@Processor(QUEUE.accounting, { concurrency: 2 })
export class AccountingProcessor extends WorkerHost {
  private readonly logger = new Logger(AccountingProcessor.name);

  constructor(private readonly posting: AccountingPostingService) {
    super();
  }

  async process(job: Job<AccountingJob>) {
    const { outboxId = null, companyId, payload = {} } = job.data ?? {};
    if (!companyId) {
      this.logger.warn(`${job.name} without company (outbox ${outboxId})`);
      return;
    }
    if (job.name === 'entry.generate') {
      const pendingPostingId = payload['pendingPostingId'];
      if (typeof pendingPostingId !== 'string') return;
      return this.posting.retry(companyId, pendingPostingId);
    }
    return this.posting.handle(job.name, companyId, outboxId, payload);
  }
}
