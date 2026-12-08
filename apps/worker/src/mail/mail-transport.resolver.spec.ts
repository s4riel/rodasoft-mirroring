import type { ConfigService } from '@nestjs/config';
import type { MailSettings } from '@prisma/client';
import { createCipheriv, randomBytes } from 'node:crypto';
import * as nodemailer from 'nodemailer';
import { lookup } from 'node:dns/promises';
import type { PrismaService } from '../common/prisma.service';
import { MailTransportResolver } from './mail-transport.resolver';

jest.mock('nodemailer');
jest.mock('node:dns/promises', () => ({ lookup: jest.fn() }));

const KEY = Buffer.alloc(32, 9).toString('base64');
/** Seals a value the way the API's SecretsService does. */
function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(KEY, 'base64'), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

const config = { get: (key: string) => ({ SMTP_URL: 'smtp://system:1025', MAIL_FROM: 'Sistema <sistema@rodalaser.test>', SECRETS_KEY: KEY })[key] } as unknown as ConfigService<never, true>;

const SEALED_PASSWORD = seal('s3cret');
const row = (over: Partial<MailSettings> = {}): MailSettings => ({
  companyId: 'c1',
  enabled: true,
  provider: 'SMTP',
  fromName: 'Rodalaser',
  fromEmail: 'ventas@rodalaser.test',
  replyTo: null,
  smtpHost: 'smtp.company.test',
  smtpPort: 587,
  smtpSecure: false,
  smtpUser: 'user',
  smtpPasswordEncrypted: SEALED_PASSWORD,
  apiKeyEncrypted: null,
  lastTestAt: null,
  lastTestStatus: null,
  lastTestError: null,
  lastTestTo: null,
  lastDeliveryAt: null,
  lastDeliveryStatus: null,
  lastDeliveryError: null,
  updatedById: null,
  updatedAt: new Date(),
  ...over,
});

describe('MailTransportResolver (HU-CFG-05)', () => {
  const sendMail = jest.fn().mockResolvedValue({});
  const findUnique = jest.fn();
  const prisma = { mailSettings: { findUnique } } as unknown as PrismaService;
  const message = { to: 'ana@demo.test', subject: 'Hola', html: '<p>x</p>' };

  beforeEach(() => {
    jest.clearAllMocks();
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail });
    findUnique.mockResolvedValue(null);
  });

  it('sends with the system variables when the company has no configuration', async () => {
    const channel = await new MailTransportResolver(prisma, config).resolve('c1');
    expect(channel.companyId).toBeNull();
    await channel.send(message);
    expect(nodemailer.createTransport).toHaveBeenCalledWith('smtp://system:1025');
    expect(sendMail).toHaveBeenCalledWith({ from: 'Sistema <sistema@rodalaser.test>', ...message });
  });

  it('uses the system variables without even reading the database when there is no company (password reset)', async () => {
    const channel = await new MailTransportResolver(prisma, config).resolve(null);
    expect(channel.companyId).toBeNull();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('falls back to the system variables when the configuration is switched off', async () => {
    findUnique.mockResolvedValue(row({ enabled: false }));
    expect((await new MailTransportResolver(prisma, config).resolve('c1')).companyId).toBeNull();
  });

  it('builds the own SMTP transport with the decrypted password and the company sender', async () => {
    findUnique.mockResolvedValue(row({ replyTo: 'soporte@rodalaser.test' }));
    const channel = await new MailTransportResolver(prisma, config).resolve('c1');
    expect(channel.companyId).toBe('c1');
    expect(nodemailer.createTransport).toHaveBeenLastCalledWith(expect.objectContaining({ host: 'smtp.company.test', port: 587, secure: false, auth: { user: 'user', pass: 's3cret' } }));
    await channel.send(message);
    expect(sendMail).toHaveBeenCalledWith({ from: 'Rodalaser <ventas@rodalaser.test>', replyTo: 'soporte@rodalaser.test', ...message });
  });

  it('does not authenticate when the SMTP has no user (Mailpit)', async () => {
    findUnique.mockResolvedValue(row({ smtpUser: null, smtpPasswordEncrypted: null, smtpHost: 'localhost', smtpPort: 1025 }));
    await new MailTransportResolver(prisma, config).resolve('c1');
    expect((nodemailer.createTransport as jest.Mock).mock.lastCall?.[0]).not.toHaveProperty('auth');
  });

  it('keeps the transport of a company until its configuration changes', async () => {
    const resolver = new MailTransportResolver(prisma, config);
    findUnique.mockResolvedValue(row());
    const first = await resolver.resolve('c1');
    const builds = (nodemailer.createTransport as jest.Mock).mock.calls.length;
    // a delivery only touches updatedAt and lastDelivery*: the same transport serves
    findUnique.mockResolvedValue(row({ updatedAt: new Date(Date.now() + 5000), lastDeliveryStatus: 'OK' }));
    expect(await resolver.resolve('c1')).toBe(first);
    expect(nodemailer.createTransport).toHaveBeenCalledTimes(builds);
    findUnique.mockResolvedValue(row({ smtpHost: 'other.company.test' }));
    expect(await resolver.resolve('c1')).not.toBe(first);
    expect(nodemailer.createTransport).toHaveBeenCalledTimes(builds + 1);
  });

  it('each company sends with its own configuration', async () => {
    const resolver = new MailTransportResolver(prisma, config);
    findUnique.mockImplementation(({ where }: { where: { companyId: string } }) => row({ companyId: where.companyId, fromName: where.companyId === 'c1' ? 'Uno' : 'Dos' }));
    await (await resolver.resolve('c1')).send(message);
    await (await resolver.resolve('c2')).send(message);
    expect(sendMail.mock.calls.map((c) => c[0].from)).toEqual(['Uno <ventas@rodalaser.test>', 'Dos <ventas@rodalaser.test>']);
  });

  describe('Resend over HTTP', () => {
    const fetchMock = jest.fn();
    beforeEach(() => {
      fetchMock.mockReset();
      jest.spyOn(globalThis, 'fetch').mockImplementation(fetchMock as never);
      findUnique.mockResolvedValue(row({ provider: 'RESEND', smtpHost: null, smtpPort: null, smtpUser: null, smtpPasswordEncrypted: null, apiKeyEncrypted: seal('re_key'), replyTo: 'soporte@rodalaser.test' }));
    });
    afterEach(() => jest.restoreAllMocks());

    it('posts the e-mail to the Resend API with the decrypted key, the sender and the attachments in base64', async () => {
      fetchMock.mockResolvedValue({ ok: true });
      const channel = await new MailTransportResolver(prisma, config).resolve('c1');
      await channel.send({ ...message, attachments: [{ filename: 'f.pdf', content: Buffer.from('%PDF'), contentType: 'application/pdf' }] });
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.resend.com/emails');
      expect(init.headers.Authorization).toBe('Bearer re_key');
      expect(JSON.parse(init.body)).toEqual({
        from: 'Rodalaser <ventas@rodalaser.test>',
        to: ['ana@demo.test'],
        subject: 'Hola',
        html: '<p>x</p>',
        reply_to: 'soporte@rodalaser.test',
        attachments: [{ filename: 'f.pdf', content: Buffer.from('%PDF').toString('base64') }],
      });
      expect(nodemailer.createTransport).toHaveBeenCalledTimes(1); // only the system one
    });

    it('throws with the message Resend gives when it refuses the e-mail', async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 403, statusText: 'Forbidden', json: async () => ({ message: 'The domain is not verified' }) });
      const channel = await new MailTransportResolver(prisma, config).resolve('c1');
      await expect(channel.send(message)).rejects.toThrow('Resend 403: The domain is not verified');
    });
  });

  describe('outside development (HU-CFG-05)', () => {
    const production = { get: (key: string) => ({ NODE_ENV: 'production', SMTP_URL: 'smtp://system:1025', MAIL_FROM: 'Sistema <sistema@rodalaser.test>', SECRETS_KEY: KEY })[key] } as unknown as ConfigService<never, true>;
    const answers = (...addresses: string[]) => (lookup as unknown as jest.Mock).mockResolvedValue(addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })));

    it.each(['127.0.0.1', '10.0.0.5', '169.254.169.254', '192.168.1.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1'])('refuses a server that resolves to %s', async (address) => {
      findUnique.mockResolvedValue(row({ smtpHost: 'mail.evil.test' }));
      answers(address);
      await expect(new MailTransportResolver(prisma, production).resolve('c1')).rejects.toThrow('MAIL_HOST_NOT_ALLOWED');
    });

    it('refuses a server when any of its addresses is internal', async () => {
      findUnique.mockResolvedValue(row());
      answers('8.8.8.8', '10.0.0.1');
      await expect(new MailTransportResolver(prisma, production).resolve('c1')).rejects.toThrow('MAIL_HOST_NOT_ALLOWED');
    });

    it('connects to the address it checked, keeping the host name for the certificate', async () => {
      findUnique.mockResolvedValue(row());
      answers('93.184.216.34');
      await new MailTransportResolver(prisma, production).resolve('c1');
      expect(nodemailer.createTransport).toHaveBeenLastCalledWith(expect.objectContaining({ host: '93.184.216.34', tls: { servername: 'smtp.company.test' } }));
    });

    it('checks again at every send: a name that starts resolving to a private address is refused', async () => {
      const resolver = new MailTransportResolver(prisma, production);
      findUnique.mockResolvedValue(row());
      answers('93.184.216.34');
      await resolver.resolve('c1');
      answers('127.0.0.1');
      await expect(resolver.resolve('c1')).rejects.toThrow('MAIL_HOST_NOT_ALLOWED');
    });

    it('does not look the host up for Resend, which has a fixed HTTPS endpoint', async () => {
      (lookup as unknown as jest.Mock).mockClear();
      findUnique.mockResolvedValue(row({ provider: 'RESEND', smtpHost: null, smtpPort: null, smtpUser: null, smtpPasswordEncrypted: null, apiKeyEncrypted: seal('re_key') }));
      await new MailTransportResolver(prisma, production).resolve('c1');
      expect(lookup).not.toHaveBeenCalled();
    });

    it('keeps using the host as typed in development and tests (Mailpit on localhost)', async () => {
      findUnique.mockResolvedValue(row({ smtpHost: 'localhost', smtpPort: 1025, smtpUser: null, smtpPasswordEncrypted: null }));
      (lookup as unknown as jest.Mock).mockClear();
      await new MailTransportResolver(prisma, config).resolve('c1');
      expect(lookup).not.toHaveBeenCalled();
      expect(nodemailer.createTransport).toHaveBeenLastCalledWith(expect.objectContaining({ host: 'localhost' }));
    });
  });

  it('resolveOwn answers null when only the system variables apply', async () => {
    const resolver = new MailTransportResolver(prisma, config);
    expect(await resolver.resolveOwn('c1')).toBeNull();
    findUnique.mockResolvedValue(row());
    expect((await resolver.resolveOwn('c1'))?.companyId).toBe('c1');
  });
});
