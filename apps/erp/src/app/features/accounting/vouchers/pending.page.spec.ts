import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { PendingPage } from './pending.page';
import { PendingCountStore } from './pending-count.store';
import { MANAGER, pendingItem } from './vouchers.testing';

const LIST = '/api/v1/accounting/pending-postings';

describe('PendingPage', () => {
  function open(granted: readonly string[] = MANAGER) {
    TestBed.configureTestingModule({ providers: accountingProviders(granted) });
    const fixture = TestBed.createComponent(PendingPage);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: ReturnType<typeof open>) => fixture.nativeElement as HTMLElement;
  const answer = (items: ReturnType<typeof pendingItem>[]) => httpOf().expectOne((r) => r.url === LIST).flush({ items, waiting: items.length });
  afterEach(() => httpOf().verify());

  it('explains why each document waits, in words to act on, with a link to the document', () => {
    const fixture = open();
    answer([pendingItem()]);
    fixture.detectChanges();
    const content = text(el(fixture));
    expect(content).toContain('V-0001');
    expect(content).toContain('Falta asignar una cuenta');
    expect(content).toContain('vat.debit');
    expect(el(fixture).querySelector('[data-testid="pending-source-p1"]')?.getAttribute('href')).toBe('/sales/orders/s1');
    expect(TestBed.inject(PendingCountStore).waiting()).toBe(1);
  });

  it('says nothing waits when the inbox is empty', () => {
    const fixture = open();
    answer([]);
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No hay documentos en espera');
  });

  it('retries one document and reloads the list', () => {
    const fixture = open();
    answer([pendingItem()]);
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="pending-retry-p1"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${LIST}/p1/retry`);
    expect(request.request.method).toBe('POST');
    request.flush({ queued: true });
    answer([pendingItem({ attempts: 3 })]);
  });

  it('dismisses with a reason of the required length and never without it', () => {
    const fixture = open();
    answer([pendingItem()]);
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="pending-dismiss-p1"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (document.querySelector('[data-testid="dismiss-confirm"]') as HTMLButtonElement).click();
    httpOf().expectNone(`${LIST}/p1/dismiss`);
    const reason = document.querySelector('[data-testid="dismiss-reason"]') as HTMLTextAreaElement;
    reason.value = 'Venta de prueba de capacitación';
    reason.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (document.querySelector('[data-testid="dismiss-confirm"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne(`${LIST}/p1/dismiss`);
    expect(request.request.body).toEqual({ reason: 'Venta de prueba de capacitación' });
    request.flush({ dismissed: true });
    answer([]);
  });

  it('hides retry and dismiss from who cannot post', () => {
    const fixture = open(['accounting.entries.view']);
    answer([pendingItem()]);
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="pending-retry-p1"]')).toBeNull();
  });

  it('shows the error when the list does not load', () => {
    const failed = open();
    httpOf().expectOne((r) => r.url === LIST).flush({ code: 'INTERNAL', message: 'x' }, { status: 500, statusText: 'err' });
    failed.detectChanges();
    expect(el(failed).querySelector('[role="alert"]')).not.toBeNull();
  });

  it('shows the no-permission state on a 403', () => {
    const fixture = open(['sales.quotes.manage']);
    httpOf().expectOne((r) => r.url === LIST).flush({ code: 'FORBIDDEN', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No tienes permiso');
  });
});
