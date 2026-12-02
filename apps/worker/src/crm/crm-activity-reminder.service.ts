import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { laPazDayOf, laPazDayStart, laPazToday, addDaysToDay } from '@rodasoft/domain';
import { PrismaService } from '../common/prisma.service';

/** Most reminders written per run and transaction; the next hour picks up the rest. */
const BATCH = 100;

interface DueRow {
  id: string;
  company_id: string;
  type: string;
  scheduled_at: Date;
  note: string | null;
  customer: string;
  owner: string;
  email: string;
}

/**
 * HU-CRM-10 · the e-mail reminder of the activities that are due (decision #65). Every hour (La Paz) it writes one `crm.activity.reminder`
 * outbox event for each pending activity due today or earlier that has not been reminded, only for companies whose `crm.reminderChannels`
 * setting has `EMAIL`; the in-app channel needs no job (the ERP counts what is due). `reminder_sent_at` and the idempotency key make a second run, or
 * two workers, send nothing twice, and rescheduling an activity clears its mark so it is reminded again on its new day.
 */
@Injectable()
export class CrmActivityReminderService {
  private readonly logger = new Logger(CrmActivityReminderService.name);

  constructor(private readonly prisma: PrismaService) {}

  @Cron('0 * * * *', { timeZone: 'America/La_Paz' })
  async run(): Promise<void> {
    try {
      let written: number;
      do {
        written = await this.remindDue(new Date());
      } while (written === BATCH);
    } catch (err) {
      this.logger.error('Error sending the activity reminders', err as Error);
    }
  }

  /** Writes one batch of reminders; returns how many. Safe to run twice: the second run finds nothing. */
  async remindDue(now: Date): Promise<number> {
    const endOfToday = laPazDayStart(addDaysToDay(laPazToday(now), 1));
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<DueRow[]>`
        SELECT a.id, a.company_id, a.type::text AS type, a.scheduled_at, a.note, c.name AS customer, u.name AS owner, u.email AS email
        FROM crm_activities a
        JOIN customers c ON c.id = a.customer_id
        JOIN users u ON u.id = a.owner_id AND u.status = 'ACTIVE'
        JOIN company_settings s ON s.company_id = a.company_id AND s.key = 'crm.reminderChannels' AND s.value @> '"EMAIL"'::jsonb
        WHERE a.completed_at IS NULL AND a.reminder_sent_at IS NULL AND a.scheduled_at < ${endOfToday}
        ORDER BY a.scheduled_at, a.id
        LIMIT ${BATCH}
        FOR UPDATE OF a SKIP LOCKED`;
      for (const row of rows) {
        await tx.outboxEvent.create({
          data: {
            companyId: row.company_id,
            type: 'crm.activity.reminder',
            idempotencyKey: `crm.activity.reminder:${row.id}:${row.scheduled_at.toISOString()}`,
            payload: {
              email: row.email,
              owner: row.owner,
              customer: row.customer,
              type: TYPE_TEXT[row.type] ?? row.type,
              day: laPazDayOf(row.scheduled_at),
              note: row.note ?? '',
            },
          },
        });
        await tx.crmActivity.update({ where: { id: row.id }, data: { reminderSentAt: now } });
      }
      if (rows.length > 0) this.logger.log(`${rows.length} activity reminder(s) written`);
      return rows.length;
    }, { timeout: 60_000 });
  }
}

const TYPE_TEXT: Record<string, string> = { CALL: 'Llamada', VISIT: 'Visita', WHATSAPP: 'WhatsApp', EMAIL: 'Correo' };
