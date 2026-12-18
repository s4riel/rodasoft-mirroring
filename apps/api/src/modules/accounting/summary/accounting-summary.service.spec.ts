import { Reflector } from '@nestjs/core';
import { BadRequestException } from '@nestjs/common';
import { REQUIRED_PERMISSIONS } from '../../access/require-permissions.decorator';
import { AccountingSummaryController } from './accounting-summary.controller';
import { AccountingSummaryService } from './accounting-summary.service';

const ALL = ['accounting.reports.view', 'accounting.receivables.view', 'purchasing.payables.view', 'invoicing.vat-books.view', 'accounting.taxes.view', 'accounting.entries.view'];

interface Stubs {
  permissions?: string[];
  mappings?: { accountId: string }[];
  statements?: () => Promise<unknown>;
  pending?: () => Promise<unknown>;
  vat?: unknown[];
  closings?: unknown[];
}

function build(stubs: Stubs = {}) {
  const month = new Date().toISOString().slice(0, 7);
  const prisma = {
    tenant: {
      accountMapping: { findMany: async () => stubs.mappings ?? [{ accountId: 'a1' }, { accountId: 'a2' }] },
      journalEntry: { count: async () => 3 },
    },
  };
  const cls = { get: () => 'membership' };
  const membership = { permissions: async () => new Set(stubs.permissions ?? ALL) };
  const balances = { sums: async () => new Map([['a1', { debit: '1000.00', credit: '250.00' }], ['a2', { debit: '50.00', credit: '0.00' }], ['other', { debit: '9999.00', credit: '0.00' }]]) };
  const receivables = { aging: async () => ({ totals: { CURRENT: '500.00', DAYS_1_30: '100.00', DAYS_31_60: '50.00', DAYS_61_90: '0.00', OVER_90: '25.50', total: '675.50' } }) };
  const payables = { list: async () => ({ aging: { total: '300.00' } }) };
  const vatPeriods = { list: async () => ({ items: stubs.vat ?? [{ period: month, fiscalDebit: '130.00', vatCredit: '39.00' }] }) };
  const statements = { incomeStatement: stubs.statements ?? (async () => ({ subtotals: { netResult: { current: '420.00' } } })) };
  const taxes = { pending: async () => [{ form: 'F200', period: month, dueDate: '2027-01-13', state: 'DUE_SOON' }] };
  const pending = { list: stubs.pending ?? (async () => ({ items: [], waiting: 2 })) };
  const closings = { list: async () => ({ items: stubs.closings ?? [{ period: month, status: 'OPEN' }] }) };
  const service = new AccountingSummaryService(prisma as never, cls as never, membership as never, balances as never, receivables as never, payables as never, vatPeriods as never, statements as never, taxes as never, pending as never, closings as never);
  return { service, month };
}

const widget = (summary: Awaited<ReturnType<AccountingSummaryService['summary']>>, key: string) => summary.widgets.find((w) => w.key === key) as Record<string, unknown> | undefined;

describe('AccountingSummaryService (HU-CON-35)', () => {
  it('shows each figure exactly as its owner answers it', async () => {
    const { service } = build();
    const summary = await service.summary();

    expect(widget(summary, 'cash-and-banks')).toMatchObject({ kind: 'kpi', value: '800.00' }); // 1000 − 250 + 50, the other account is not cash
    expect(widget(summary, 'receivables-overdue')).toMatchObject({ value: '175.50' }); // every bucket past due
    expect(widget(summary, 'payables')).toMatchObject({ value: '300.00' });
    expect(widget(summary, 'vat-estimate')).toMatchObject({ value: '91.00' }); // 130 − 39
    expect(widget(summary, 'month-result')).toMatchObject({ value: '420.00' });
    expect(widget(summary, 'pending-postings')).toMatchObject({ kind: 'count', count: 2 });
    expect(widget(summary, 'drafts')).toMatchObject({ count: 3 });
    expect(widget(summary, 'month-close')).toMatchObject({ status: 'OPEN' });
    expect((widget(summary, 'upcoming-taxes') as { items: unknown[] }).items).toHaveLength(1);
  });

  it('leaves out a widget whose source does not exist, instead of inventing it', async () => {
    const { service } = build({ mappings: [], vat: [], closings: [], statements: async () => { throw new BadRequestException({ code: 'STATEMENT_DATE_OUT_OF_BOOKS' }); } });
    const summary = await service.summary();

    for (const key of ['cash-and-banks', 'vat-estimate', 'month-close', 'month-result']) expect(widget(summary, key)).toBeUndefined();
    expect(widget(summary, 'payables')).toBeDefined();
  });

  it('a failing owner turns into an error widget and the others still answer', async () => {
    const { service } = build({ pending: async () => { throw new Error('boom'); } });
    const summary = await service.summary();

    expect(widget(summary, 'pending-postings')).toEqual({ key: 'pending-postings', kind: 'error', label: 'Eventos en espera' });
    expect(widget(summary, 'payables')).toMatchObject({ kind: 'kpi' });
  });

  it('only builds the widgets whose source screen the user may open', async () => {
    const { service } = build({ permissions: ['accounting.reports.view', 'accounting.receivables.view'] });
    const summary = await service.summary();

    expect(summary.widgets.map((w) => w.key).sort()).toEqual(['cash-and-banks', 'month-result', 'receivables-overdue']);
  });

  it('is guarded by accounting.reports.view', () => {
    expect(new Reflector().get(REQUIRED_PERMISSIONS, AccountingSummaryController.prototype.get)).toEqual(['accounting.reports.view']);
  });
});
