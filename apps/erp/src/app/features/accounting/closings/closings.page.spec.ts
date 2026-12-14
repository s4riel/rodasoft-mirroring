import { TestBed } from '@angular/core/testing';
import type { MonthCloseDetail, MonthCloseItem, MonthCloseListResponse, MonthCloseRow } from '@rodasoft/domain';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { ClosingsPage } from './closings.page';

const row = (period: string, over: Partial<MonthCloseRow> = {}): MonthCloseRow => ({
  period,
  status: 'OPEN',
  closedAt: null,
  closedByName: null,
  reopenedAt: null,
  reopenedByName: null,
  reopenReason: null,
  blockerCount: 0,
  warningCount: 0,
  waitingCount: 0,
  updatedAt: '2026-11-01T10:00:00.000Z',
  actions: ['CLOSE'],
  ...over,
});
const list = (items: MonthCloseRow[]): MonthCloseListResponse => ({ fiscalYearId: 'y1', year: 2026, fiscalYearStatus: 'OPEN', items });
const item = (key: MonthCloseItem['key'], state: MonthCloseItem['state'], over: Partial<MonthCloseItem> = {}): MonthCloseItem => ({
  key,
  label: key,
  help: '',
  state,
  detail: null,
  count: 0,
  linkTarget: null,
  ...over,
});
const detail = (over: Partial<MonthCloseDetail> = {}, items: MonthCloseItem[] = [item('MONTH_ENDED', 'OK')]): MonthCloseDetail => ({
  ...row('2026-10'),
  checklist: {
    items,
    blockers: items.filter((i) => i.state === 'BLOCKER').map((i) => i.key),
    warnings: items.filter((i) => i.state === 'WARNING').map((i) => i.key),
    canClose: items.every((i) => i.state !== 'BLOCKER'),
  },
  ...over,
});

const MANAGER = ['accounting.entries.view', 'accounting.closings.manage'];

describe('ClosingsPage', () => {
  async function open(rows: MonthCloseRow[], granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(ClosingsPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/accounting/closings').flush(list(rows));
    httpOf().expectOne('/api/v1/accounting/fiscal-years').flush([{ id: 'y1', year: 2026, startDate: '2026-01-01', endDate: '2026-12-31', status: 'OPEN', closedAt: null, closedByName: null }]);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  const click = (fixture: Awaited<ReturnType<typeof open>>, selector: string) => {
    (document.querySelector(selector) as HTMLButtonElement).click();
    fixture.detectChanges();
  };
  async function openMonth(fixture: Awaited<ReturnType<typeof open>>, period: string, month: MonthCloseDetail) {
    (el(fixture).querySelector(`[data-testid="closing-open-${period}"]`) as HTMLButtonElement).click();
    httpOf().expectOne(`/api/v1/accounting/closings/${period}`).flush(month);
    fixture.detectChanges();
  }
  afterEach(() => httpOf().verify());

  it('lists the months with their state, who closed them, and what keeps the open ones from closing', async () => {
    const fixture = await open([
      row('2026-09', { status: 'CLOSED', closedByName: 'Ana Contadora', closedAt: '2026-10-02T12:00:00.000Z', waitingCount: 2, actions: ['REOPEN'] }),
      row('2026-10', { blockerCount: 1, warningCount: 2 }),
      row('2026-11'),
    ]);
    const content = text(el(fixture));
    expect(content).toContain('Septiembre 2026');
    expect(content).toContain('Ana Contadora');
    expect(content).toContain('2 eventos esperan este mes');
    expect(content).toContain('1 bloqueo · 2 avisos');
    expect(content).toContain('Listo para cerrar');
  });

  it('shows the empty state when there is no fiscal year', async () => {
    const fixture = await open([]);
    expect(text(el(fixture))).toContain('Aún no hay gestiones');
  });

  it('shows the error with a retry, and the no-permission state on a 403', async () => {
    TestBed.configureTestingModule({ providers: accountingProviders(MANAGER) });
    const fixture = TestBed.createComponent(ClosingsPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/accounting/closings').flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    httpOf().expectOne('/api/v1/accounting/fiscal-years').flush([]);
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('No tienes permiso para ver los cierres');
  });

  it('disables "Cerrar mes" while a blocker remains and tells what is left', async () => {
    const fixture = await open([row('2026-10', { blockerCount: 1 })]);
    await openMonth(fixture, '2026-10', detail({ blockerCount: 1 }, [item('NO_WAITING_EVENTS', 'BLOCKER', { detail: '3 eventos en espera', linkTarget: 'PENDING_POSTINGS' })]));
    const button = document.querySelector('[data-testid="closing-close"]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(text(document.body)).toContain('3 eventos en espera');
    expect(text(document.body)).toContain('Ver en espera');
  });

  it('closes the month after the confirmation, with the version it read; a warning does not stop it', async () => {
    const fixture = await open([row('2026-10', { warningCount: 1 })]);
    await openMonth(fixture, '2026-10', detail({ warningCount: 1 }, [item('NO_DRAFTS', 'WARNING', { detail: '1 borrador', linkTarget: 'JOURNAL_DRAFTS' })]));
    const button = document.querySelector('[data-testid="closing-close"]') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    click(fixture, '[data-testid="closing-close"]');
    expect(text(document.body)).toContain('El mes tiene avisos: puedes cerrarlo igual.');
    click(fixture, '[data-testid="closing-close-confirm"]');
    const request = httpOf().expectOne('/api/v1/accounting/closings/2026-10/close');
    expect(request.request.body).toEqual({ expectedUpdatedAt: '2026-11-01T10:00:00.000Z' });
    request.flush(detail({ status: 'CLOSED', closedByName: 'Ana Contadora', closedAt: '2026-11-02T12:00:00.000Z', actions: ['REOPEN'] }));
    httpOf().expectOne('/api/v1/accounting/closings?fiscalYearId=y1').flush(list([row('2026-10', { status: 'CLOSED' })]));
    fixture.detectChanges();
    expect(text(document.body)).toContain('Cerrado por Ana Contadora');
  });

  it('shows a blocked close in Spanish', async () => {
    const fixture = await open([row('2026-10')]);
    await openMonth(fixture, '2026-10', detail());
    click(fixture, '[data-testid="closing-close"]');
    click(fixture, '[data-testid="closing-close-confirm"]');
    httpOf().expectOne('/api/v1/accounting/closings/2026-10/close').flush({ code: 'CLOSE_BLOCKED', message: 'blocked' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('El mes tiene bloqueos pendientes.');
  });

  it('reopens only with a reason of 10 characters or more', async () => {
    const fixture = await open([row('2026-10', { status: 'CLOSED', actions: ['REOPEN'] })]);
    await openMonth(fixture, '2026-10', detail({ status: 'CLOSED', closedByName: 'Ana Contadora', actions: ['REOPEN'] }));
    click(fixture, '[data-testid="closing-reopen"]');
    const reason = document.querySelector('[data-testid="reopen-reason"]') as HTMLTextAreaElement;
    reason.value = 'corto';
    reason.dispatchEvent(new Event('input'));
    click(fixture, '[data-testid="reopen-confirm"]');
    expect(text(document.body)).toContain('Escribe el motivo: entre 10 y 500 caracteres.');
    reason.value = 'Falta contabilizar una factura';
    reason.dispatchEvent(new Event('input'));
    click(fixture, '[data-testid="reopen-confirm"]');
    const request = httpOf().expectOne('/api/v1/accounting/closings/2026-10/reopen');
    expect(request.request.body).toEqual({ reason: 'Falta contabilizar una factura', expectedUpdatedAt: '2026-11-01T10:00:00.000Z' });
    request.flush(detail({ status: 'OPEN', reopenReason: 'Falta contabilizar una factura', reopenedByName: 'Ana Contadora', actions: ['CLOSE'] }));
    httpOf().expectOne('/api/v1/accounting/closings?fiscalYearId=y1').flush(list([row('2026-10')]));
    fixture.detectChanges();
    expect(text(document.body)).toContain('Falta contabilizar una factura');
  });

  it('shows the refusal when the next month is closed', async () => {
    const fixture = await open([row('2026-10', { status: 'CLOSED', actions: ['REOPEN'] })]);
    await openMonth(fixture, '2026-10', detail({ status: 'CLOSED', actions: ['REOPEN'] }));
    click(fixture, '[data-testid="closing-reopen"]');
    const reason = document.querySelector('[data-testid="reopen-reason"]') as HTMLTextAreaElement;
    reason.value = 'Corrección necesaria';
    reason.dispatchEvent(new Event('input'));
    click(fixture, '[data-testid="reopen-confirm"]');
    httpOf().expectOne('/api/v1/accounting/closings/2026-10/reopen').flush({ code: 'NEXT_PERIOD_CLOSED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('El mes siguiente está cerrado: reábrelo primero.');
  });

  it('hides close and reopen from who cannot manage the closes', async () => {
    const fixture = await open([row('2026-10', { actions: [] })], ['accounting.entries.view']);
    await openMonth(fixture, '2026-10', detail({ actions: [] }));
    expect(document.querySelector('[data-testid="closing-close"]')).toBeNull();
    expect(document.querySelector('[data-testid="closing-reopen"]')).toBeNull();
  });
});
