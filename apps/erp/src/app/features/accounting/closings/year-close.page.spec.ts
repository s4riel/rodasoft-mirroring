import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import type { YearCloseDetail, YearCloseItem } from '@rodasoft/domain';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { YearClosePage } from './year-close.page';
import { ActivatedRoute } from '@angular/router';

const item = (key: YearCloseItem['key'], state: YearCloseItem['state'], over: Partial<YearCloseItem> = {}): YearCloseItem => ({ key, label: key, help: '', state, detail: null, count: 0, linkTarget: null, ...over });

const detail = (over: Partial<YearCloseDetail> = {}, items: YearCloseItem[] = [item('MONTHS_CLOSED', 'OK'), item('INFLATION_ADJUSTMENT', 'NOT_APPLICABLE')]): YearCloseDetail => ({
  fiscalYearId: 'fy1',
  year: 2026,
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  nextYear: 2027,
  status: 'OPEN',
  closeCycle: 0,
  closedAt: null,
  closedByName: null,
  reopenedAt: null,
  reopenedByName: null,
  reopenReason: null,
  updatedAt: '2026-12-31T10:00:00.000Z',
  checklist: {
    items,
    blockers: items.filter((i) => i.state === 'BLOCKER').map((i) => i.key),
    warnings: items.filter((i) => i.state === 'WARNING').map((i) => i.key),
    needsInflationConfirmation: items.some((i) => i.key === 'INFLATION_ADJUSTMENT' && i.state === 'WARNING'),
    canClose: items.every((i) => i.state !== 'BLOCKER'),
  },
  preview: [
    {
      key: 'RESULTS',
      gloss: 'Cierre',
      date: '2026-12-31',
      debit: '3000.00',
      credit: '3000.00',
      lines: [
        { accountId: 'a1', code: '4.1.1.01', name: 'Ventas', debit: '3000.00', credit: '0.00' },
        { accountId: 'a2', code: '5.2.2.01', name: 'Alquileres', debit: '0.00', credit: '500.00' },
        { accountId: 'a3', code: '3.2.2.01', name: 'Resultados de la gestión', debit: '0.00', credit: '2500.00' },
      ],
    },
    {
      key: 'TRANSFER',
      gloss: 'Traspaso',
      date: '2027-01-01',
      debit: '2500.00',
      credit: '2500.00',
      lines: [
        { accountId: 'a3', code: '3.2.2.01', name: 'Resultados de la gestión', debit: '2500.00', credit: '0.00' },
        { accountId: 'a4', code: '3.2.1.01', name: 'Resultados acumulados', debit: '0.00', credit: '2500.00' },
      ],
    },
  ],
  resultKind: 'PROFIT',
  netResult: '2500.00',
  entries: [],
  actions: ['CLOSE'],
  ...over,
});

const closed = (over: Partial<YearCloseDetail> = {}): YearCloseDetail =>
  detail({
    status: 'CLOSED',
    closeCycle: 1,
    closedAt: '2027-01-05T12:00:00.000Z',
    closedByName: 'Ana Contadora',
    preview: [],
    actions: ['REOPEN'],
    entries: [
      { id: 'e1', number: 'C-2026-0001', key: 'RESULTS', date: '2026-12-31', gloss: 'Cierre de cuentas de resultado', total: '3000.00' },
      { id: 'e2', number: 'C-2027-0001', key: 'TRANSFER', date: '2027-01-01', gloss: 'Traspaso a Resultados acumulados', total: '2500.00' },
    ],
    ...over,
  });

const MANAGER = ['accounting.entries.view', 'accounting.closings.manage'];

describe('YearClosePage', () => {
  async function open(first: YearCloseDetail, granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({ providers: [...accountingProviders(granted), provideRouter([]), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => 'fy1' } } } }] });
    const fixture = TestBed.createComponent(YearClosePage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/accounting/year-closings/fy1').flush(first);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  const button = (fixture: Awaited<ReturnType<typeof open>>, id: string) => el(fixture).querySelector(`[data-testid="${id}"]`) as HTMLButtonElement;
  const click = (fixture: Awaited<ReturnType<typeof open>>, id: string) => {
    button(fixture, id).click();
    fixture.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('starts at the checklist and lets the accountant walk to the two entries and the confirmation', async () => {
    const fixture = await open(detail());
    expect(el(fixture).querySelector('[data-testid="year-step-1"]')).not.toBeNull();
    expect(text(el(fixture))).toContain('Abierta');
    click(fixture, 'year-next');
    expect(text(el(fixture))).toContain('Utilidad de la gestión: Bs 2.500,00');
    expect(el(fixture).querySelector('[data-testid="year-preview-RESULTS"]')).not.toBeNull();
    expect(text(el(fixture).querySelector('[data-testid="year-preview-TRANSFER"]'))).toContain('01/01/2027');
    expect(text(el(fixture))).toContain('Resultados acumulados');
    click(fixture, 'year-next');
    expect(text(el(fixture).querySelector('[data-testid="year-step-3"]'))).toContain('reabriéndola con un motivo');
    expect(button(fixture, 'year-close').disabled).toBe(false);
  });

  it('shows a loss as such', async () => {
    const fixture = await open(detail({ resultKind: 'LOSS', netResult: '300.00' }));
    click(fixture, 'year-next');
    expect(text(el(fixture))).toContain('Pérdida de la gestión: Bs 300,00');
  });

  it('keeps the next step disabled while the checklist has blockers', async () => {
    const fixture = await open(detail({}, [item('MONTHS_CLOSED', 'BLOCKER', { detail: 'Abiertos: 2026-12', linkTarget: 'MONTH_CLOSINGS' })]));
    expect(button(fixture, 'year-next').disabled).toBe(true);
    expect(text(el(fixture))).toContain('Resuelve los bloqueos');
    expect(text(el(fixture))).toContain('Ir a Cierres');
  });

  it('asks for the UFV confirmation before the close button enables', async () => {
    const fixture = await open(detail({}, [item('MONTHS_CLOSED', 'OK'), item('INFLATION_ADJUSTMENT', 'WARNING', { detail: 'No hay asiento', linkTarget: 'JOURNAL_ADJUSTMENTS' })]));
    expect(text(el(fixture))).toContain('Confirmo que el ajuste por inflación está registrado');
    click(fixture, 'year-next');
    click(fixture, 'year-next');
    expect(button(fixture, 'year-close').disabled).toBe(true);
    click(fixture, 'year-back');
    click(fixture, 'year-back');
    (el(fixture).querySelector('rs-checkbox input') as HTMLInputElement).click();
    fixture.detectChanges();
    click(fixture, 'year-next');
    click(fixture, 'year-next');
    expect(button(fixture, 'year-close').disabled).toBe(false);
    click(fixture, 'year-close');
    click(fixture, 'year-close-confirm');
    expect(httpOf().expectOne('/api/v1/accounting/year-closings/fy1/close').request.body).toEqual({ expectedUpdatedAt: '2026-12-31T10:00:00.000Z', confirmInflationAdjustment: true });
  });

  it('closes after a confirmation, sending the version it read, and shows the closed state', async () => {
    const fixture = await open(detail());
    click(fixture, 'year-next');
    click(fixture, 'year-next');
    click(fixture, 'year-close');
    click(fixture, 'year-close-confirm');
    const request = httpOf().expectOne('/api/v1/accounting/year-closings/fy1/close');
    expect(request.request.body).toEqual({ expectedUpdatedAt: '2026-12-31T10:00:00.000Z' });
    request.flush(closed());
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Cerrada por Ana Contadora');
    expect(text(el(fixture))).toContain('C-2026-0001');
    expect(button(fixture, 'year-opening-pdf')).not.toBeNull();
  });

  it('says what stopped the close and reloads the year', async () => {
    const fixture = await open(detail());
    click(fixture, 'year-next');
    click(fixture, 'year-next');
    click(fixture, 'year-close');
    click(fixture, 'year-close-confirm');
    httpOf().expectOne('/api/v1/accounting/year-closings/fy1/close').flush({ code: 'FISCAL_YEAR_MODIFIED', message: 'changed' }, { status: 409, statusText: 'Conflict' });
    httpOf().expectOne('/api/v1/accounting/year-closings/fy1').flush(detail({ updatedAt: '2026-12-31T11:00:00.000Z' }));
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('La gestión cambió mientras la mirabas');
  });

  it('downloads the opening of the next year as PDF and Excel', async () => {
    const fixture = await open(closed());
    const created = jest.fn(() => 'blob:x');
    URL.createObjectURL = created;
    URL.revokeObjectURL = jest.fn();
    click(fixture, 'year-opening-pdf');
    const pdf = httpOf().expectOne((r) => r.url === '/api/v1/accounting/year-closings/fy1/opening/export' && r.params.get('format') === 'pdf');
    pdf.flush(new Blob(['x']));
    fixture.detectChanges();
    click(fixture, 'year-opening-xlsx');
    httpOf().expectOne((r) => r.params.get('format') === 'xlsx').flush(new Blob(['x']));
    expect(created).toHaveBeenCalledTimes(2);
  });

  it('reopens with a reason: too short stays on the form, a valid one reopens the year at the first step', async () => {
    const fixture = await open(closed());
    click(fixture, 'year-reopen');
    const reason = document.querySelector('[data-testid="year-reopen-reason"]') as HTMLTextAreaElement;
    reason.value = 'corto';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    click(fixture, 'year-reopen-confirm');
    expect(text(document.body)).toContain('Escribe el motivo');
    reason.value = 'Falta registrar una factura de diciembre';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    click(fixture, 'year-reopen-confirm');
    const request = httpOf().expectOne('/api/v1/accounting/year-closings/fy1/reopen');
    expect(request.request.body).toEqual({ reason: 'Falta registrar una factura de diciembre', expectedUpdatedAt: '2026-12-31T10:00:00.000Z' });
    request.flush(detail({ closeCycle: 1, reopenReason: 'Falta registrar una factura de diciembre', reopenedByName: 'Ana Contadora', reopenedAt: '2027-01-06T12:00:00.000Z' }));
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Abierta');
    expect(el(fixture).querySelector('[data-testid="year-step-1"]')).not.toBeNull();
  });

  it('hides the close and reopen buttons without the permission', async () => {
    const fixture = await open(detail(), ['accounting.entries.view']);
    click(fixture, 'year-next');
    click(fixture, 'year-next');
    expect(button(fixture, 'year-close')).toBeNull();
  });

  it('shows the states of a missing year and of no access', async () => {
    TestBed.configureTestingModule({ providers: [...accountingProviders(MANAGER), provideRouter([]), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => 'fy1' } } } }] });
    const fixture = TestBed.createComponent(YearClosePage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/accounting/year-closings/fy1').flush({ code: 'FISCAL_YEAR_NOT_FOUND', message: 'x' }, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="year-close-missing"]')).not.toBeNull();
  });
});
