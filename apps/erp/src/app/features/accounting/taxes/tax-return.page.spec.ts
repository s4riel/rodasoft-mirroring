import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { BASE, MANAGER, taxReturn, VIEWER } from './taxes.testing';
import { TaxReturnPage } from './tax-return.page';

describe('TaxReturnPage', () => {
  function open(detail = taxReturn(), granted: readonly string[] = MANAGER, form = 'F200', period = '2026-11') {
    TestBed.configureTestingModule({
      providers: [...accountingProviders(granted), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ form, period }) } } }],
    });
    const fixture = TestBed.createComponent(TaxReturnPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/tax-returns/${form}/${period}`).flush(detail);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  const click = (fixture: ReturnType<typeof open>, id: string) => {
    (el(fixture).querySelector(`[data-testid="${id}"]`) as HTMLButtonElement).click();
    fixture.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('shows the figures, the amount to pay and the status', () => {
    const content = text(el(open()));
    expect(content).toContain('F-200');
    expect(content).toContain('Noviembre 2026');
    expect(content).toContain('Pendiente');
    expect(content).toContain('1.040,00');
  });

  it('explains what blocks the return', () => {
    const fixture = open(taxReturn({ blockers: ['VAT_PERIOD_NOT_CLOSED'], canFile: false }));
    expect(text(el(fixture).querySelector('[data-testid="tax-blocker"]'))).toContain('Cierra el período del IVA');
    expect(el(fixture).querySelector('[data-testid="tax-file"]')).toBeNull();
  });

  it('files the return with the order number', () => {
    const fixture = open();
    click(fixture, 'tax-file');
    const page = fixture.componentInstance as unknown as { orderNumber: { set(v: string): void } };
    page.orderNumber.set('9876543');
    fixture.detectChanges();
    click(fixture, 'tax-file-confirm');
    const request = httpOf().expectOne(`${BASE}/tax-returns/F200/2026-11/file`);
    expect(request.request.body.orderNumber).toBe('9876543');
    expect(request.request.body.expectedUpdatedAt).toBe('2026-12-13T10:00:00.000Z');
    request.flush(taxReturn({ status: 'FILED', orderNumber: '9876543', canFile: false, canPay: true, canReopen: true, canEdit: false }));
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Presentado');
    expect(el(fixture).querySelector('[data-testid="tax-pay"]')).not.toBeNull();
  });

  it('keeps "Presentar" disabled until there is an order number', () => {
    const fixture = open();
    click(fixture, 'tax-file');
    expect((el(fixture).querySelector('[data-testid="tax-file-confirm"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('pays the filed return from a bank account for exactly its amount', () => {
    const fixture = open(taxReturn({ status: 'FILED', canFile: false, canPay: true, canReopen: true, canEdit: false }));
    click(fixture, 'tax-pay');
    httpOf().expectOne(`${BASE}/taxes/context`).flush({ paymentAccounts: [{ id: 'a1', name: 'Cuenta BNB', bankName: 'BNB' }] });
    const page = fixture.componentInstance as unknown as { accountId: { set(v: string): void } };
    page.accountId.set('a1');
    fixture.detectChanges();
    click(fixture, 'tax-pay-confirm');
    const request = httpOf().expectOne(`${BASE}/tax-returns/F200/2026-11/pay`);
    expect(request.request.body.amount).toBe('1040.00');
    expect(request.request.body.paymentAccountId).toBe('a1');
    request.flush(taxReturn({ status: 'PAID', canPay: false, canReopen: false, canFile: false, paidAt: '2026-12-13T11:00:00.000Z', paidDate: '2026-12-13', paidAmount: '1040.00' }));
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="tax-paid"]'))).toContain('Pagado');
  });

  it('asks for a reason of at least 10 characters to reopen', () => {
    const fixture = open(taxReturn({ status: 'FILED', canFile: false, canReopen: true, canEdit: false }));
    click(fixture, 'tax-reopen');
    const page = fixture.componentInstance as unknown as { reason: { set(v: string): void } };
    page.reason.set('corto');
    fixture.detectChanges();
    expect((el(fixture).querySelector('[data-testid="tax-reopen-confirm"]') as HTMLButtonElement).disabled).toBe(true);
    page.reason.set('Se corrigió una factura de compra');
    fixture.detectChanges();
    click(fixture, 'tax-reopen-confirm');
    const request = httpOf().expectOne(`${BASE}/tax-returns/F200/2026-11/reopen`);
    expect(request.request.body.reason).toBe('Se corrigió una factura de compra');
    request.flush(taxReturn());
  });

  it('shows the API error of an action inside the dialog', () => {
    const fixture = open();
    click(fixture, 'tax-file');
    (fixture.componentInstance as unknown as { orderNumber: { set(v: string): void } }).orderNumber.set('1');
    fixture.detectChanges();
    click(fixture, 'tax-file-confirm');
    httpOf().expectOne(`${BASE}/tax-returns/F200/2026-11/file`).flush({ code: 'VAT_PERIOD_NOT_CLOSED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="tax-action-error"]'))).toContain('Cierra el período del IVA');
  });

  it('hides the actions from whoever cannot manage taxes', () => {
    const fixture = open(taxReturn(), VIEWER);
    expect(el(fixture).querySelector('[data-testid="tax-file"]')).toBeNull();
  });

  it('shows the adjustments editor and the provision button on the yearly IUE', () => {
    const fixture = open(taxReturn({ form: 'F500', period: '2026', canProvision: true, canFile: false, figures: { accountingResult: '10000.00' } }), MANAGER, 'F500', '2026');
    expect(el(fixture).querySelector('[data-testid="tax-add-adjustment"]')).not.toBeNull();
    expect(el(fixture).querySelector('[data-testid="tax-provision"]')).not.toBeNull();
  });

  it('shows the "does not exist" state for an unknown form', () => {
    TestBed.configureTestingModule({ providers: [...accountingProviders(MANAGER), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ form: 'F999', period: '2026-11' }) } } }] });
    const fixture = TestBed.createComponent(TaxReturnPage);
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('Esa declaración no existe');
  });

  it('shows the no-permission state on a 403', () => {
    TestBed.configureTestingModule({ providers: [...accountingProviders([]), { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ form: 'F200', period: '2026-11' }) } } }] });
    const fixture = TestBed.createComponent(TaxReturnPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/tax-returns/F200/2026-11`).flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('No tienes permiso para ver esta declaración');
  });
});
