import type { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import * as nodemailer from 'nodemailer';
import type { PrismaService } from '../common/prisma.service';
import { MailTransportResolver } from '../mail/mail-transport.resolver';
import { MailProcessor } from './mail.processor';

jest.mock('nodemailer');

/** The processor with the system variables as the only configuration (no company has its own). */
const systemOnly = (config: ConfigService<never, true>) => {
  const prisma = { mailSettings: { findUnique: jest.fn().mockResolvedValue(null), updateMany: jest.fn() } } as unknown as PrismaService;
  return new MailProcessor(config as never, new MailTransportResolver(prisma, config as never), prisma);
};

describe('MailProcessor · sales.quote-email (HU-VEN-17)', () => {
  const sendMail = jest.fn().mockResolvedValue({});

  function processor() {
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    const config = { get: (key: string) => (key === 'MAIL_FROM' ? 'ventas@rodalaser.test' : 'smtp://localhost') } as unknown as ConfigService<never, true>;
    return systemOnly(config);
  }
  const job = (payload: Record<string, string>) => ({ name: 'sales.quote-email', data: { outboxId: '1', companyId: 'c', payload } }) as unknown as Job;

  it('delivers the quote text to the customer with the number in the subject, escaped and with line breaks', async () => {
    await processor().process(job({ email: 'ana@demo.test', number: 'COT-000001', company: 'RODALASER', text: 'Hola <b>Ana</b>\nTotal: Bs 200,00' }) as never);
    expect(sendMail).toHaveBeenCalledWith({
      from: 'ventas@rodalaser.test',
      to: 'ana@demo.test',
      subject: 'Cotización COT-000001 · RODALASER',
      html: '<p>Hola &lt;b&gt;Ana&lt;/b&gt;<br>Total: Bs 200,00</p>',
    });
  });
});

describe('MailProcessor · invoice.email (HU-FAC-06)', () => {
  const sendMail = jest.fn().mockResolvedValue({});

  it('delivers the invoice with its PDF and XML attached', async () => {
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    const config = { get: (key: string) => (key === 'MAIL_FROM' ? 'facturas@rodalaser.test' : 'smtp://localhost') } as unknown as ConfigService<never, true>;
    const payload = { email: 'ana@demo.test', number: '000012', company: 'RODALASER', pdfBase64: Buffer.from('%PDF-1.4').toString('base64'), xmlBase64: Buffer.from('<x/>').toString('base64') };
    await systemOnly(config).process({ name: 'invoice.email', data: { outboxId: '1', companyId: 'c', payload } } as unknown as Job);

    const sent = sendMail.mock.calls.at(-1)?.[0];
    expect(sent).toMatchObject({ from: 'facturas@rodalaser.test', to: 'ana@demo.test', subject: 'Factura 000012 · RODALASER' });
    expect(sent.attachments).toHaveLength(2);
    expect(sent.attachments[0]).toMatchObject({ filename: 'factura-000012.pdf', contentType: 'application/pdf' });
    expect(sent.attachments[0].content.toString()).toBe('%PDF-1.4');
    expect(sent.attachments[1]).toMatchObject({ filename: 'factura-000012.xml', contentType: 'application/xml' });
    expect(sent.attachments[1].content.toString()).toBe('<x/>');
  });
});

describe('MailProcessor · purchase-order.email (HU-COM-12)', () => {
  const sendMail = jest.fn().mockResolvedValue({});

  it('delivers the order to the supplier with its PDF attached', async () => {
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    const config = { get: (key: string) => (key === 'MAIL_FROM' ? 'compras@rodalaser.test' : 'smtp://localhost') } as unknown as ConfigService<never, true>;
    const payload = { email: 'ventas@andina.test', number: 'OC-0034', company: 'RODALASER', supplier: 'Distribuidora <Andina>', pdfBase64: Buffer.from('%PDF-1.4').toString('base64') };
    await systemOnly(config).process({ name: 'purchase-order.email', data: { outboxId: '1', companyId: 'c', payload } } as unknown as Job);

    const sent = sendMail.mock.calls.at(-1)?.[0];
    expect(sent).toMatchObject({ from: 'compras@rodalaser.test', to: 'ventas@andina.test', subject: 'Orden de compra OC-0034 · RODALASER' });
    expect(sent.html).toContain('Distribuidora &lt;Andina&gt;');
    expect(sent.attachments).toHaveLength(1);
    expect(sent.attachments[0]).toMatchObject({ filename: 'orden-de-compra-OC-0034.pdf', contentType: 'application/pdf' });
    expect(sent.attachments[0].content.toString()).toBe('%PDF-1.4');
  });
});

describe('MailProcessor · store.contact-message (HU-WEB-15)', () => {
  const sendMail = jest.fn().mockResolvedValue({});
  const config = { get: (key: string) => (key === 'MAIL_FROM' ? 'web@rodalaser.test' : 'smtp://localhost') } as unknown as ConfigService<never, true>;
  const run = async (email: string) => {
    sendMail.mockClear();
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    const payload = { messageId: 'm1', email, name: 'Ana <x>', replyEmail: 'ana@demo.test', phone: '', message: 'Hola\n<b>6205</b>' };
    await systemOnly(config).process({ name: 'store.contact-message', data: { outboxId: '1', companyId: 'c', payload } } as unknown as Job);
  };

  it('mails the message to the company, escaped', async () => {
    await run('ventas@demo.test');
    const sent = sendMail.mock.calls[0][0];
    expect(sent).toMatchObject({ to: 'ventas@demo.test', subject: 'Mensaje desde la web: Ana <x>' });
    expect(sent.html).toContain('Ana &lt;x&gt;');
    expect(sent.html).toContain('Hola<br>&lt;b&gt;6205&lt;/b&gt;');
  });

  it('sends nothing when the company has no e-mail', async () => {
    await run('');
    expect(sendMail).not.toHaveBeenCalled();
  });
});
