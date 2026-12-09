/**
 * Integration test of the bank reconciliation (HU-CON-04) against the real Postgres: starting an account, suggestions and accepting them, a manual match and its
 * refusals, two people matching the same line, closing (balanced or not), months closing in order, reopening, the closed month being read-only, cancelling a
 * movement that a closed month matched, the voucher a statement line asks for, the "Bancos conciliados" item of the month close, tenant isolation.
 */
import { laPazToday, previousPeriod, type StatementTemplate } from '@rodasoft/domain';
// eslint-disable-next-line @nx/enforce-module-boundaries -- this integration test drives the worker's posting service so the book lines exist
import { AccountingPostingService } from '../../../../../worker/src/accounting/accounting-posting.service';
import { codeOf } from '../../sales/pos/pos.int-fixture';
import { createAccountingFixture } from '../accounting.int-fixture';

const fx = createAccountingFixture('bankrec');
const { state } = fx;
const today = () => laPazToday(new Date());
const P = () => today().slice(0, 7);

const TEMPLATE: StatementTemplate = { headerRows: 1, dateColumn: 1, dateFormat: 'DMY', descriptionColumn: 2, referenceColumn: 3, amountMode: 'SIGNED', amountColumn: 4, debitColumn: null, creditColumn: null, balanceColumn: null };
const csv = (rows: string[]) => ({ buffer: Buffer.from(['Fecha;Detalle;Ref;Monto', ...rows].join('\n'), 'utf8'), size: 1000, originalname: 'extracto.csv' });

describe('Bank reconciliation (integration, real Postgres)', () => {
  const worker = new AccountingPostingService(state.base as never);

  beforeAll(async () => {
    await fx.setup();
    fx.useCompany(state.companyId);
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
  }, 60_000);

  const banking = () => fx.accounting(state.cashier);

  async function post(movementId: string) {
    const outcome = await worker.handle('bank-movement.registered', state.companyId, null, { movementId, number: 'x' });
    expect(outcome.status).toMatch(/^(POSTED|ALREADY_POSTED)$/);
  }

  /** An account with a deposit of 300 booked today and a statement with that deposit and a charge of 5. */
  async function world(extra: { openingBook?: string } = {}) {
    const bank = await banking().bankAccounts.create({ name: 'BNB', bankName: 'Banco Unión', accountNumber: `10${Math.random().toString().slice(2, 8)}`, currency: 'BOB', posMethods: [] });
    await banking().bankAccounts.setTemplate(bank.id, TEMPLATE);
    const deposit = await banking().bankMovements.create({ type: 'DEPOSIT', bankAccountId: bank.id, date: today(), amount: '300.00', gloss: 'Depósito de ventas' });
    await post(deposit.id);
    await banking().bankStatements.commit(csv([`${today()};Depósito;D1;300,00`, `${today()};Comisión;C1;-5,00`]), { bankAccountId: bank.id, openingBalance: '0.00', closingBalance: '295.00' });
    return { bank, deposit, opening: extra.openingBook ?? '0.00' };
  }
  const detail = (bankId: string, period = P()) => banking().bankReconciliations.detail(bankId, period);
  const started = async (bankId: string, period = P(), opening = '0.00') => banking().bankReconciliations.start(bankId, period, opening);

  it('before the first reconciliation nothing can be matched and the books are shown as they are', async () => {
    const { bank } = await world();
    const view = await detail(bank.id);
    expect(view).toMatchObject({ started: false, status: 'OPEN', suggestedOpening: '0.00', suggestions: [] });
    expect(view.actions).toEqual(['START']);
    expect(view.summary.blockers).toContain('NOT_STARTED');
    expect(view.statementLines).toHaveLength(2);
    expect(view.bookLines.map((line) => line.amount)).toEqual(['300.00']);
    expect(await codeOf(banking().bankReconciliations.match(bank.id, P(), { statementLineIds: [view.statementLines[0].id], journalLineIds: [view.bookLines[0].lineId], expectedUpdatedAt: view.updatedAt }))).toBe('OPENING_BALANCE_REQUIRED');
    expect(await codeOf(banking().bankReconciliations.close(bank.id, P(), view.updatedAt))).toBe('OPENING_BALANCE_REQUIRED');
  });

  it('starting fixes the day and the balance the books compare from, once', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    expect(view).toMatchObject({ started: true });
    const raw = await state.base.paymentAccount.findFirstOrThrow({ where: { id: bank.id } });
    expect(raw.reconcileFrom?.toISOString().slice(0, 10)).toBe(`${P()}-01`);
    expect(raw.reconcileOpeningBalance?.toFixed(2)).toBe('0.00');
    expect(await codeOf(started(bank.id))).toBe('RECONCILIATION_ALREADY_STARTED');
  });

  it('suggests the deposit against its book line, accepts it, and the month balances with the charge still pending', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    expect(view.suggestions).toHaveLength(1);
    expect(view.suggestions[0]).toMatchObject({ basis: 'EXACT' });
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: view.updatedAt });
    expect(accepted.groups).toHaveLength(1);
    expect(accepted.groups[0]).toMatchObject({ kind: 'SUGGESTED', amount: '300.00' });
    expect(accepted.summary).toMatchObject({ statementBalance: '295.00', bookBalance: '300.00', unmatchedStatementNet: '-5.00', adjustedStatement: '295.00', adjustedBook: '295.00', difference: '0.00', balanced: true, canClose: true });
    expect(accepted.suggestions).toEqual([]);
    expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.bank-reconciliation.start', entityId: bank.id } })).toBe(1);
  });

  it('a manual match needs lines of both sides with the same total and each line is matched once', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const deposit = view.statementLines.find((line) => line.amount === '300.00')!;
    const charge = view.statementLines.find((line) => line.amount === '-5.00')!;
    const book = view.bookLines[0];
    expect(await codeOf(banking().bankReconciliations.match(bank.id, P(), { statementLineIds: [charge.id], journalLineIds: [book.lineId], expectedUpdatedAt: view.updatedAt }))).toBe('MATCH_AMOUNT_MISMATCH');
    expect(await codeOf(banking().bankReconciliations.match(bank.id, P(), { statementLineIds: [], journalLineIds: [book.lineId], expectedUpdatedAt: view.updatedAt }))).toBe('MATCH_AMOUNT_MISMATCH');
    expect(await codeOf(banking().bankReconciliations.match(bank.id, P(), { statementLineIds: ['00000000-0000-4000-8000-000000000000'], journalLineIds: [book.lineId], expectedUpdatedAt: view.updatedAt }))).toBe('MATCH_LINE_NOT_FOUND');
    const matched = await banking().bankReconciliations.match(bank.id, P(), { statementLineIds: [deposit.id], journalLineIds: [book.lineId], expectedUpdatedAt: view.updatedAt });
    expect(matched.groups[0]).toMatchObject({ kind: 'MANUAL' });
    expect(await codeOf(banking().bankReconciliations.match(bank.id, P(), { statementLineIds: [deposit.id], journalLineIds: [book.lineId], expectedUpdatedAt: matched.updatedAt }))).toBe('LINE_ALREADY_MATCHED');
  });

  it('two people matching the same line at the same moment: one wins, the other is told the reconciliation changed', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const body = { statementLineIds: [view.statementLines.find((line) => line.amount === '300.00')!.id], journalLineIds: [view.bookLines[0].lineId], expectedUpdatedAt: view.updatedAt };
    const results = await Promise.allSettled([banking().bankReconciliations.match(bank.id, P(), body), banking().bankReconciliations.match(bank.id, P(), body)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect(['RECONCILIATION_MODIFIED', 'LINE_ALREADY_MATCHED']).toContain((lost.reason as { response?: { code?: string } }).response?.code);
    expect(await state.base.bankMatch.count({ where: { companyId: state.companyId, journalLineId: { not: null } } })).toBe(1);
  });

  it('an old updatedAt is refused', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: view.updatedAt });
    expect(await codeOf(banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: view.updatedAt }))).toBe('RECONCILIATION_MODIFIED');
  });

  it('undoing a match frees both lines', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: view.updatedAt });
    expect(await codeOf(banking().bankReconciliations.unmatch(bank.id, P(), '00000000-0000-4000-8000-000000000000', accepted.updatedAt))).toBe('MATCH_GROUP_NOT_FOUND');
    const undone = await banking().bankReconciliations.unmatch(bank.id, P(), accepted.groups[0].groupId, accepted.updatedAt);
    expect(undone.groups).toEqual([]);
    expect(undone.bookLines.every((line) => line.groupId === null)).toBe(true);
    expect(undone.suggestions).toHaveLength(1);
  });

  it('refuses to close while the opening balance of the books does not agree with the bank', async () => {
    const { bank } = await world();
    const view = await started(bank.id, P(), '10.00');
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: view.updatedAt });
    expect(accepted.summary).toMatchObject({ balanced: false, difference: '-10.00', blockers: ['DIFFERENCE'], canClose: false });
    expect(await codeOf(banking().bankReconciliations.close(bank.id, P(), accepted.updatedAt))).toBe('RECONCILIATION_NOT_BALANCED');
  });

  it('without a statement that reaches the month it cannot be judged', async () => {
    const bank = await banking().bankAccounts.create({ name: 'Sin extracto', bankName: 'Banco', accountNumber: '9', currency: 'BOB', posMethods: [] });
    const view = await started(bank.id);
    expect(view.summary).toMatchObject({ statementBalance: null, difference: null, blockers: ['STATEMENT_MISSING'] });
    expect(await codeOf(banking().bankReconciliations.close(bank.id, P(), view.updatedAt))).toBe('RECONCILIATION_NOT_BALANCED');
  });

  it('closes, becomes read-only, and reopens only with a reason', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: view.updatedAt });
    const closed = await banking().bankReconciliations.close(bank.id, P(), accepted.updatedAt);
    expect(closed).toMatchObject({ status: 'CLOSED', actions: ['REOPEN'] });
    expect(closed.closedAt).not.toBeNull();
    const row = await state.base.bankReconciliation.findFirstOrThrow({ where: { bankAccountId: bank.id, period: P() } });
    expect(row).toMatchObject({ status: 'CLOSED' });
    expect(row.statementBalance?.toFixed(2)).toBe('295.00');
    expect(row.bookBalance?.toFixed(2)).toBe('300.00');
    expect((await banking().bankAccounts.detail(bank.id)).lastReconciledPeriod).toBe(P());
    // read-only
    expect(await codeOf(banking().bankReconciliations.unmatch(bank.id, P(), accepted.groups[0].groupId, closed.updatedAt))).toBe('RECONCILIATION_CLOSED');
    expect(await codeOf(banking().bankReconciliations.close(bank.id, P(), closed.updatedAt))).toBe('RECONCILIATION_CLOSED');
    // reopen
    expect(await codeOf(banking().bankReconciliations.reopen(bank.id, P(), 'corto', closed.updatedAt))).toBe('RECONCILIATION_REASON_REQUIRED');
    const reopened = await banking().bankReconciliations.reopen(bank.id, P(), 'Falta un depósito en tránsito', closed.updatedAt);
    expect(reopened).toMatchObject({ status: 'OPEN', reopenReason: 'Falta un depósito en tránsito' });
    expect(await codeOf(banking().bankReconciliations.reopen(bank.id, P(), 'Falta un depósito en tránsito', reopened.updatedAt))).toBe('RECONCILIATION_NOT_CLOSED');
    expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: { startsWith: 'accounting.bank-reconciliation.' } } })).toBeGreaterThanOrEqual(3);
  });

  it('months close in order and reopen in reverse order', async () => {
    const { bank } = await world();
    const before = previousPeriod(P());
    const first = await started(bank.id, before);
    // the current month cannot be matched or closed while the one before is open
    const current = await detail(bank.id);
    expect(current.previousOpenPeriod).toBe(before);
    expect(current.actions).not.toContain('MATCH');
    expect(await codeOf(banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: current.updatedAt }))).toBe('PREVIOUS_RECONCILIATION_OPEN');
    expect(await codeOf(banking().bankReconciliations.close(bank.id, P(), current.updatedAt))).toBe('PREVIOUS_RECONCILIATION_OPEN');
    const closedBefore = await banking().bankReconciliations.close(bank.id, before, first.updatedAt);
    expect(closedBefore.status).toBe('CLOSED');
    const now = await detail(bank.id);
    expect(now.previousOpenPeriod).toBeNull();
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: now.updatedAt });
    const closedNow = await banking().bankReconciliations.close(bank.id, P(), accepted.updatedAt);
    // the earlier month cannot reopen under a closed one
    expect(await codeOf(banking().bankReconciliations.reopen(bank.id, before, 'Hay que corregir algo', closedBefore.updatedAt))).toBe('NEXT_RECONCILIATION_CLOSED');
    await banking().bankReconciliations.reopen(bank.id, P(), 'Un error en el mes actual', closedNow.updatedAt);
    expect((await banking().bankReconciliations.reopen(bank.id, before, 'Hay que corregir algo', closedBefore.updatedAt)).status).toBe('OPEN');
  });

  it('a movement matched in a closed month cannot be cancelled until it reopens; then its matches are undone', async () => {
    const { bank, deposit } = await world();
    const view = await started(bank.id);
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: view.updatedAt });
    const closed = await banking().bankReconciliations.close(bank.id, P(), accepted.updatedAt);
    const fresh = await banking().bankMovements.detail(deposit.id);
    expect(fresh.canCancel).toBe(false);
    expect(await codeOf(banking().bankMovements.cancel(deposit.id, { reason: 'Se depositó dos veces', expectedUpdatedAt: fresh.updatedAt }))).toBe('MOVEMENT_RECONCILED');
    await banking().bankReconciliations.reopen(bank.id, P(), 'Hay que anular el depósito', closed.updatedAt);
    const again = await banking().bankMovements.detail(deposit.id);
    expect(again.canCancel).toBe(true);
    await banking().bankMovements.cancel(deposit.id, { reason: 'Se depositó dos veces', expectedUpdatedAt: again.updatedAt });
    expect(await state.base.bankMatch.count({ where: { companyId: state.companyId, journalLineId: { not: null } } })).toBe(0);
  });

  it('a statement line the books lack becomes a bank movement, whose book line then matches it', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const charge = view.statementLines.find((line) => line.amount === '-5.00')!;
    expect(await codeOf(banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, { type: 'INTEREST', expectedUpdatedAt: view.updatedAt }))).toBe('STATEMENT_LINE_DIRECTION');
    const made = await banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, { type: 'CHARGE', expectedUpdatedAt: view.updatedAt });
    expect(made.movement.number).toMatch(/^MB-/);
    await post(made.movement.id);
    const after = await detail(bank.id);
    expect(after.bookLines.map((line) => line.amount).sort()).toEqual(['-5.00', '300.00']);
    expect(after.suggestions).toHaveLength(2);
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: after.updatedAt });
    expect(accepted.summary).toMatchObject({ unmatchedStatementNet: '0.00', unmatchedBookNet: '0.00', balanced: true });
    const closed = await banking().bankReconciliations.close(bank.id, P(), accepted.updatedAt);
    expect(closed.summary).toMatchObject({ statementBalance: '295.00', bookBalance: '295.00' });
  });

  it('the month close lists "Bancos conciliados": not applicable until an account starts, a warning while one is open, OK once closed, a blocker by setting', async () => {
    const { bank } = await world();
    const period = P();
    await state.base.accountingPeriod.findFirstOrThrow({ where: { companyId: state.companyId, period } });
    const item = async () => (await banking().closings.detail(period)).checklist.items.find((row) => row.key === 'BANKS_RECONCILED')!;
    expect(await item()).toMatchObject({ state: 'NOT_APPLICABLE' });
    const view = await started(bank.id);
    expect(await item()).toMatchObject({ state: 'WARNING', count: 1, detail: '1 cuenta sin conciliar', linkTarget: 'BANKS' });
    await fx.setSetting('accounting.closeRequiresBankReconciliation', true);
    expect(await item()).toMatchObject({ state: 'BLOCKER' });
    await fx.setSetting('accounting.closeRequiresBankReconciliation', false);
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, period, { expectedUpdatedAt: view.updatedAt });
    await banking().bankReconciliations.close(bank.id, period, accepted.updatedAt);
    expect(await item()).toMatchObject({ state: 'OK' });
  });

  it('closing and matching at the same moment with the same updatedAt: one wins and the month never closes with a half-made match', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const body = { statementLineIds: [view.statementLines.find((line) => line.amount === '300.00')!.id], journalLineIds: [view.bookLines[0].lineId], expectedUpdatedAt: view.updatedAt };
    const results = await Promise.allSettled([banking().bankReconciliations.close(bank.id, P(), view.updatedAt), banking().bankReconciliations.match(bank.id, P(), body)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as { response?: { code?: string } }).response?.code).toBe('RECONCILIATION_MODIFIED');
    const row = await state.base.bankReconciliation.findFirstOrThrow({ where: { bankAccountId: bank.id, period: P() } });
    const matches = await state.base.bankMatch.count({ where: { reconciliationId: row.id } });
    expect(row.status === 'CLOSED' ? matches === 0 : matches === 2).toBe(true);
  });

  it('cancelling a matched movement and closing its month at the same moment never leaves a closed month holding a cancelled movement', async () => {
    const { bank, deposit } = await world();
    const view = await started(bank.id);
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: view.updatedAt });
    const fresh = await banking().bankMovements.detail(deposit.id);
    const results = await Promise.allSettled([banking().bankReconciliations.close(bank.id, P(), accepted.updatedAt), banking().bankMovements.cancel(deposit.id, { reason: 'Se depositó dos veces', expectedUpdatedAt: fresh.updatedAt })]);
    const row = await state.base.bankReconciliation.findFirstOrThrow({ where: { bankAccountId: bank.id, period: P() } });
    const movement = await state.base.bankMovement.findFirstOrThrow({ where: { id: deposit.id } });
    const matches = await state.base.bankMatch.count({ where: { reconciliationId: row.id, journalLineId: { not: null } } });
    // the cancel bumps the reconciliation's updatedAt and a close bumps the movement's guard: exactly one of the two wins
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    if (row.status === 'CLOSED') {
      expect(movement.status).toBe('REGISTERED');
      expect(matches).toBe(1);
      expect(((results[1] as PromiseRejectedResult).reason as { response?: { code?: string } }).response?.code).toBe('MOVEMENT_RECONCILED');
    } else {
      expect(movement.status).toBe('CANCELLED');
      expect(matches).toBe(0);
      expect(((results[0] as PromiseRejectedResult).reason as { response?: { code?: string } }).response?.code).toBe('RECONCILIATION_MODIFIED');
    }
  });

  it('cancelling a matched movement tells the open reconciliation it changed', async () => {
    const { bank, deposit } = await world();
    const view = await started(bank.id);
    const accepted = await banking().bankReconciliations.acceptSuggestions(bank.id, P(), { expectedUpdatedAt: view.updatedAt });
    const fresh = await banking().bankMovements.detail(deposit.id);
    await banking().bankMovements.cancel(deposit.id, { reason: 'Se depositó dos veces', expectedUpdatedAt: fresh.updatedAt });
    expect(await codeOf(banking().bankReconciliations.close(bank.id, P(), accepted.updatedAt))).toBe('RECONCILIATION_MODIFIED');
    expect(await state.base.auditLog.count({ where: { companyId: state.companyId, action: 'accounting.bank-match.undo' } })).toBe(1);
  });

  it('a movement whose entry is not booked yet cannot be cancelled, whatever the worker timing', async () => {
    const bank = await banking().bankAccounts.create({ name: 'BNB', bankName: 'Banco Unión', accountNumber: '10555', currency: 'BOB', posMethods: [] });
    const deposit = await banking().bankMovements.create({ type: 'DEPOSIT', bankAccountId: bank.id, date: today(), amount: '50.00', gloss: 'Depósito' });
    expect(await codeOf(banking().bankMovements.cancel(deposit.id, { reason: 'Me equivoqué', expectedUpdatedAt: deposit.updatedAt }))).toBe('MOVEMENT_NOT_POSTED');
    await post(deposit.id);
    const fresh = await banking().bankMovements.detail(deposit.id);
    await banking().bankMovements.cancel(deposit.id, { reason: 'Me equivoqué', expectedUpdatedAt: fresh.updatedAt });
  });

  it('two requests for the voucher of the same statement line create one movement', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const charge = view.statementLines.find((line) => line.amount === '-5.00')!;
    const body = { type: 'CHARGE' as const, expectedUpdatedAt: view.updatedAt };
    const results = await Promise.allSettled([banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, body), banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, body)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await state.base.bankMovement.count({ where: { companyId: state.companyId, type: 'CHARGE' } })).toBe(1);
  });

  it('cancelling a movement and matching its line at the same moment never leaves a match on a cancelled movement', async () => {
    const { bank, deposit } = await world();
    const view = await started(bank.id);
    const fresh = await banking().bankMovements.detail(deposit.id);
    const body = { statementLineIds: [view.statementLines.find((line) => line.amount === '300.00')!.id], journalLineIds: [view.bookLines[0].lineId], expectedUpdatedAt: view.updatedAt };
    const results = await Promise.allSettled([banking().bankReconciliations.match(bank.id, P(), body), banking().bankMovements.cancel(deposit.id, { reason: 'Se depositó dos veces', expectedUpdatedAt: fresh.updatedAt })]);
    const movement = await state.base.bankMovement.findFirstOrThrow({ where: { id: deposit.id } });
    const matches = await state.base.bankMatch.count({ where: { companyId: state.companyId } });
    // the cancel always wins (it undoes a match that got in first, or makes a later match fail on its stale token); the match may or may not get in before it
    expect(results[1].status).toBe('fulfilled');
    expect(movement.status).toBe('CANCELLED');
    expect(matches).toBe(0);
    if (results[0].status === 'rejected') expect(((results[0].reason as { response?: { code?: string } }).response?.code)).toBe('RECONCILIATION_MODIFIED');
  });

  it('a second request for the voucher of a statement line is refused whatever the token, until the first movement is cancelled', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const charge = view.statementLines.find((line) => line.amount === '-5.00')!;
    const made = await banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, { type: 'CHARGE', expectedUpdatedAt: view.updatedAt });
    const after = await detail(bank.id);
    expect(after.statementLines.find((line) => line.id === charge.id)?.voucher).toEqual({ id: made.movement.id, number: made.movement.number });
    expect(await codeOf(banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, { type: 'CHARGE', expectedUpdatedAt: after.updatedAt }))).toBe('LINE_ALREADY_HAS_VOUCHER');
    expect(await state.base.bankMovement.count({ where: { companyId: state.companyId, type: 'CHARGE' } })).toBe(1);
    // cancelling the movement frees the line
    await post(made.movement.id);
    const movement = await banking().bankMovements.detail(made.movement.id);
    await banking().bankMovements.cancel(made.movement.id, { reason: 'Era otra comisión', expectedUpdatedAt: movement.updatedAt });
    const freed = await detail(bank.id);
    expect(freed.statementLines.find((line) => line.id === charge.id)?.voucher).toBeNull();
    await banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, { type: 'CHARGE', expectedUpdatedAt: freed.updatedAt });
    expect(await state.base.bankMovement.count({ where: { companyId: state.companyId, type: 'CHARGE', status: 'REGISTERED' } })).toBe(1);
  });

  it('a voucher whose movement fails to be created leaves the reconciliation token valid', async () => {
    const { bank, deposit } = await world();
    const view = await started(bank.id);
    const charge = view.statementLines.find((line) => line.amount === '-5.00')!;
    const spy = jest.spyOn(Object.getPrototypeOf(banking().bankMovements) as { create: () => Promise<unknown> }, 'create').mockRejectedValueOnce(new Error('boom'));
    await expect(banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, { type: 'CHARGE', expectedUpdatedAt: view.updatedAt })).rejects.toThrow('boom');
    spy.mockRestore();
    expect(await state.base.bankMovement.count({ where: { companyId: state.companyId, type: 'CHARGE' } })).toBe(0);
    // the original token still works
    const deposited = view.statementLines.find((line) => line.amount === '300.00')!;
    await banking().bankReconciliations.match(bank.id, P(), { statementLineIds: [deposited.id], journalLineIds: [view.bookLines.find((line) => line.amount === '300.00')!.lineId], expectedUpdatedAt: view.updatedAt });
    expect(deposit.id).toBeTruthy();
  });

  it('the voucher of a statement line created twice at the same moment, with different tokens, is still one movement', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const charge = view.statementLines.find((line) => line.amount === '-5.00')!;
    const first = await banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, { type: 'CHARGE', expectedUpdatedAt: view.updatedAt });
    const fresh = await detail(bank.id);
    const results = await Promise.allSettled([banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, { type: 'CHARGE', expectedUpdatedAt: fresh.updatedAt }), banking().bankReconciliations.createVoucher(bank.id, P(), charge.id, { type: 'CHARGE', expectedUpdatedAt: fresh.updatedAt })]);
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    expect(first.movement.number).toMatch(/^MB-/);
    expect(await state.base.bankMovement.count({ where: { companyId: state.companyId, type: 'CHARGE' } })).toBe(1);
  });

  it('the unique index alone stops two movements for one statement line created at the same moment', async () => {
    const { bank } = await world();
    const view = await started(bank.id);
    const charge = view.statementLines.find((line) => line.amount === '-5.00')!;
    const input = { type: 'CHARGE' as const, bankAccountId: bank.id, date: today(), amount: '5.00', gloss: 'Comisión' };
    const results = await Promise.allSettled([banking().bankMovements.create(input, { statementLineId: charge.id }), banking().bankMovements.create(input, { statementLineId: charge.id })]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(((results.find((result) => result.status === 'rejected') as PromiseRejectedResult).reason as { response?: { code?: string } }).response?.code).toBe('LINE_ALREADY_HAS_VOUCHER');
    expect(await state.base.bankMovement.count({ where: { companyId: state.companyId, type: 'CHARGE' } })).toBe(1);
  });

  describe('the ITF follows its movement', () => {
    async function usdWorld() {
      const bank = await banking().bankAccounts.create({ name: 'USD', bankName: 'Banco Unión', accountNumber: '20111', currency: 'USD', posMethods: [] });
      await banking().bankAccounts.setTemplate(bank.id, TEMPLATE);
      const parent = await banking().bankMovements.create({ type: 'DEPOSIT', bankAccountId: bank.id, date: today(), amount: '1000.00', exchangeRate: '6.9600', gloss: 'Depósito en dólares', withItf: true });
      const rows = (await banking().bankMovements.list({ bankAccountId: bank.id })).rows;
      const itf = rows.find((row) => row.type === 'ITF')!;
      await post(parent.id);
      await post(itf.id);
      return { bank, parent, itf };
    }

    it('cancelling the movement cancels its ITF in the same transaction, with the same reason', async () => {
      const { parent, itf } = await usdWorld();
      expect((await state.base.bankMovement.findFirstOrThrow({ where: { id: itf.id } })).parentMovementId).toBe(parent.id);
      const fresh = await banking().bankMovements.detail(parent.id);
      expect(fresh).toMatchObject({ booked: true, canCancel: true });
      await banking().bankMovements.cancel(parent.id, { reason: 'Se depositó dos veces', expectedUpdatedAt: fresh.updatedAt });
      const rows = await state.base.bankMovement.findMany({ where: { id: { in: [parent.id, itf.id] } } });
      expect(rows.map((row) => [row.status, row.cancelReason])).toEqual([['CANCELLED', 'Se depositó dos veces'], ['CANCELLED', 'Se depositó dos veces']]);
      expect(await state.base.outboxEvent.count({ where: { companyId: state.companyId, type: 'bank-movement.cancelled' } })).toBe(2);
    });

    it('a closed reconciliation that matched the ITF refuses the whole cancel', async () => {
      const { bank, parent, itf } = await usdWorld();
      await banking().bankStatements.commit(csv([`${today()};ITF;I1;-3,00`]), { bankAccountId: bank.id, openingBalance: '0.00', closingBalance: '-3.00' });
      const view = await started(bank.id);
      const itfBook = view.bookLines.find((line) => line.amount === '-3.00')!;
      const matched = await banking().bankReconciliations.match(bank.id, P(), { statementLineIds: [view.statementLines[0].id], journalLineIds: [itfBook.lineId], expectedUpdatedAt: view.updatedAt });
      // the 1 000 deposit has no statement line: the month cannot balance, so close the month by hand-made opening that makes it agree
      await state.base.bankReconciliation.updateMany({ where: { bankAccountId: bank.id, period: P() }, data: { status: 'CLOSED', closedAt: new Date() } });
      expect(matched.groups).toHaveLength(1);
      const fresh = await banking().bankMovements.detail(parent.id);
      expect(fresh.canCancel).toBe(false);
      expect(await codeOf(banking().bankMovements.cancel(parent.id, { reason: 'Se depositó dos veces', expectedUpdatedAt: fresh.updatedAt }))).toBe('MOVEMENT_RECONCILED');
      expect((await state.base.bankMovement.findMany({ where: { id: { in: [parent.id, itf.id] } } })).map((row) => row.status)).toEqual(['REGISTERED', 'REGISTERED']);
    });

    it('a movement whose ITF is not booked yet cannot be cancelled either', async () => {
      const bank = await banking().bankAccounts.create({ name: 'USD', bankName: 'Banco Unión', accountNumber: '20112', currency: 'USD', posMethods: [] });
      const parent = await banking().bankMovements.create({ type: 'DEPOSIT', bankAccountId: bank.id, date: today(), amount: '1000.00', exchangeRate: '6.9600', gloss: 'Depósito', withItf: true });
      await post(parent.id);
      const fresh = await banking().bankMovements.detail(parent.id);
      expect(fresh).toMatchObject({ booked: false, canCancel: false });
      expect(await codeOf(banking().bankMovements.cancel(parent.id, { reason: 'Me equivoqué', expectedUpdatedAt: fresh.updatedAt }))).toBe('MOVEMENT_NOT_POSTED');
    });
  });

  it('isolates tenants', async () => {
    const { bank } = await world();
    fx.useCompany(state.otherCompanyId);
    const other = fx.accounting(state.cashier, state.otherCompanyId);
    expect(await codeOf(other.bankReconciliations.detail(bank.id, P()))).toBe('BANK_ACCOUNT_NOT_FOUND');
    expect(await codeOf(other.bankReconciliations.start(bank.id, P(), '0.00'))).toBe('BANK_ACCOUNT_NOT_FOUND');
    fx.useCompany(state.companyId);
  });

  it('refuses a period that is not a month', async () => {
    const { bank } = await world();
    expect(await codeOf(banking().bankReconciliations.detail(bank.id, '2026-13'))).toBe('PERIOD_INVALID');
  });
});
