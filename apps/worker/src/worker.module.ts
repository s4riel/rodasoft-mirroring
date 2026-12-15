import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import IORedis from 'ioredis';
import { AccountingPostingService } from './accounting/accounting-posting.service';
import { PrismaService } from './common/prisma.service';
import { QUEUE } from './common/queues';
import { validateWorkerEnv, WorkerEnv } from './config/env';
import { BackupProcessor } from './backups/backup.processor';
import { BackupRunner } from './backups/backup-runner';
import { MailTransportResolver } from './mail/mail-transport.resolver';
import { OutboxRelayService } from './outbox/outbox-relay.service';
import { AccountingProcessor } from './processors/accounting.processor';
import { InventoryProcessor } from './processors/inventory.processor';
import { MailProcessor } from './processors/mail.processor';
import { CrmActivityReminderService } from './crm/crm-activity-reminder.service';
import { TaxReminderService } from './accounting/tax-reminder.service';
import { QuoteExpiryService } from './quotes/quote-expiry.service';
import { SiatProcessor } from './processors/siat.processor';
import { CreditNoteIssueService } from './siat/credit-note-issue.service';
import { InvoiceIssueService } from './siat/invoice-issue.service';
import { SiatHealthService } from './siat/siat-health.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateWorkerEnv }),
    ScheduleModule.forRoot(),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<WorkerEnv, true>) => ({
        connection: new IORedis(config.get('REDIS_URL'), { maxRetriesPerRequest: null }),
        prefix: 'rodasoft',
      }),
    }),
    BullModule.registerQueue({ name: QUEUE.mail }, { name: QUEUE.siat }, { name: QUEUE.accounting }, { name: QUEUE.inventory }, { name: QUEUE.backups }),
  ],
  providers: [PrismaService, MailTransportResolver, AccountingPostingService, OutboxRelayService, QuoteExpiryService, CrmActivityReminderService, TaxReminderService, InvoiceIssueService, CreditNoteIssueService, SiatHealthService, MailProcessor, SiatProcessor, AccountingProcessor, InventoryProcessor, BackupRunner, BackupProcessor],
})
export class WorkerModule {}
