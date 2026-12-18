import { Logger } from '@nestjs/common';
import type { PendingTask } from '@rodasoft/domain';
import { DashboardProviderRegistry } from './dashboard-registry';
import { DashboardService } from './dashboard.service';
import type { DashboardProvider } from './dashboard.types';

const task = (key: string, count: number, severity: PendingTask['severity'] = 'info'): PendingTask => ({ key, label: key, count, severity, href: `/${key}` });

function build(providers: DashboardProvider[], timeoutMs = 50) {
  const registry = new DashboardProviderRegistry();
  providers.forEach((p) => registry.register(p));
  const membership = { permissions: async () => new Set(['reports.sales.view']), operableBranchIds: async () => null };
  const prisma = { tenant: { branch: { findFirst: async () => ({ id: 'b' }) } } };
  const cls = { get: (key: string) => (key === 'membershipId' ? 'm1' : key === 'userId' ? 'u1' : null) };
  return new DashboardService(registry, prisma as never, membership as never, cls as never, { home: timeoutMs, tasks: timeoutMs });
}

describe('DashboardService', () => {
  let error: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => error.mockRestore());

  it('skips a provider that throws, logs its key and answers with the others', async () => {
    const service = build([
      { key: 'good', tasks: async () => [task('a', 2)] },
      {
        key: 'broken',
        tasks: async () => {
          throw new Error('boom');
        },
      },
    ]);
    const result = await service.tasks();
    expect(result.tasks.map((t) => t.key)).toEqual(['a']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('broken'), expect.any(String));
  });

  it('gives up on a provider that takes longer than the timeout', async () => {
    const slow = new Promise<PendingTask[]>((resolve) => setTimeout(() => resolve([task('late', 9)]), 500));
    const service = build([{ key: 'fast', tasks: async () => [task('a', 1)] }, { key: 'slow', tasks: () => slow }], 20);
    const started = Date.now();
    const result = await service.tasks();
    expect(Date.now() - started).toBeLessThan(400);
    expect(result.tasks.map((t) => t.key)).toEqual(['a']);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('slow'), expect.any(String));
  });

  it('gives the tasks a longer timeout than the Home widgets', async () => {
    const delayed = <T>(value: T, ms: number) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
    const registry = new DashboardProviderRegistry();
    registry.register({ key: 'slow', widgets: () => delayed([{ key: 'w', kind: 'kpi' as const, label: 'W', href: '/' }], 80), tasks: () => delayed([task('t', 1)], 80) });
    const membership = { permissions: async () => new Set<string>(), operableBranchIds: async () => null };
    const cls = { get: () => null };
    const service = new DashboardService(registry, {} as never, membership as never, cls as never, { home: 30, tasks: 300 });
    expect((await service.home()).widgets).toEqual([]);
    expect((await service.tasks()).tasks.map((t) => t.key)).toEqual(['t']);
  });

  it('orders the tasks, drops the empty ones and totals the counts', async () => {
    const service = build([{ key: 'p', tasks: async () => [task('info', 5), task('empty', 0, 'danger'), task('danger', 1, 'danger'), task('warn', 2, 'warning')] }]);
    const result = await service.tasks();
    expect(result.tasks.map((t) => t.key)).toEqual(['danger', 'warn', 'info']);
    expect(result.total).toBe(8);
  });

  it('asks only for what a provider offers: a provider with no widgets adds none', async () => {
    const service = build([{ key: 'tasks-only', tasks: async () => [task('a', 1)] }, { key: 'widgets', widgets: async () => [{ key: 'w', kind: 'kpi', label: 'W', value: '1', href: '/w' }] }]);
    expect((await service.home()).widgets.map((w) => w.key)).toEqual(['w']);
  });

  it('refuses a registered key twice', () => {
    const registry = new DashboardProviderRegistry();
    registry.register({ key: 'x' });
    expect(() => registry.register({ key: 'x' })).toThrow(/twice/);
  });
});
