import { backupHealth, backupsToExpire } from './backups';

const NOW = new Date('2026-12-09T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const daysAgo = (d: number) => hoursAgo(d * 24);

describe('backupHealth (HU-CFG-07)', () => {
  it('is NONE with no successful backup and nothing failed', () => {
    expect(backupHealth(null, null, NOW)).toBe('NONE');
  });

  it('is OK with a successful backup of up to 26 hours', () => {
    expect(backupHealth({ finishedAt: hoursAgo(2) }, { status: 'SUCCEEDED' }, NOW)).toBe('OK');
    expect(backupHealth({ finishedAt: hoursAgo(26) }, { status: 'SUCCEEDED' }, NOW)).toBe('OK');
  });

  it('needs ATTENTION when the last successful backup is older than 26 hours', () => {
    expect(backupHealth({ finishedAt: hoursAgo(26.1) }, { status: 'SUCCEEDED' }, NOW)).toBe('ATTENTION');
  });

  it('needs ATTENTION when the last finished backup failed, even if an older one succeeded recently', () => {
    expect(backupHealth({ finishedAt: hoursAgo(3) }, { status: 'FAILED' }, NOW)).toBe('ATTENTION');
    expect(backupHealth(null, { status: 'FAILED' }, NOW)).toBe('ATTENTION');
  });
});

describe('backupsToExpire (HU-CFG-07)', () => {
  const row = (id: string, status: 'SUCCEEDED' | 'FAILED' | 'RUNNING' | 'EXPIRED', startedAt: Date) => ({ id, status, startedAt });

  it('expires the successful backups older than the retention', () => {
    const rows = [...Array.from({ length: 8 }, (_, i) => row(`new${i}`, 'SUCCEEDED', daysAgo(i))), row('old', 'SUCCEEDED', daysAgo(40))];
    expect(backupsToExpire(rows, NOW, 30).map((r) => r.id)).toEqual(['old']);
  });

  it('always keeps the latest 7 successful ones, however old', () => {
    const rows = Array.from({ length: 10 }, (_, i) => row(`b${i}`, 'SUCCEEDED', daysAgo(40 + i)));
    expect(backupsToExpire(rows, NOW, 30).map((r) => r.id)).toEqual(['b7', 'b8', 'b9']);
    expect(backupsToExpire(rows.slice(0, 7), NOW, 30)).toEqual([]);
  });

  it('ignores failed, running and already expired rows (they do not count towards the 7 either)', () => {
    const rows = [row('f', 'FAILED', daysAgo(50)), row('r', 'RUNNING', daysAgo(50)), row('e', 'EXPIRED', daysAgo(50)), ...Array.from({ length: 7 }, (_, i) => row(`s${i}`, 'SUCCEEDED', daysAgo(40 + i)))];
    expect(backupsToExpire(rows, NOW, 30)).toEqual([]);
  });

  it('does not expire what is inside the retention window', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row(`b${i}`, 'SUCCEEDED', daysAgo(i * 2)));
    expect(backupsToExpire(rows, NOW, 30).map((r) => r.id)).toEqual(['b8', 'b9', 'b10', 'b11'].filter((id) => Number(id.slice(1)) * 2 > 30));
  });

  it('honours a different minimum', () => {
    const rows = Array.from({ length: 5 }, (_, i) => row(`b${i}`, 'SUCCEEDED', daysAgo(40 + i)));
    expect(backupsToExpire(rows, NOW, 30, 2).map((r) => r.id)).toEqual(['b2', 'b3', 'b4']);
  });
});
