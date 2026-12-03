import { TestBed } from '@angular/core/testing';
import type { NumberingSeries } from '@rodasoft/domain';
import { http as httpOf, settingsProviders, text } from '../settings.testing';
import { NumberingPage } from './numbering.page';

const series = (over: Partial<NumberingSeries> = {}): NumberingSeries => ({
  key: 'sales.quote',
  module: 'SALES',
  label: 'Cotización',
  prefix: 'COT',
  padding: 6,
  last: 41,
  next: 42,
  example: 'COT-000042',
  readOnly: false,
  link: null,
  defaultPrefix: 'COT',
  defaultPadding: 6,
  ...over,
});
const INVOICES = series({ key: null, module: 'INVOICING', label: 'Factura SIAT', readOnly: true, link: '/invoicing', example: '—' });

describe('NumberingPage (HU-CFG-04)', () => {
  async function open(items: NumberingSeries[], granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: settingsProviders(granted) });
    const fixture = TestBed.createComponent(NumberingPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/numbering').flush(items);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  const fill = (testId: string, value: string) => {
    const input = document.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  afterEach(() => httpOf().verify());

  it('lists the series with the next number and sends the read-only ones to their module', async () => {
    const fixture = await open([series(), INVOICES]);
    const content = text(el(fixture));
    expect(content).toContain('Cotización');
    expect(content).toContain('COT-000042');
    expect(content).toContain('Factura SIAT');
    expect(content).toContain('Se numera en su módulo');
    expect(el(fixture).querySelectorAll('[data-testid^="numbering-edit-"]').length).toBe(1);
  });

  it('previews the number and saves prefix, digits and next number', async () => {
    const fixture = await open([series()]);
    (el(fixture).querySelector('[data-testid="numbering-edit-sales.quote"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    fill('numbering-prefix', 'pr');
    fill('numbering-padding', '4');
    fill('numbering-next', '100');
    fixture.detectChanges();
    expect(text(document.body)).toContain('PR0100');
    (document.querySelector('[data-testid="numbering-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/numbering/sales.quote');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ prefix: 'PR', padding: 4, next: 100 });
    request.flush(series());
    httpOf().expectOne('/api/v1/settings/numbering').flush([series()]);
  });

  it('refuses a next number that does not go past the last one used, without asking the server', async () => {
    const fixture = await open([series()]);
    (el(fixture).querySelector('[data-testid="numbering-edit-sales.quote"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    fill('numbering-next', '41');
    (document.querySelector('[data-testid="numbering-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(document.body)).toContain('Debe ser mayor al último emitido (41).');
    httpOf().expectNone('/api/v1/settings/numbering/sales.quote');
  });

  it('shows the server refusal when the series moved meanwhile', async () => {
    const fixture = await open([series()]);
    (el(fixture).querySelector('[data-testid="numbering-edit-sales.quote"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    fill('numbering-next', '50');
    (document.querySelector('[data-testid="numbering-save"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/numbering/sales.quote').flush({ code: 'SEQUENCE_BACKWARDS', message: 'x' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('El siguiente número debe ser mayor al último emitido.');
  });

  it('hides "Editar" from who cannot manage numbering', async () => {
    const fixture = await open([series()], ['settings.company.view']);
    expect(el(fixture).querySelector('[data-testid="numbering-edit-sales.quote"]')).toBeNull();
  });
});
