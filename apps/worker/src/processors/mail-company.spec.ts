import type { ConfigService } from '@nestjs/config';
import type { Job } from 'bullmq';
import { jobOptionsFor } from '../common/queues';
import type { PrismaService } from '../common/prisma.service';
import type { MailChannel, MailTransportResolver } from '../mail/mail-transport.resolver';
import { MailProcessor } from './mail.processor';

/** How the processor records what happened to the e-mails of a company with its own configuration (HU-CFG-05). */
describe('MailProcessor · per-company configuration', () => {
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = { mailSettings: { updateMany } } as unknown as PrismaService;
  const send = jest.fn();
  const own: MailChannel = { companyId: 'c1', send };
  const system: MailChannel = { companyId: null, send };
  const resolver = { resolve: jest.fn(), resolveOwn: jest.fn() };
  const processor = () => new MailProcessor({ get: () => 'x' } as unknown as ConfigService<never, true>, resolver as unknown as MailTransportResolver, prisma);
  const job = (name: string, payload: Record<string, string>, companyId: string | null = 'c1') => ({ name, data: { outboxId: '1', companyId, payload } }) as unknown as Job;
  const quote = { email: 'ana@demo.test', number: 'COT-1', company: 'RODALASER', text: 'Hola' };

  beforeEach(() => {
    jest.clearAllMocks();
    send.mockResolvedValue(undefined);
    resolver.resolve.mockResolvedValue(own);
    resolver.resolveOwn.mockResolvedValue(own);
  });

  it('resolves the channel by the company of the job and records the delivery as OK', async () => {
    await processor().process(job('sales.quote-email', quote) as never);
    expect(resolver.resolve).toHaveBeenCalledWith('c1');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'ana@demo.test', subject: 'Cotización COT-1 · RODALASER' }));
    expect(updateMany).toHaveBeenCalledWith({ where: { companyId: 'c1' }, data: expect.objectContaining({ lastDeliveryStatus: 'OK', lastDeliveryError: null }) });
  });

  it('records the failure and rethrows it so BullMQ retries', async () => {
    send.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await expect(processor().process(job('sales.quote-email', quote) as never)).rejects.toThrow('connect ECONNREFUSED');
    expect(updateMany).toHaveBeenCalledWith({ where: { companyId: 'c1' }, data: expect.objectContaining({ lastDeliveryStatus: 'FAILED', lastDeliveryError: 'connect ECONNREFUSED' }) });
  });

  it('writes nothing when the system variables sent the e-mail, and a password reset has no company', async () => {
    resolver.resolve.mockResolvedValue(system);
    await processor().process(job('auth.password-reset', { email: 'a@b.co', name: 'Ana', url: 'http://x' }, null) as never);
    expect(resolver.resolve).toHaveBeenCalledWith(null);
    expect(send).toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('a failure to record the delivery never hides the delivery itself', async () => {
    updateMany.mockRejectedValueOnce(new Error('db down'));
    await expect(processor().process(job('sales.quote-email', quote) as never)).resolves.toBeUndefined();
  });

  describe('settings.mail-test', () => {
    const REQUESTED = '2026-12-07T14:00:00.000Z';
    const test = () => job('settings.mail-test', { to: 'ana@demo.test', requestedAt: REQUESTED });
    const mine = { companyId: 'c1', lastTestAt: new Date(REQUESTED), lastTestStatus: null };

    it('sends the test and records OK in lastTest*', async () => {
      await processor().process(test() as never);
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'ana@demo.test', subject: 'Correo de prueba · Rodasoft' }));
      expect(updateMany).toHaveBeenCalledWith({ where: mine, data: { lastTestStatus: 'OK', lastTestError: null } });
    });

    it('records the error in lastTest* and does not fail the job, so it is not retried', async () => {
      send.mockRejectedValue(new Error('Invalid login: 535 5.7.8 Authentication failed'));
      await expect(processor().process(test() as never)).resolves.toBeUndefined();
      expect(updateMany).toHaveBeenCalledWith({ where: mine, data: { lastTestStatus: 'FAILED', lastTestError: 'Invalid login: 535 5.7.8 Authentication failed' } });
      expect(updateMany).not.toHaveBeenCalledWith({ where: { companyId: 'c1' }, data: expect.objectContaining({ lastDeliveryStatus: expect.anything() }) });
    });

    it('fails the test when the company has no active configuration', async () => {
      resolver.resolveOwn.mockResolvedValue(null);
      await processor().process(test() as never);
      expect(send).not.toHaveBeenCalled();
      expect(updateMany).toHaveBeenCalledWith({ where: mine, data: { lastTestStatus: 'FAILED', lastTestError: 'NO_ACTIVE_CONFIGURATION' } });
    });

    it('records a configuration that cannot be opened as a failed test and a failed delivery', async () => {
      resolver.resolveOwn.mockRejectedValue(new Error('Unsupported state or unable to authenticate data'));
      await expect(processor().process(test() as never)).resolves.toBeUndefined();
      expect(updateMany).toHaveBeenCalledWith({ where: mine, data: { lastTestStatus: 'FAILED', lastTestError: 'Unsupported state or unable to authenticate data' } });
      resolver.resolve.mockRejectedValue(new Error('cannot open'));
      await expect(processor().process(job('sales.quote-email', quote) as never)).rejects.toThrow('cannot open');
      expect(updateMany).toHaveBeenCalledWith({ where: { companyId: 'c1' }, data: expect.objectContaining({ lastDeliveryStatus: 'FAILED', lastDeliveryError: 'cannot open' }) });
    });

    it('is queued with a single attempt, every other e-mail with the usual retries', () => {
      expect(jobOptionsFor('settings.mail-test').attempts).toBe(1);
      expect(jobOptionsFor('sales.quote-email').attempts).toBe(8);
    });
  });
});
