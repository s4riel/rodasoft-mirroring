import { isMailHostAllowed } from './mail-host-guard';

describe('isMailHostAllowed (HU-CFG-05)', () => {
  const original = process.env['NODE_ENV'];
  afterEach(() => {
    process.env['NODE_ENV'] = original;
  });
  const answers = (...addresses: string[]) => jest.fn().mockResolvedValue(addresses.map((address) => ({ address })));

  it.each(['development', 'test'])('lets an internal host through in %s (Mailpit on localhost)', async (env) => {
    process.env['NODE_ENV'] = env;
    const resolve = answers('127.0.0.1');
    expect(await isMailHostAllowed('localhost', resolve)).toBe(true);
    expect(resolve).not.toHaveBeenCalled();
  });

  describe('in production', () => {
    beforeEach(() => {
      process.env['NODE_ENV'] = 'production';
    });

    it.each([['127.0.0.1'], ['10.0.0.8'], ['169.254.169.254'], ['192.168.0.5'], ['0.0.0.0'], ['::1'], ['fe80::1'], ['fd00::5'], ['::ffff:127.0.0.1']])('refuses a host that resolves to %s', async (address) => {
      expect(await isMailHostAllowed('mail.evil.test', answers(address))).toBe(false);
    });

    it('refuses a host when any of its addresses is internal', async () => {
      expect(await isMailHostAllowed('mail.evil.test', answers('8.8.8.8', '10.0.0.1'))).toBe(false);
    });

    it('accepts a host that only resolves to public addresses', async () => {
      expect(await isMailHostAllowed('smtp.gmail.com', answers('142.250.0.1', '2607:f8b0::1'))).toBe(true);
    });

    it('lets a name that does not resolve through (the worker checks again)', async () => {
      expect(await isMailHostAllowed('nowhere.test', jest.fn().mockRejectedValue(new Error('ENOTFOUND')))).toBe(true);
    });
  });
});
