import { TestBed } from '@angular/core/testing';
import { http as httpOf, settingsProviders, text } from '../settings.testing';
import { TaxesPage } from './taxes.page';

describe('TaxesPage (HU-CFG-03)', () => {
  async function open(granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: settingsProviders(granted) });
    const fixture = TestBed.createComponent(TaxesPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/taxes').flush({ baseCurrency: 'BOB', vatRate: '13', itRate: '3' });
    httpOf()
      .expectOne('/api/v1/settings/taxes/exchange-rates')
      .flush([{ date: '2026-12-01', currency: 'USD', rate: '6.9600', createdByName: 'Ana Contadora' }]);
    httpOf().expectOne('/api/v1/settings/taxes/exchange-rates/effective').flush({ date: '2026-12-02', currency: 'USD', rate: '6.9600', rateDate: '2026-12-01', source: 'RATE' });
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('shows the base currency, the taxes and the rate in force', async () => {
    const fixture = await open();
    const content = text(el(fixture));
    expect(content).toContain('BOB');
    expect(content).toContain('13 %');
    expect(content).toContain('3 %');
    expect(content).toContain('Bs 6,9600');
    expect(content).toContain('Del 01/12/2026');
    expect(content).toContain('Ana Contadora');
  });

  it('registers the rate of a day with a dot decimal', async () => {
    const fixture = await open();
    (el(fixture).querySelector('[data-testid="rates-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const date = document.querySelector('[data-testid="rate-date"]') as HTMLInputElement;
    date.value = '2026-12-02';
    date.dispatchEvent(new Event('input'));
    const rate = document.querySelector('[data-testid="rate-value"]') as HTMLInputElement;
    rate.value = '6,9700';
    rate.dispatchEvent(new Event('input'));
    (document.querySelector('[data-testid="rate-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/taxes/exchange-rates/2026-12-02');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ rate: '6.9700' });
    request.flush({ date: '2026-12-02', currency: 'USD', rate: '6.9700', createdByName: null });
    httpOf().expectOne('/api/v1/settings/taxes').flush({ baseCurrency: 'BOB', vatRate: '13', itRate: '3' });
    httpOf().expectOne('/api/v1/settings/taxes/exchange-rates').flush([]);
    httpOf().expectOne('/api/v1/settings/taxes/exchange-rates/effective').flush({ date: '2026-12-02', currency: 'USD', rate: '6.9700', rateDate: '2026-12-02', source: 'RATE' });
  });

  it('asks for a rate above zero', async () => {
    const fixture = await open();
    (el(fixture).querySelector('[data-testid="rates-new"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    (document.querySelector('[data-testid="rate-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('Escribe un tipo de cambio mayor que cero.');
  });

  it('hides "Registrar tipo de cambio" from who cannot manage taxes', async () => {
    const fixture = await open(['settings.taxes.view']);
    expect(el(fixture).querySelector('[data-testid="rates-new"]')).toBeNull();
  });
});
