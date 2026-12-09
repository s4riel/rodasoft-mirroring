import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { BankMovementsPage } from './bank-movements.page';
import { BASE, banksResponse, MANAGER, movement } from './banks.testing';

describe('BankMovementsPage', () => {
  function open(rows = [movement()], granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(BankMovementsPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/bank-accounts`).flush(banksResponse());
    httpOf().expectOne((r) => r.url === `${BASE}/bank-movements`).flush({ rows, total: rows.length, page: 1, pageSize: 25 });
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows "Contabilizando…" instead of "Anular" for a movement whose entry is not booked yet', () => {
    const fixture = open([movement({ booked: false }), movement({ id: 'm2', number: 'MB-0002' })]);
    expect(el(fixture).querySelector('[data-testid="movement-cancel-MB-0001"]')).toBeNull();
    expect(text(el(fixture).querySelector('[data-testid="movement-booking-MB-0001"]'))).toBe('Contabilizando…');
    expect(el(fixture).querySelector('[data-testid="movement-cancel-MB-0002"]')).not.toBeNull();
  });

  it('lists the movements with their type, account and amount', () => {
    const content = text(el(open([movement(), movement({ id: 'm2', number: 'MB-0002', type: 'TRANSFER', counterBankAccount: { id: 'b2', name: 'Cuenta Mercantil', currency: 'BOB' } })])));
    expect(content).toContain('MB-0001');
    expect(content).toContain('Depósito');
    expect(content).toContain('Cuenta Unión → Cuenta Mercantil');
    expect(content).toContain('BOB 300,00');
  });

  it('shows the empty state', () => {
    expect(el(open([])).querySelector('[data-testid="movements-empty"]')).not.toBeNull();
  });

  it('cancels a movement with a reason, sending the updatedAt that was read', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="movement-cancel-MB-0001"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const reason = document.querySelector('[data-testid="movement-cancel-reason"]') as HTMLInputElement;
    reason.value = 'Se registró en la cuenta equivocada';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (document.querySelector('[data-testid="movement-cancel-confirm"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/bank-movements/m1`).flush({ ...movement(), updatedAt: '2026-12-05T10:00:00.000Z' });
    const request = httpOf().expectOne(`${BASE}/bank-movements/m1/cancel`);
    expect(request.request.body).toEqual({ reason: 'Se registró en la cuenta equivocada', expectedUpdatedAt: '2026-12-05T10:00:00.000Z' });
    request.flush({});
    httpOf().expectOne((r) => r.url === `${BASE}/bank-movements`).flush({ rows: [], total: 0, page: 1, pageSize: 25 });
  });

  it('keeps the dialog open with the Spanish refusal when the movement is already reconciled', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="movement-cancel-MB-0001"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const reason = document.querySelector('[data-testid="movement-cancel-reason"]') as HTMLInputElement;
    reason.value = 'Error de digitación';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (document.querySelector('[data-testid="movement-cancel-confirm"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/bank-movements/m1`).flush({ ...movement(), updatedAt: '2026-12-05T10:00:00.000Z' });
    httpOf().expectOne(`${BASE}/bank-movements/m1/cancel`).flush({ code: 'MOVEMENT_RECONCILED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.querySelector('[data-testid="movement-cancel-error"]'))).toContain('conciliado en un mes cerrado');
  });

  it('offers no cancel button on a movement that is already cancelled', () => {
    const fixture = open([movement({ status: 'CANCELLED' })]);
    expect(el(fixture).querySelector('[data-testid="movement-cancel-MB-0001"]')).toBeNull();
  });
});
