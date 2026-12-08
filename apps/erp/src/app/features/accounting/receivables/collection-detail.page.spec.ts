import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { CollectionDetailPage } from './collection-detail.page';
import { BASE, collection, COLLECTOR, routeWith, VIEWER } from './receivables.testing';

describe('CollectionDetailPage', () => {
  function open(granted: readonly string[] = COLLECTOR, detail = collection()) {
    TestBed.configureTestingModule({ providers: [...accountingProviders(granted), routeWith({ id: 'col1' })] });
    const fixture = TestBed.createComponent(CollectionDetailPage);
    fixture.detectChanges();
    httpOf().expectOne(`${BASE}/collections/col1`).flush(detail);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows how it was paid, where the cash went and that the entry is waiting', () => {
    const fixture = open();
    expect(text(el(fixture).querySelector('[data-testid="collection-shift"]'))).toBe('Turno T-0001');
    expect(text(el(fixture).querySelector('[data-testid="collection-entry"]'))).toContain('En espera');
    expect(text(el(fixture))).toContain('Efectivo');
  });

  it('says "Caja general" when the cash did not go into a shift', () => {
    const fixture = open(COLLECTOR, collection({ shift: null }));
    expect(text(el(fixture).querySelector('[data-testid="collection-shift"]'))).toBe('Caja general');
  });

  it('cancels with a reason of at least ten characters, sending the version it saw', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="collection-cancel"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const confirm = () => el(fixture).querySelector('[data-testid="collection-cancel-confirm"]') as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    const reason = el(fixture).querySelector('[data-testid="collection-cancel-reason"]') as HTMLTextAreaElement;
    reason.value = 'Cobro duplicado por error';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    confirm().click();
    const request = httpOf().expectOne(`${BASE}/collections/col1/cancel`);
    expect(request.request.body).toEqual({ reason: 'Cobro duplicado por error', expectedUpdatedAt: '2026-12-07T15:00:00.000Z' });
    request.flush(collection({ status: 'CANCELLED', canCancel: false, cancelReason: 'Cobro duplicado por error', cancelledAt: '2026-12-07T16:00:00.000Z' }));
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="collection-status"]'))).toBe('Anulado');
    expect(el(fixture).querySelector('[data-testid="collection-cancel"]')).toBeNull();
  });

  it('shows the message when the cash shift is already closed', () => {
    const fixture = open();
    (el(fixture).querySelector('[data-testid="collection-cancel"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const reason = el(fixture).querySelector('[data-testid="collection-cancel-reason"]') as HTMLTextAreaElement;
    reason.value = 'Cobro duplicado por error';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="collection-cancel-confirm"]') as HTMLButtonElement).click();
    httpOf().expectOne(`${BASE}/collections/col1/cancel`).flush({ code: 'CASH_SHIFT_CLOSED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(el(fixture).querySelector('[data-testid="collection-cancel-error"]'))).toContain('turno de caja');
  });

  it('hides "Anular" from who can only view', () => {
    const fixture = open(VIEWER);
    expect(el(fixture).querySelector('[data-testid="collection-cancel"]')).toBeNull();
    expect(el(fixture).querySelector('[data-testid="collection-print"]')).not.toBeNull();
  });
});
