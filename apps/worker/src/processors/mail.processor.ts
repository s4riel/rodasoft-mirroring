import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { QUEUE } from '../common/queues';
import type { WorkerEnv } from '../config/env';
import { PrismaService } from '../common/prisma.service';
import { openSealed } from '../common/sealed';
import { MailTransportResolver, type MailAttachment, type MailChannel } from '../mail/mail-transport.resolver';

interface MailJob {
  outboxId: string;
  companyId: string | null;
  payload: Record<string, string>;
}

/** Longest error text kept in `mail_settings`. */
const ERROR_MAX = 500;
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, ERROR_MAX);

/**
 * Transactional e-mails. Each one leaves through the configuration of its company (own SMTP or Resend, HU-CFG-05) or, without one, through
 * the system variables. In development they arrive at Mailpit: http://localhost:8025
 */
@Processor(QUEUE.mail, { concurrency: 5 })
export class MailProcessor extends WorkerHost {
  private readonly logger = new Logger(MailProcessor.name);

  constructor(
    private readonly config: ConfigService<WorkerEnv, true>,
    private readonly resolver: MailTransportResolver,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async process(job: Job<MailJob>) {
    const p = job.data.payload;
    const companyId = job.data.companyId;
    switch (job.name) {
      case 'settings.mail-test':
        await this.sendTest(companyId, p['to'], p['requestedAt']);
        break;
      case 'backup.failed':
        // HU-CFG-07: the alert of a failed backup goes out through the system transport (no company)
        await this.send(
          null,
          p['email'],
          'Falló el respaldo de la base de datos · Rodasoft',
          `<p>El último respaldo de la base de datos no terminó.</p><p>${escapeHtml(p['error'])}</p><p>Revisa Configuración › Datos en el ERP.</p>`,
        );
        break;
      case 'auth.password-reset':
        await this.send(
          companyId,
          p['email'],
          'Restablece tu contraseña',
          `<p>Hola ${escapeHtml(p['name'])},</p>
           <p>Recibimos una solicitud para restablecer tu contraseña del ERP. El enlace vence en 30 minutos.</p>
           <p><a href="${p['url']}">Crear una contraseña nueva</a></p>
           <p>Si no la pediste, ignora este correo.</p>`,
        );
        break;
      case 'auth.invitation': {
        // the API stores the token sealed: the link is built here, at send time
        const link = `${p['acceptUrl']}?token=${encodeURIComponent(openSealed(p['sealedToken'], this.config.get('SECRETS_KEY')))}`;
        await this.send(
          companyId,
          p['email'],
          `Te invitaron a ${p['company']}`,
          `<p>Hola ${escapeHtml(p['name'])},</p>
           <p>${escapeHtml(p['invitedBy'] ?? 'Un administrador')} te invitó al ERP de ${escapeHtml(p['company'])} con el rol <strong>${escapeHtml(p['role'])}</strong>.</p>
           <p><a href="${link}">Aceptar la invitación</a></p>
           <p>El enlace vence en ${escapeHtml(String(p['ttlHours']))} horas. Si no esperabas este correo, ignóralo.</p>`,
        );
        break;
      }
      case 'sale.receipt-email':
        // HU-VEN-11: the API pre-renders the receipt text (no NIT, no costs); the worker only delivers it
        await this.send(
          companyId,
          p['email'],
          `Comprobante ${p['number']} · ${p['company']}`,
          `<p>${escapeHtml(p['text']).replace(/\n/g, '<br>')}</p>`,
        );
        break;
      case 'sales.quote-email':
        // HU-VEN-17: the API pre-renders the quote text (lines and total, no NIT, no costs); the worker only delivers it
        await this.send(
          companyId,
          p['email'],
          `Cotización ${p['number']} · ${p['company']}`,
          `<p>${escapeHtml(p['text']).replace(/\n/g, '<br>')}</p>`,
        );
        break;
      case 'invoice.email':
        // HU-FAC-06: the API renders the PDF and the XML (base64 in the payload); the worker only delivers them
        await this.send(
          companyId,
          p['email'],
          `Factura ${p['number']} · ${p['company']}`,
          `<p>Adjuntamos tu factura ${escapeHtml(p['number'])} de ${escapeHtml(p['company'])}, en PDF y XML.</p>`,
          [
            { filename: `factura-${p['number']}.pdf`, content: Buffer.from(p['pdfBase64'], 'base64'), contentType: 'application/pdf' },
            { filename: `factura-${p['number']}.xml`, content: Buffer.from(p['xmlBase64'], 'base64'), contentType: 'application/xml' },
          ],
        );
        break;
      case 'purchase-order.email':
        // HU-COM-12: the API renders the order PDF (base64 in the payload); the worker only delivers it
        await this.send(
          companyId,
          p['email'],
          `Orden de compra ${p['number']} · ${p['company']}`,
          `<p>Adjuntamos la orden de compra ${escapeHtml(p['number'])} de ${escapeHtml(p['company'])} para ${escapeHtml(p['supplier'])}.</p>`,
          [{ filename: `orden-de-compra-${p['number']}.pdf`, content: Buffer.from(p['pdfBase64'], 'base64'), contentType: 'application/pdf' }],
        );
        break;
      case 'customer-statement.email':
        // HU-CON-14: the API renders the statement PDF (base64 in the payload); the worker only delivers it
        await this.send(
          companyId,
          p['email'],
          `${p['subject']} · ${p['company']}`,
          `<p>Adjuntamos tu estado de cuenta de ${escapeHtml(p['company'])}, ${escapeHtml(p['range'])}.</p>${p['balanceText'] ? `<p>${escapeHtml(p['balanceText'])}</p>` : ''}`,
          [{ filename: `estado-de-cuenta-${p['customerCode']}.pdf`, content: Buffer.from(p['pdfBase64'], 'base64'), contentType: 'application/pdf' }],
        );
        break;
      case 'crm.activity.reminder':
        // HU-CRM-10: the worker already wrote the day and the customer into the payload
        await this.send(
          companyId,
          p['email'],
          `Actividad pendiente: ${p['type']} con ${p['customer']}`,
          `<p>Hola ${escapeHtml(p['owner'])},</p><p>Tienes una actividad pendiente para el ${escapeHtml(p['day'])}: <strong>${escapeHtml(p['type'])}</strong> con ${escapeHtml(p['customer'])}.</p>${p['note'] ? `<p>${escapeHtml(p['note'])}</p>` : ''}`,
        );
        break;
      case 'tax.reminder':
        // HU-CON-24: the worker already wrote the form, the period and the due date into the payload
        await this.send(
          companyId,
          p['email'],
          `Vencimiento de ${p['form']} ${p['period']}: ${p['dueDate']}`,
          `<p>Hola ${escapeHtml(p['name'])},</p><p>La obligación <strong>${escapeHtml(p['form'])}</strong> del periodo ${escapeHtml(p['period'])} vence el ${escapeHtml(p['dueDate'])} (en ${escapeHtml(String(p['days']))} día(s)) y aún no está presentada.</p>`,
        );
        break;
      default:
        this.logger.warn(`Unknown mail job: ${job.name}`);
    }
  }

  /** Sends one e-mail through the channel of the company and records how it went when the company has its own configuration. */
  private async send(companyId: string | null, to: string, subject: string, html: string, attachments?: MailAttachment[]) {
    let channel: MailChannel | null = null;
    try {
      channel = await this.resolver.resolve(companyId);
      await channel.send({ to, subject, html, ...(attachments ? { attachments } : {}) });
    } catch (error) {
      // a configuration that cannot even be opened (a changed SECRETS_KEY, say) is a failed delivery too
      const owner = channel?.companyId ?? companyId;
      if (owner) await this.recordDelivery(owner, 'FAILED', errorText(error));
      throw error; // BullMQ retries it
    }
    if (channel.companyId) await this.recordDelivery(channel.companyId, 'OK', null);
    this.logger.log(`E-mail "${subject}" sent to ${to}`);
  }

  /** "Enviar correo de prueba": the result goes to `lastTest*`; the job never fails, so BullMQ does not retry it. */
  private async sendTest(companyId: string | null, to: string, requestedAt: string | undefined) {
    if (!companyId) return;
    let status: 'OK' | 'FAILED' = 'OK';
    let error: string | null = null;
    try {
      const channel = await this.resolver.resolveOwn(companyId);
      if (!channel) {
        status = 'FAILED';
        error = 'NO_ACTIVE_CONFIGURATION';
      } else {
        await channel.send({ to, subject: 'Correo de prueba · Rodasoft', html: '<p>Este es un correo de prueba de Rodasoft. Si lo recibes, la configuración de correo funciona.</p>' });
      }
    } catch (err) {
      status = 'FAILED';
      error = errorText(err);
    }
    // only the test that is still the current one gets its result: a late job must not overwrite a newer test
    const current = requestedAt ? { lastTestAt: new Date(requestedAt), lastTestStatus: null } : { lastTestAt: { not: null } };
    await this.prisma.mailSettings.updateMany({ where: { companyId, ...current }, data: { lastTestStatus: status, lastTestError: error } });
    this.logger.log(`Test e-mail to ${to}: ${status}`);
  }

  private async recordDelivery(companyId: string, status: 'OK' | 'FAILED', error: string | null) {
    try {
      await this.prisma.mailSettings.updateMany({ where: { companyId }, data: { lastDeliveryAt: new Date(), lastDeliveryStatus: status, lastDeliveryError: error } });
    } catch (err) {
      this.logger.warn(`Could not record the delivery of company ${companyId}: ${errorText(err)}`);
    }
  }
}

const escapeHtml = (s = '') =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
