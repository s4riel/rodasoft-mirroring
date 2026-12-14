import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { BASE, calendar, calendarItem, MANAGER } from './taxes.testing';
import { TaxesPage } from './taxes.page';

describe('TaxesPage', () => {
  function open(items = [calendarItem(), calendarItem({ form: 'F400', status: 'PAID', state: 'PAID', days: -20, amountToPay: '300.00' })]) {
    TestBed.configureTestingModule({ providers: accountingProviders(MANAGER) });
    const fixture = TestBed.createComponent(TaxesPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/taxes/calendar`).flush(calendar(items));
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => httpOf().verify());

  it('lists the obligations with their due date and status', () => {
    const content = text(open().nativeElement);
    expect(content).toContain('F-200');
    expect(content).toContain('Noviembre 2026');
    expect(content).toContain('F-400');
    expect(content).toContain('Pagado');
  });

  it('links each obligation to its return', () => {
    const link = (open().nativeElement as HTMLElement).querySelector('a[href="/accounting/taxes/F200/2026-11"]');
    expect(link).not.toBeNull();
  });

  it('shows the upcoming obligations', () => {
    expect(text((open().nativeElement as HTMLElement).querySelector('[data-testid="tax-upcoming"]'))).toContain('F-200');
  });

  it('shows the no-permission state on a 403', () => {
    TestBed.configureTestingModule({ providers: accountingProviders([]) });
    const fixture = TestBed.createComponent(TaxesPage);
    fixture.detectChanges();
    httpOf().expectOne((r) => r.url === `${BASE}/taxes/calendar`).flush({ code: 'FORBIDDEN', message: 'no' }, { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    expect(text(fixture.nativeElement)).toContain('No tienes permiso');
  });
});
