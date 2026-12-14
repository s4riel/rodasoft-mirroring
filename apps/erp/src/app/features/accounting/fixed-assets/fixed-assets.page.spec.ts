import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { FixedAssetsPage } from './fixed-assets.page';
import { assetRow, BASE, formContext, MANAGER, VIEWER } from './fixed-assets.testing';

describe('FixedAssetsPage', () => {
  function open(rows = [assetRow()], granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(FixedAssetsPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/fixed-assets/form-context`).flush(formContext());
    httpOf().expectOne((r) => r.url === `${BASE}/fixed-assets`).flush({ rows, total: rows.length, page: 1, pageSize: 25 });
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('lists the assets with their value, accumulated depreciation and book value', () => {
    const content = text(el(open()));
    expect(content).toContain('AF-0001');
    expect(content).toContain('Laptop de contabilidad');
    expect(content).toContain('Casa matriz');
    expect(content).toContain('4.800,00');
    expect(content).toContain('4.600,00');
    expect(content).toContain('Activo');
  });

  it('shows the empty state when there are no assets', () => {
    expect(el(open([])).querySelector('[data-testid="assets-empty"]')).not.toBeNull();
  });

  it('hides "Nuevo activo" from whoever cannot manage assets', () => {
    expect(el(open([assetRow()], VIEWER)).querySelector('[data-testid="assets-new"]')).toBeNull();
  });

  it('offers "Nuevo activo" to whoever manages assets', () => {
    expect(el(open()).querySelector('[data-testid="assets-new"]')).not.toBeNull();
  });

  it('filters by status through the API', () => {
    const fixture = open();
    const select = fixture.componentInstance as unknown as { status: { set(v: string): void }; filter(): void };
    select.status.set('SOLD');
    select.filter();
    const request = httpOf().expectOne((r) => r.url === `${BASE}/fixed-assets`);
    expect(request.request.params.get('status')).toBe('SOLD');
    request.flush({ rows: [], total: 0, page: 1, pageSize: 25 });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Ningún activo coincide');
  });

  it('shows the no-permission state on a 403', () => {
    TestBed.configureTestingModule({ providers: accountingProviders([]) });
    const fixture = TestBed.createComponent(FixedAssetsPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/fixed-assets/form-context`).flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    httpOf().expectOne((r) => r.url === `${BASE}/fixed-assets`).flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No tienes permiso para ver los activos fijos');
  });

  it('registers an asset bought with an invoice, taking the net value of the invoice', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="assets-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/fixed-assets/form-context`).flush(formContext());
    fixture.detectChanges();
    const dialog = fixture.debugElement.query((d) => d.name === 'rs-asset-form-dialog').componentInstance as Record<string, { set(v: unknown): void }> & { save(): void };
    dialog['name'].set('Laptop de contabilidad');
    dialog['categoryId'].set('c1');
    dialog['branchId'].set('br1');
    dialog['responsibleUserId'].set('u1');
    (dialog as unknown as { pickInvoice(id: string): void }).pickInvoice('pi1');
    dialog.save();
    const request = httpOf().expectOne(`${BASE}/fixed-assets`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({ acquisitionSource: 'PURCHASE_INVOICE', acquisitionValue: '4800.00', purchaseInvoiceId: 'pi1', acquisitionDate: '2026-10-15', categoryId: 'c1' });
  });
});
