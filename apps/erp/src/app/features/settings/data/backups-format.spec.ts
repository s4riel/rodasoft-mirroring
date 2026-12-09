import { backupFileName, formatBytes, timeAgo } from './backups-format';

describe('backups format (HU-CFG-07)', () => {
  it('writes a size with the right unit', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2,0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5,0 MB');
    expect(formatBytes(3 * 1024 ** 3)).toBe('3,0 GB');
  });

  it('says how long ago', () => {
    const now = new Date('2026-12-09T12:00:00Z').getTime();
    expect(timeAgo('2026-12-09T11:59:40Z', now)).toBe('hace un momento');
    expect(timeAgo('2026-12-09T11:30:00Z', now)).toBe('hace 30 min');
    expect(timeAgo('2026-12-09T09:00:00Z', now)).toBe('hace 3 h');
    expect(timeAgo('2026-12-06T12:00:00Z', now)).toBe('hace 3 días');
    expect(timeAgo(null, now)).toBe('—');
  });

  it('names the saved file with the La Paz clock', () => {
    expect(backupFileName('2026-12-09T07:05:00.000Z')).toBe('rodasoft-20261209-0305.dump');
  });
});
