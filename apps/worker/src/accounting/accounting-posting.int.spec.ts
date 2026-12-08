/**
 * Integration test of the automatic entries (HU-CON-02) against the real Postgres: a sale becomes one balanced entry, the same event twice or two jobs at once
 * book it once, nothing is booked before the books start, a missing mapping or a closed month parks the event in "En espera", `entry.generate` books it
 * after the cause was fixed, and a cancellation mirrors the sale's entry.
 */
import { cleanup, entriesOf, newSale, nextOutbox, prisma, seed, service } from './accounting-posting.int-fixture';
import { randomUUID } from 'node:crypto';

const event = (saleId: string) => ({ saleId, number: 'V-1', total: '113.00' });

describe('AccountingPostingService (integration, real Postgres)', () => {
  afterAll(cleanup);

  it('books a cash sale as one balanced Ingreso: cash, revenue without VAT, VAT, IT', async () => {
    const s = await seed('sale');
    const sale = await newSale(s, 'V-1');
    const outcome = await service.handle('sale.completed', s.company.id, nextOutbox(), event(sale.id));
    expect(outcome.status).toBe('POSTED');
    const [entry] = await entriesOf(s);
    expect(entry).toMatchObject({ type: 'INCOME', status: 'POSTED', origin: 'AUTOMATIC', number: 1, sourceType: 'SALE', sourceId: sale.id });
    const byRole = (role: string) => entry?.lines.find((line) => line.accountId === s.accounts.get(role));
    expect(byRole('cash.default')?.debit.toFixed(2)).toBe('113.00');
    expect(byRole('sales.revenue')?.credit.toFixed(2)).toBe('98.31');
    expect(byRole('vat.debit')?.credit.toFixed(2)).toBe('14.69');
    expect(byRole('it.expense')?.debit.toFixed(2)).toBe('3.39');
    const debit = entry?.lines.reduce((acc, line) => acc + Number(line.debit), 0);
    const credit = entry?.lines.reduce((acc, line) => acc + Number(line.credit), 0);
    expect(debit?.toFixed(2)).toBe(credit?.toFixed(2));
  });

  it('books the same event once, also when two jobs run at the same time', async () => {
    const s = await seed('idem');
    const sale = await newSale(s, 'V-1');
    const id = nextOutbox();
    const outcomes = await Promise.all([1, 2, 3].map(() => service.handle('sale.completed', s.company.id, id, event(sale.id))));
    expect(outcomes.filter((outcome) => outcome.status === 'POSTED')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'ALREADY_POSTED')).toHaveLength(2);
    expect(await entriesOf(s)).toHaveLength(1);
    expect((await service.handle('sale.completed', s.company.id, id, event(sale.id))).status).toBe('ALREADY_POSTED');
  });

  it('numbers the entries of several sales without gaps', async () => {
    const s = await seed('gapless');
    const sales = await Promise.all(Array.from({ length: 8 }, (_, index) => newSale(s, `V-${index + 1}`)));
    await Promise.all(sales.map((sale) => service.handle('sale.completed', s.company.id, nextOutbox(), event(sale.id))));
    const numbers = (await entriesOf(s)).map((entry) => entry.number).sort((a, b) => (a ?? 0) - (b ?? 0));
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('books nothing before the start date', async () => {
    const future = await seed('future', '2999-01-01');
    const early = await newSale(future, 'V-1');
    expect(await service.handle('sale.completed', future.company.id, nextOutbox(), event(early.id))).toEqual({ status: 'SKIPPED', reason: 'BEFORE_START' });
    expect(await entriesOf(future)).toHaveLength(0);
  });

  it('books nothing and parks nothing for a company that never set up its accounting', async () => {
    const s = await seed('noaccounts', null);
    await prisma.accountMapping.deleteMany({ where: { companyId: s.company.id } });
    await prisma.account.deleteMany({ where: { companyId: s.company.id } });
    const sale = await newSale(s, 'V-1');
    expect(await service.handle('sale.completed', s.company.id, nextOutbox(), event(sale.id))).toEqual({ status: 'SKIPPED', reason: 'NOT_STARTED' });
    expect(await prisma.pendingPosting.count({ where: { companyId: s.company.id } })).toBe(0);
  });

  it('parks the event as OPENING_NOT_POSTED until the opening entry sets the start date, then books it', async () => {
    const s = await seed('opening', null);
    const sale = await newSale(s, 'V-1');
    const id = nextOutbox();
    expect(await service.handle('sale.completed', s.company.id, id, event(sale.id))).toMatchObject({ status: 'PENDING', code: 'OPENING_NOT_POSTED' });
    const waiting = await prisma.pendingPosting.findFirstOrThrow({ where: { companyId: s.company.id, outboxId: id } });
    expect(waiting).toMatchObject({ status: 'WAITING', reasonCode: 'OPENING_NOT_POSTED', sourceNumber: 'V-1', attempts: 1 });
    expect(await entriesOf(s)).toHaveLength(0);

    // the opening entry is posted: the retry (published by the API) books it
    await prisma.companySetting.create({ data: { companyId: s.company.id, key: 'accounting.startDate', value: '2020-01-01' } });
    expect((await service.retry(s.company.id, waiting.id)).status).toBe('POSTED');
    expect(await entriesOf(s)).toHaveLength(1);
    expect(await prisma.pendingPosting.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ status: 'RESOLVED' });
  });

  it('closes the waiting item of a document dated before the start date instead of booking it', async () => {
    const s = await seed('beforeopen', null);
    const sale = await newSale(s, 'V-1');
    const id = nextOutbox();
    await service.handle('sale.completed', s.company.id, id, event(sale.id));
    await prisma.companySetting.create({ data: { companyId: s.company.id, key: 'accounting.startDate', value: '2999-01-01' } });
    const waiting = await prisma.pendingPosting.findFirstOrThrow({ where: { companyId: s.company.id, outboxId: id } });
    expect(await service.retry(s.company.id, waiting.id)).toEqual({ status: 'SKIPPED', reason: 'BEFORE_START' });
    expect(await prisma.pendingPosting.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ status: 'DISMISSED' });
    expect(await entriesOf(s)).toHaveLength(0);
  });

  it('parks the event when a mapping has no account, and entry.generate books it after the mapping is fixed', async () => {
    const s = await seed('mapping');
    await prisma.accountMapping.updateMany({ where: { companyId: s.company.id, role: 'sales.revenue' }, data: { accountId: null } });
    const sale = await newSale(s, 'V-1');
    const id = nextOutbox();
    const outcome = await service.handle('sale.completed', s.company.id, id, event(sale.id));
    expect(outcome).toMatchObject({ status: 'PENDING', code: 'MAPPING_MISSING', detail: 'sales.revenue' });
    const waiting = await prisma.pendingPosting.findFirstOrThrow({ where: { companyId: s.company.id, outboxId: id } });
    expect(waiting).toMatchObject({ status: 'WAITING', reasonCode: 'MAPPING_MISSING', sourceNumber: 'V-1', attempts: 1 });
    expect(await entriesOf(s)).toHaveLength(0);

    // still broken: the attempt is counted, nothing is booked
    await service.retry(s.company.id, waiting.id);
    expect((await prisma.pendingPosting.findUniqueOrThrow({ where: { id: waiting.id } })).attempts).toBe(2);

    await prisma.accountMapping.updateMany({ where: { companyId: s.company.id, role: 'sales.revenue' }, data: { accountId: s.accounts.get('sales.revenue') } });
    const retried = await service.retry(s.company.id, waiting.id);
    expect(retried.status).toBe('POSTED');
    expect(await entriesOf(s)).toHaveLength(1);
    expect(await prisma.pendingPosting.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ status: 'RESOLVED' });
    expect((await service.retry(s.company.id, waiting.id)).status).toBe('SKIPPED');
  });

  it('parks the event of a closed month and books it once the month is reopened', async () => {
    const s = await seed('closed');
    await prisma.accountingPeriod.update({ where: { id: s.period.id }, data: { status: 'CLOSED' } });
    const sale = await newSale(s, 'V-1');
    const id = nextOutbox();
    expect(await service.handle('sale.completed', s.company.id, id, event(sale.id))).toMatchObject({ status: 'PENDING', code: 'ACCOUNTING_PERIOD_CLOSED' });
    await prisma.accountingPeriod.update({ where: { id: s.period.id }, data: { status: 'OPEN' } });
    const waiting = await prisma.pendingPosting.findFirstOrThrow({ where: { companyId: s.company.id, outboxId: id } });
    expect((await service.retry(s.company.id, waiting.id)).status).toBe('POSTED');
  });

  it('parks the event of a closed month with the month it belongs to, so reopening it can republish it (HU-CON-06)', async () => {
    const s = await seed('closed-month');
    await prisma.accountingPeriod.update({ where: { id: s.period.id }, data: { status: 'CLOSED', closedAt: new Date() } });
    const sale = await newSale(s, 'V-1');
    const id = nextOutbox();
    await service.handle('sale.completed', s.company.id, id, event(sale.id));
    const waiting = await prisma.pendingPosting.findFirstOrThrow({ where: { companyId: s.company.id, outboxId: id } });
    expect(waiting).toMatchObject({ status: 'WAITING', reasonCode: 'ACCOUNTING_PERIOD_CLOSED' });
    expect(waiting.sourceDate?.toISOString().slice(0, 7)).toBe(s.period.period);
    // still closed: retrying keeps it waiting and counts the attempt
    expect((await service.retry(s.company.id, waiting.id)).status).toBe('PENDING');
    expect(await entriesOf(s)).toHaveLength(0);
    // reopened: the republished `entry.generate` books it once, and a second delivery does nothing
    await prisma.accountingPeriod.update({ where: { id: s.period.id }, data: { status: 'OPEN', closedAt: null } });
    expect((await service.retry(s.company.id, waiting.id)).status).toBe('POSTED');
    expect((await service.retry(s.company.id, waiting.id)).status).toBe('SKIPPED');
    expect(await entriesOf(s)).toHaveLength(1);
  });

  it('parks an inactive account and a document that is not there', async () => {
    const s = await seed('inactive');
    await prisma.account.update({ where: { id: s.accounts.get('cash.default') as string }, data: { status: 'INACTIVE' } });
    const sale = await newSale(s, 'V-1');
    expect(await service.handle('sale.completed', s.company.id, nextOutbox(), event(sale.id))).toMatchObject({ status: 'PENDING', code: 'ACCOUNT_INACTIVE', detail: '1.1.1.01' });
    expect(await service.handle('sale.completed', s.company.id, nextOutbox(), event(randomUUID()))).toMatchObject({ status: 'PENDING', code: 'SOURCE_NOT_FOUND' });
  });

  it('mirrors the entry of the sale when the cancellation is approved, once', async () => {
    const s = await seed('cancel');
    const sale = await newSale(s, 'V-1');
    await service.handle('sale.completed', s.company.id, nextOutbox(), event(sale.id));
    const id = nextOutbox();
    const first = await service.handle('sales.cancellation.approved', s.company.id, id, { saleId: sale.id, saleNumber: 'V-1' });
    expect(first.status).toBe('POSTED');
    expect((await service.handle('sales.cancellation.approved', s.company.id, id, { saleId: sale.id, saleNumber: 'V-1' })).status).toBe('ALREADY_POSTED');
    const entries = await entriesOf(s);
    expect(entries).toHaveLength(2);
    const mirror = entries.find((entry) => entry.sourceEvent === 'sales.cancellation.approved');
    expect(mirror?.type).toBe('EXPENSE');
    const cash = mirror?.lines.find((line) => line.accountId === s.accounts.get('cash.default'));
    expect(cash?.credit.toFixed(2)).toBe('113.00');
  });

  it('waits for the original entry when the cancellation arrives first', async () => {
    const s = await seed('orphan');
    const sale = await newSale(s, 'V-1');
    expect(await service.handle('sales.cancellation.approved', s.company.id, nextOutbox(), { saleId: sale.id })).toMatchObject({ status: 'PENDING', code: 'ORIGINAL_ENTRY_MISSING' });
  });

  it('ignores events that book nothing', async () => {
    const s = await seed('ignored');
    expect(await service.handle('sales.price.changed', s.company.id, nextOutbox(), {})).toEqual({ status: 'SKIPPED', reason: 'EVENT_NOT_BOOKED' });
  });
});
