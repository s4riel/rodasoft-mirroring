import { isInternalAddress } from './network-address';

describe('isInternalAddress (HU-CFG-05)', () => {
  it.each(['127.0.0.1', '127.1.2.3', '10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.10', '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '255.255.255.255'])('%s is internal', (ip) => {
    expect(isInternalAddress(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '192.167.1.1', '203.0.113.7', '74.125.0.1'])('%s is public', (ip) => {
    expect(isInternalAddress(ip)).toBe(false);
  });

  it.each(['::1', '::', '[::1]', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'fe80::1%eth0', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.1.2.3', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '::127.0.0.1', '0:0:0:0:0:0:0:1'])('%s is internal', (ip) => {
    expect(isInternalAddress(ip)).toBe(true);
  });

  it.each(['2001:4860:4860::8888', '2606:4700:4700::1111', '::ffff:8.8.8.8', '::ffff:808:808'])('%s is public', (ip) => {
    expect(isInternalAddress(ip)).toBe(false);
  });

  it.each(['', 'localhost', 'not-an-ip', '1.2.3', '256.1.1.1', '1::2::3', 'g::1'])('"%s" is not an address and counts as internal', (ip) => {
    expect(isInternalAddress(ip)).toBe(true);
  });
});
