import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { AccountingSummary } from '@rodasoft/domain';
import { AccountingSummaryPage } from './summary.page';

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

const summary = (widgets: AccountingSummary['widgets']): AccountingSummary => ({ generatedAt: '2026-12-17T14:30:00Z', period: '2026-12', widgets });

async function open() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: '**', component: AccountingSummaryPage }])] });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl('/', AccountingSummaryPage);
  return { harness, http: TestBed.inject(HttpTestingController) };
}
const get = (http: HttpTestingController) => http.expectOne('/api/v1/accounting/summary');

describe('AccountingSummaryPage (HU-CON-35)', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('draws every widget the API sends, with the figures as the owners answered', async () => {
    const { harness, http } = await open();
    get(http).flush(
      summary([
        { key: 'cash-and-banks', kind: 'kpi', label: 'Caja y bancos', value: '800.00', href: '/accounting/banks' },
        { key: 'pending-postings', kind: 'count', label: 'Eventos en espera', count: 2, href: '/accounting/pending' },
        { key: 'upcoming-taxes', kind: 'taxes', label: 'Impuestos pendientes', href: '/accounting/taxes', items: [{ id: 't1', form: 'F200', period: '2026-12', dueDate: '2027-01-13', status: 'DUE_SOON' }, { id: 't2', form: 'F400', period: '2026-10', dueDate: '2026-11-13', status: 'OVERDUE' }] },
        { key: 'month-close', kind: 'close', label: 'Cierre del mes', period: '2026-12', status: 'OPEN', href: '/accounting/closings' },
      ]),
    );
    harness.detectChanges();

    const page = text(harness.routeNativeElement);
    expect(page).toContain('Caja y bancos');
    expect(page).toContain('Bs 800,00');
    expect(page).toContain('Eventos en espera');
    expect(page).toContain('F200Período 2026-12');
    expect(page).toContain('Por vencer');
    expect(page).toContain('1 vencido');
    expect(page).toContain('vence el 13/01/2027');
    expect(page).toContain('venció el 13/11/2026');
    expect(page).toContain('Abierto');
    expect(harness.routeNativeElement?.querySelector('[data-testid=summary-cash-and-banks]')?.getAttribute('href')).toBe('/accounting/banks');
  });

  it('a failed widget offers its own retry and the others stay', async () => {
    const { harness, http } = await open();
    get(http).flush(summary([{ key: 'payables', kind: 'kpi', label: 'Cuentas por pagar', value: '300.00', href: '/purchasing' }, { key: 'drafts', kind: 'error', label: 'Borradores' }]));
    harness.detectChanges();
    expect(text(harness.routeNativeElement)).toContain('Cuentas por pagar');
    expect(harness.routeNativeElement?.querySelector('[data-testid=summary-drafts-error]')).not.toBeNull();

    (harness.routeNativeElement?.querySelector('[data-testid=summary-drafts-error] button') as HTMLButtonElement).click();
    get(http).flush(summary([{ key: 'payables', kind: 'kpi', label: 'Cuentas por pagar', value: '300.00', href: '/purchasing' }, { key: 'drafts', kind: 'count', label: 'Borradores', count: 3, href: '/accounting/entries' }]));
    harness.detectChanges();

    expect(harness.routeNativeElement?.querySelector('[data-testid=summary-drafts-error]')).toBeNull();
    expect(text(harness.routeNativeElement?.querySelector('[data-testid=summary-drafts]'))).toContain('3');
  });

  it('shows the empty state when the API has nothing to show', async () => {
    const { harness, http } = await open();
    get(http).flush(summary([]));
    harness.detectChanges();

    expect(harness.routeNativeElement?.querySelector('[data-testid=summary-empty]')).not.toBeNull();
  });

  it('shows the error with a retry, and the no-permission state', async () => {
    const { harness, http } = await open();
    get(http).flush({ code: 'X', message: 'Falló' }, { status: 500, statusText: 'Server Error' });
    harness.detectChanges();
    (harness.routeNativeElement?.querySelector('[data-testid=summary-retry]') as HTMLButtonElement).click();
    get(http).flush({ code: 'FORBIDDEN', message: 'No' }, { status: 403, statusText: 'Forbidden' });
    harness.detectChanges();

    expect(text(harness.routeNativeElement)).toContain('No tienes permiso para ver el resumen');
  });
});
