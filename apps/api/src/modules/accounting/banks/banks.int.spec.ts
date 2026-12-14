/**
 * Integration test of banks (HU-CON-16, 17) against the real Postgres: bank accounts and the uniqueness of POS methods, deposits (from "Caja general" and from
 * an open shift), transfers, ITF, cancelling, the tagging of the book lines by the worker, the book movements with a running balance, the statement import with
 * duplicates and an unbalanced file, the manual voucher line tag, tenant isolation.
 */
import { Decimal, laPazToday, type StatementTemplate } from '@rodasoft/domain';
// eslint-disable-next-line @nx/enforce-module-boundaries -- this integration test drives the worker's posting service to prove the lines are tagged
import { AccountingPostingService } from '../../../../../worker/src/accounting/accounting-posting.service';
import { loadShiftCash } from '../../sales/cash/cash-ledger';
import { createAccountingFixture } from '../accounting.int-fixture';
import { codeOf } from '../../sales/pos/pos.int-fixture';

const fx = createAccountingFixture('bank');
const { state } = fx;
const today = () => laPazToday(new Date());
const monthDay = (d: string) => `${today().slice(0, 7)}-${d}`;

const TEMPLATE: StatementTemplate = { headerRows: 1, dateColumn: 1, dateFormat: 'DMY', descriptionColumn: 2, referenceColumn: 3, amountMode: 'SIGNED', amountColumn: 4, debitColumn: null, creditColumn: null, balanceColumn: null };
const csv = (rows: string[]) => ({ buffer: Buffer.from(['Fecha;Detalle;Ref;Monto', ...rows].join('\n'), 'utf8'), size: 1000, originalname: 'extracto.csv' });
const account = (name: string, extra: Partial<{ currency: 'BOB' | 'USD'; posMethods: ('QR' | 'CARD' | 'TRANSFER')[] }> = {}) => ({ name, bankName: 'Banco Unión', accountNumber: `10${Math.random().toString().slice(2, 8)}`, currency: extra.currency ?? 'BOB', posMethods: extra.posMethods ?? [] });

describe('Banks (integration, real Postgres)', () => {
  const worker = new AccountingPostingService(state.base as never);
  let shift: Awaited<ReturnType<typeof fx.newShift>>;

  beforeAll(async () => {
    await fx.setup();
    fx.useCompany(state.companyId);
    shift = await fx.newShift('banker');
  }, 60_000);
  afterAll(() => fx.teardown(), 60_000);
  beforeEach(async () => {
    fx.useCompany(state.companyId);
    await fx.provision();
    await fx.setSetting('accounting.startDate', '2020-01-01');
  }, 60_000);
  afterEach(async () => {
    await fx.clean();
    await state.base.cashMovement.deleteMany({ where: { companyId: state.companyId } });
    await state.base.outboxEvent.deleteMany({ where: { companyId: state.companyId } });
    await state.base.cashShift.updateMany({ where: { id: shift.shiftId }, data: { status: 'OPEN', closedAt: null } });
  }, 60_000);

  const banking = () => fx.accounting(state.cashier);
  const banker = () => fx.accounting(shift.caller);

  async function post(event: string, payload: Record<string, unknown>) {
    const outcome = await worker.handle(event, state.companyId, null, payload);
    expect({ event, status: outcome.status, why: 'code' in outcome ? `${outcome.code} ${outcome.detail ?? ''}` : '' }).toEqual({ event, status: expect.stringMatching(/^(POSTED|ALREADY_POSTED)$/), why: '' });
    return outcome;
  }

  const registered = async (movementId: string, number = 'x') => post('bank-movement.registered', { movementId, number });

  describe('bank accounts', () => {
    it('creates an account mapped to the ledger account of its currency, lists it and keeps the book balance at zero', async () => {
      const created = await banking().bankAccounts.create(account('BNB Bs'));
      expect(created).toMatchObject({ currency: 'BOB', status: 'ACTIVE', bookBalance: '0.00', lastReconciledPeriod: null, hasTemplate: false });
      expect(created.ledgerAccount?.code).toBe('1.1.1.03');
      const list = await banking().bankAccounts.list();
      expect(list.items.map((row) => row.id)).toContain(created.id);
      expect(list.ledgerOptions.length).toBeGreaterThan(0);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.bank-account.create', entityId: created.id } })).toBe(1);
    });

    it('a POS method belongs to one account at most; deactivating frees it', async () => {
      const first = await banking().bankAccounts.create(account('Cuenta QR', { posMethods: ['QR', 'CARD'] }));
      expect(await codeOf(banking().bankAccounts.create(account('Otra', { posMethods: ['QR'] })))).toBe('POS_METHOD_TAKEN');
      const second = await banking().bankAccounts.create(account('Transferencias', { posMethods: ['TRANSFER'] }));
      expect(await codeOf(banking().bankAccounts.update(second.id, { ...account('Transferencias', { posMethods: ['TRANSFER', 'CARD'] }), expectedUpdatedAt: second.updatedAt }))).toBe('POS_METHOD_TAKEN');
      const off = await banking().bankAccounts.setStatus(first.id, 'INACTIVE');
      expect(off).toMatchObject({ status: 'INACTIVE', posMethods: [] });
      const moved = await banking().bankAccounts.update(second.id, { ...account('Transferencias', { posMethods: ['TRANSFER', 'CARD'] }), expectedUpdatedAt: second.updatedAt });
      expect(moved.posMethods.sort()).toEqual(['CARD', 'TRANSFER']);
    });

    it('two concurrent creations of the same POS method give one winner', async () => {
      const results = await Promise.allSettled([banking().bankAccounts.create(account('A', { posMethods: ['QR'] })), banking().bankAccounts.create(account('B', { posMethods: ['QR'] }))]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    });

    it('an edit needs the version that was read and refuses a stale one', async () => {
      const created = await banking().bankAccounts.create(account('BNB'));
      expect(await codeOf(banking().bankAccounts.update(created.id, account('BNB 2')))).toBe('EXPECTED_UPDATED_AT_REQUIRED');
      await banking().bankAccounts.update(created.id, { ...account('BNB 2'), expectedUpdatedAt: created.updatedAt });
      expect(await codeOf(banking().bankAccounts.update(created.id, { ...account('BNB 3'), expectedUpdatedAt: created.updatedAt }))).toBe('STALE_UPDATE');
    });

    it('refuses a ledger account that does not accept entries', async () => {
      const group = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '1.1.1' } });
      expect(await codeOf(banking().bankAccounts.create({ ...account('X'), ledgerAccountId: group.id }))).toBe('MAPPING_ACCOUNT_NOT_POSTABLE');
    });

    it('isolates tenants', async () => {
      const mine = await banking().bankAccounts.create(account('Mía'));
      fx.useCompany(state.otherCompanyId);
      const other = fx.accounting(state.cashier, state.otherCompanyId);
      expect(await codeOf(other.bankAccounts.detail(mine.id))).toBe('BANK_ACCOUNT_NOT_FOUND');
      expect((await other.bankAccounts.list()).items.map((row) => row.id)).not.toContain(mine.id);
      fx.useCompany(state.companyId);
    });
  });

  describe('bank movements', () => {
    it('a deposit from "Caja general" is booked by the worker with the bank line tagged, and moves the book balance', async () => {
      const bank = await banking().bankAccounts.create(account('BNB'));
      const movement = await banking().bankMovements.create({ type: 'DEPOSIT', bankAccountId: bank.id, date: today(), amount: '500.00', gloss: 'Depósito de ventas' });
      expect(movement).toMatchObject({ status: 'REGISTERED', amount: '500.00', currency: 'BOB' });
      expect(movement.number).toMatch(/^MB-\d{4}$/);
      const event = await state.base.outboxEvent.findFirstOrThrow({ where: { companyId: state.companyId, type: 'bank-movement.registered' } });
      expect((event.payload as { movementId: string }).movementId).toBe(movement.id);
      await registered(movement.id, movement.number);
      const entry = await state.base.journalEntry.findFirstOrThrow({ where: { companyId: state.companyId, sourceType: 'BANK_MOVEMENT', sourceId: movement.id }, include: { lines: { include: { account: true } } } });
      // cash to bank moves money between money accounts: a transfer voucher
      expect(entry.type).toBe('TRANSFER');
      const bankLine = entry.lines.find((line) => line.account.code === '1.1.1.03');
      expect(bankLine).toMatchObject({ bankAccountId: bank.id });
      expect(bankLine?.debit.toFixed(2)).toBe('500.00');
      expect(entry.lines.find((line) => line.account.code === '1.1.1.01')?.credit.toFixed(2)).toBe('500.00');
      expect((await banking().bankAccounts.detail(bank.id)).bookBalance).toBe('500.00');
    });

    it('a deposit from the open shift takes the cash out of the register and the worker does not book that cash movement apart', async () => {
      const bank = await banking().bankAccounts.create(account('BNB'));
      const before = await loadShiftCash(state.base.tenant as never, shift.shiftId, '100.00');
      const movement = await banker().bankMovements.create({ type: 'DEPOSIT', bankAccountId: bank.id, date: today(), amount: '30.00', gloss: 'Depósito', fromCashShift: true });
      expect(movement.shift).toMatchObject({ id: shift.shiftId });
      const after = await loadShiftCash(state.base.tenant as never, shift.shiftId, '100.00');
      expect(Decimal.of(before.expected).sub(Decimal.of(after.expected)).toString()).toBe('30.00');
      const cash = await state.base.cashMovement.findFirstOrThrow({ where: { companyId: state.companyId, refType: 'BANK_DEPOSIT', refId: movement.id } });
      expect(cash).toMatchObject({ type: 'EXPENSE', shiftId: shift.shiftId });
      expect(await worker.handle('sales.cash-movement.created', state.companyId, null, { movementId: cash.id })).toEqual({ status: 'SKIPPED', reason: 'BOOKED_BY_BANKS' });
      await registered(movement.id);
      const entry = await state.base.journalEntry.findFirstOrThrow({ where: { companyId: state.companyId, sourceType: 'BANK_MOVEMENT', sourceId: movement.id }, include: { lines: { include: { account: true } } } });
      expect(entry.lines.map((line) => line.account.code).sort()).toEqual(['1.1.1.01', '1.1.1.03']);
    });

    it('a deposit from the shift needs the user to have one open', async () => {
      const bank = await banking().bankAccounts.create(account('BNB'));
      const nobody = fx.accounting(await fx.newMember('no-shift', state.companyId));
      expect(await codeOf(nobody.bankMovements.create({ type: 'DEPOSIT', bankAccountId: bank.id, date: today(), amount: '30.00', gloss: 'x', fromCashShift: true }))).toBe('CASH_SHIFT_REQUIRED');
    });

    it('a withdrawal from the shift brings cash in', async () => {
      const bank = await banking().bankAccounts.create(account('BNB'));
      const movement = await banker().bankMovements.create({ type: 'WITHDRAWAL', bankAccountId: bank.id, date: today(), amount: '20.00', gloss: 'Retiro', fromCashShift: true });
      expect(await state.base.cashMovement.findFirstOrThrow({ where: { refType: 'BANK_WITHDRAWAL', refId: movement.id } })).toMatchObject({ type: 'INCOME' });
    });

    it('a transfer between a Bs and a USD account needs a rate and converts', async () => {
      const bob = await banking().bankAccounts.create(account('Bs'));
      const usd = await banking().bankAccounts.create(account('USD', { currency: 'USD' }));
      expect(await codeOf(banking().bankMovements.create({ type: 'TRANSFER', bankAccountId: bob.id, counterBankAccountId: usd.id, date: today(), amount: '696.00', gloss: 'x' }))).toBe('EXCHANGE_RATE_REQUIRED');
      const moved = await banking().bankMovements.create({ type: 'TRANSFER', bankAccountId: bob.id, counterBankAccountId: usd.id, date: today(), amount: '696.00', exchangeRate: '6.9600', gloss: 'Compra de dólares' });
      expect(moved).toMatchObject({ counterAmount: '100.00', exchangeRate: '6.9600' });
      await registered(moved.id);
      const lines = await state.base.journalLine.findMany({ where: { companyId: state.companyId, entry: { sourceId: moved.id } }, include: { account: true } });
      const usdLine = lines.find((line) => line.bankAccountId === usd.id);
      expect(usdLine).toMatchObject({ currency: 'USD' });
      expect(usdLine?.foreignAmount?.toFixed(2)).toBe('100.00');
      expect(lines.find((line) => line.bankAccountId === bob.id)?.credit.toFixed(2)).toBe('696.00');
      const balances = await banking().bankAccounts.list();
      expect(balances.items.find((row) => row.id === usd.id)?.bookBalance).toBe('100.00');
      expect(balances.items.find((row) => row.id === bob.id)?.bookBalance).toBe('-696.00');
    });

    it('refuses a transfer to the same account, a missing counter and a USD movement without rate', async () => {
      const bob = await banking().bankAccounts.create(account('Bs'));
      const usd = await banking().bankAccounts.create(account('USD', { currency: 'USD' }));
      expect(await codeOf(banking().bankMovements.create({ type: 'TRANSFER', bankAccountId: bob.id, counterBankAccountId: bob.id, date: today(), amount: '1.00', gloss: 'x' }))).toBe('TRANSFER_SAME_ACCOUNT');
      expect(await codeOf(banking().bankMovements.create({ type: 'TRANSFER', bankAccountId: bob.id, date: today(), amount: '1.00', gloss: 'x' }))).toBe('COUNTER_REQUIRED');
      expect(await codeOf(banking().bankMovements.create({ type: 'ITF', bankAccountId: usd.id, date: today(), amount: '1.00', gloss: 'x' }))).toBe('EXCHANGE_RATE_REQUIRED');
      expect(await codeOf(banking().bankMovements.create({ type: 'CHARGE', bankAccountId: bob.id, date: '2999-01-01', amount: '1.00', gloss: 'x' }))).toBe('DATE_INVALID');
    });

    it('a USD movement can register the suggested ITF as a second movement in the same transaction', async () => {
      const usd = await banking().bankAccounts.create(account('USD', { currency: 'USD' }));
      const moved = await banking().bankMovements.create({ type: 'DEPOSIT', bankAccountId: usd.id, date: today(), amount: '1000.00', exchangeRate: '6.9600', gloss: 'Depósito en dólares', withItf: true });
      const rows = (await banking().bankMovements.list({})).rows.filter((row) => row.bankAccount.id === usd.id);
      expect(rows.map((row) => row.type).sort()).toEqual(['DEPOSIT', 'ITF']);
      const itf = rows.find((row) => row.type === 'ITF');
      expect(itf).toMatchObject({ amount: '3.00', reference: moved.number });
      // both are booked by the worker through their own outbox event
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'bank-movement.registered' } })).toBe(2);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.bank-movement.register', entityId: { in: rows.map((row) => row.id) } } })).toBe(2);
    });

    it('refuses the ITF on a Bs account or on a charge, and then writes neither movement', async () => {
      const bob = await banking().bankAccounts.create(account('Bs'));
      const usd = await banking().bankAccounts.create(account('USD', { currency: 'USD' }));
      expect(await codeOf(banking().bankMovements.create({ type: 'DEPOSIT', bankAccountId: bob.id, date: today(), amount: '100.00', gloss: 'x', withItf: true }))).toBe('ITF_NOT_APPLICABLE');
      expect(await codeOf(banking().bankMovements.create({ type: 'CHARGE', bankAccountId: usd.id, date: today(), amount: '10.00', exchangeRate: '6.9600', gloss: 'x', withItf: true }))).toBe('ITF_NOT_APPLICABLE');
      expect((await banking().bankMovements.list({})).rows).toHaveLength(0);
    });

    it('charge, ITF and interest book against their roles with the bank line tagged', async () => {
      const bank = await banking().bankAccounts.create(account('BNB'));
      for (const [type, code] of [['CHARGE', '5.4.1.01'], ['ITF', '5.4.1.02'], ['INTEREST', '4.3.2.01']] as const) {
        const movement = await banking().bankMovements.create({ type, bankAccountId: bank.id, date: today(), amount: '5.00', gloss: type });
        await registered(movement.id);
        const lines = await state.base.journalLine.findMany({ where: { companyId: state.companyId, entry: { sourceId: movement.id } }, include: { account: true } });
        expect(lines.map((line) => line.account.code).sort()).toEqual([code, '1.1.1.03'].sort());
        expect(lines.filter((line) => line.bankAccountId === bank.id)).toHaveLength(1);
      }
      expect((await banking().bankAccounts.detail(bank.id)).bookBalance).toBe('-5.00');
    });

    it('cancelling mirrors the entry, brings the cash back and cannot happen twice', async () => {
      const bank = await banking().bankAccounts.create(account('BNB'));
      const movement = await banker().bankMovements.create({ type: 'DEPOSIT', bankAccountId: bank.id, date: today(), amount: '30.00', gloss: 'Depósito', fromCashShift: true });
      await registered(movement.id);
      expect(await codeOf(banker().bankMovements.cancel(movement.id, { reason: 'corto', expectedUpdatedAt: movement.updatedAt }))).toBe('CANCEL_REASON_REQUIRED');
      const cancelled = await banker().bankMovements.cancel(movement.id, { reason: 'Se depositó dos veces', expectedUpdatedAt: movement.updatedAt });
      expect(cancelled).toMatchObject({ status: 'CANCELLED', canCancel: false });
      expect(await state.base.cashMovement.findFirstOrThrow({ where: { refType: 'BANK_DEPOSIT_CANCEL', refId: movement.id } })).toMatchObject({ type: 'INCOME' });
      await post('bank-movement.cancelled', { movementId: movement.id });
      expect((await banking().bankAccounts.detail(bank.id)).bookBalance).toBe('0.00');
      expect(await codeOf(banker().bankMovements.cancel(movement.id, { reason: 'Se depositó dos veces', expectedUpdatedAt: cancelled.updatedAt }))).toBe('BANK_MOVEMENT_ALREADY_CANCELLED');
    });

    it('lists the book movements of an account with a running balance', async () => {
      const bank = await banking().bankAccounts.create(account('BNB'));
      const deposit = await banking().bankMovements.create({ type: 'DEPOSIT', bankAccountId: bank.id, date: today(), amount: '100.00', gloss: 'Dep' });
      const charge = await banking().bankMovements.create({ type: 'CHARGE', bankAccountId: bank.id, date: today(), amount: '4.00', gloss: 'Com' });
      await registered(deposit.id);
      await registered(charge.id);
      const book = await banking().bankAccounts.ledger(bank.id);
      expect(book.rows.map((row) => [row.debit, row.credit, row.balance])).toEqual([
        ['100.00', '0.00', '100.00'],
        ['0.00', '4.00', '96.00'],
      ]);
      expect(book).toMatchObject({ openingBalance: '0.00', closingBalance: '96.00' });
      expect((await banking().bankMovements.list({ bankAccountId: bank.id })).rows).toHaveLength(2);
    });
  });

  describe('statement import', () => {
    async function setup() {
      const bank = await banking().bankAccounts.create(account('BNB'));
      await banking().bankAccounts.setTemplate(bank.id, TEMPLATE);
      return bank;
    }
    const lines = [`${monthDay('02')};Depósito;D1;500,00`, `${monthDay('03')};Comisión;;-12,50`];

    it('previews with the saved mapping, flags nothing as duplicate the first time and suggests no balance without a balance column', async () => {
      const bank = await setup();
      const preview = await banking().bankStatements.preview(csv(lines), { bankAccountId: bank.id });
      expect(preview).toMatchObject({ newCount: 2, duplicateCount: 0, openingLocked: false, openingBalance: null, errors: [] });
      expect(preview.lines.map((line) => line.amount)).toEqual(['500.00', '-12.50']);
      expect(preview.periods).toEqual([today().slice(0, 7)]);
    });

    it('asks for the mapping when the account has none and reports bad rows', async () => {
      const bank = await banking().bankAccounts.create(account('Sin plantilla'));
      expect((await banking().bankStatements.preview(csv(lines), { bankAccountId: bank.id })).template).toBeNull();
      expect(await codeOf(banking().bankStatements.commit(csv(lines), { bankAccountId: bank.id, openingBalance: '0.00', closingBalance: '487.50' }))).toBe('TEMPLATE_REQUIRED');
      await banking().bankAccounts.setTemplate(bank.id, TEMPLATE);
      const bad = await banking().bankStatements.preview(csv([...lines, 'xx;Mala;;1,00']), { bankAccountId: bank.id });
      expect(bad.errors).toEqual([{ row: 4, code: 'DATE_INVALID' }]);
      expect(await codeOf(banking().bankStatements.commit(csv([...lines, 'xx;Mala;;1,00']), { bankAccountId: bank.id, openingBalance: '0.00', closingBalance: '487.50' }))).toBe('STATEMENT_ROWS_INVALID');
    });

    it('imports once; the same file again is all duplicates; the next statement opens where the previous closed', async () => {
      const bank = await setup();
      const statement = await banking().bankStatements.commit(csv(lines), { bankAccountId: bank.id, openingBalance: '1000.00', closingBalance: '1487.50' });
      expect(statement).toMatchObject({ lineCount: 2, openingBalance: '1000.00', closingBalance: '1487.50', period: today().slice(0, 7) });
      const again = await banking().bankStatements.preview(csv(lines), { bankAccountId: bank.id });
      expect(again).toMatchObject({ newCount: 0, duplicateCount: 2, openingBalance: '1487.50', openingLocked: true });
      expect(await codeOf(banking().bankStatements.commit(csv(lines), { bankAccountId: bank.id, closingBalance: '1487.50' }))).toBe('STATEMENT_NOTHING_NEW');
      // a later file: only the new line counts, opening is the previous closing and cannot be changed
      const more = [...lines, `${monthDay('04')};Abono;A9;100,00`];
      expect(await codeOf(banking().bankStatements.commit(csv(more), { bankAccountId: bank.id, openingBalance: '5.00', closingBalance: '1587.50' }))).toBe('STATEMENT_OPENING_MISMATCH');
      const second = await banking().bankStatements.commit(csv(more), { bankAccountId: bank.id, closingBalance: '1587.50' });
      expect(second).toMatchObject({ lineCount: 1, openingBalance: '1487.50' });
      expect((await banking().bankStatements.list(bank.id)).rows).toHaveLength(2);
    });

    it('identical lines of one file are kept (occurrence number) and a repeated import skips them all', async () => {
      const bank = await setup();
      const twins = [`${monthDay('02')};Cobro QR;Q1;10,00`, `${monthDay('02')};Cobro QR;Q1;10,00`];
      const statement = await banking().bankStatements.commit(csv(twins), { bankAccountId: bank.id, openingBalance: '0.00', closingBalance: '20.00' });
      expect(statement.lineCount).toBe(2);
      expect((await banking().bankStatements.preview(csv(twins), { bankAccountId: bank.id })).duplicateCount).toBe(2);
    });

    it('an unbalanced statement is refused unless the user confirms it', async () => {
      const bank = await setup();
      expect(await codeOf(banking().bankStatements.commit(csv(lines), { bankAccountId: bank.id, openingBalance: '0.00', closingBalance: '999.00' }))).toBe('STATEMENT_UNBALANCED');
      const ok = await banking().bankStatements.commit(csv(lines), { bankAccountId: bank.id, openingBalance: '0.00', closingBalance: '999.00', confirmUnbalanced: true });
      expect(ok.lineCount).toBe(2);
      expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.bank-statement.import', entityId: ok.id } })).toBe(1);
    });

    it('a statement can be deleted while none of its lines is matched', async () => {
      const bank = await setup();
      const statement = await banking().bankStatements.commit(csv(lines), { bankAccountId: bank.id, openingBalance: '0.00', closingBalance: '487.50' });
      await banking().bankStatements.remove(statement.id);
      expect(await codeOf(banking().bankStatements.detail(statement.id))).toBe('STATEMENT_NOT_FOUND');
      expect(await state.base.bankStatementLine.count({ where: { bankAccountId: bank.id } })).toBe(0);
    });

    it('reads an Excel file as well', async () => {
      const bank = await setup();
      const ExcelJS = (await import('exceljs')).default;
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Extracto');
      sheet.addRow(['Fecha', 'Detalle', 'Ref', 'Monto']);
      sheet.addRow([new Date(`${monthDay('05')}T00:00:00Z`), 'Depósito xlsx', 'X1', 250.5]);
      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
      const preview = await banking().bankStatements.preview({ buffer, size: buffer.length, originalname: 'extracto.xlsx' }, { bankAccountId: bank.id });
      expect(preview.lines.map((line) => [line.date, line.amount, line.reference])).toEqual([[monthDay('05'), '250.50', 'X1']]);
    });
  });

  describe('manual vouchers', () => {
    it('a line of a bank ledger account can carry the bank account; any other line cannot', async () => {
      const bank = await banking().bankAccounts.create(account('BNB'));
      const ledger = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '1.1.1.03' } });
      const capital = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '3.1.1.01' } });
      const lines = (bankId: string | null, onBank = true) => [
        { accountId: onBank ? ledger.id : capital.id, debit: '50.00', credit: '0.00', bankAccountId: bankId },
        { accountId: capital.id, debit: '0.00', credit: '50.00' },
      ];
      const ok = await banking().entries.create({ type: 'INCOME', date: today(), gloss: 'Aporte', lines: lines(bank.id) });
      expect(ok.lines[0]).toMatchObject({ bankAccountId: bank.id, bankAccountName: bank.name });
      expect(await codeOf(banking().entries.create({ type: 'INCOME', date: today(), gloss: 'Aporte', lines: lines(bank.id, false) }))).toBe('BANK_ACCOUNT_INVALID');
    });

    it('a line tagged to a USD bank account needs the USD currency and the amount in dollars, instead of counting as zero', async () => {
      const usd = await banking().bankAccounts.create(account('USD', { currency: 'USD' }));
      const mapping = await state.base.accountMapping.findFirstOrThrow({ where: { companyId: state.companyId, role: 'bank.usd' } });
      const capital = await state.base.account.findFirstOrThrow({ where: { companyId: state.companyId, code: '3.1.1.01' } });
      const lines = (foreign: boolean) => [
        { accountId: mapping.accountId as string, debit: '696.00', credit: '0.00', bankAccountId: usd.id, ...(foreign ? { currency: 'USD' as const, foreignAmount: '100.00', exchangeRate: '6.9600' } : {}) },
        { accountId: capital.id, debit: '0.00', credit: '696.00' },
      ];
      expect(await codeOf(banking().entries.create({ type: 'INCOME', date: today(), gloss: 'Aporte en dólares', lines: lines(false) }))).toBe('BANK_ACCOUNT_FOREIGN_REQUIRED');
      const ok = await banking().entries.create({ type: 'INCOME', date: today(), gloss: 'Aporte en dólares', lines: lines(true) });
      expect(ok.lines[0]).toMatchObject({ bankAccountId: usd.id });
    });
  });
});
