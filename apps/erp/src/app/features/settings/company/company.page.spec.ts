import { TestBed } from '@angular/core/testing';
import type { SettingsCompany } from '@rodasoft/domain';
import { http as httpOf, settingsProviders, text } from '../settings.testing';
import { CompanyPage } from './company.page';

const company = (over: Partial<SettingsCompany> = {}): SettingsCompany => ({
  id: 'c1',
  slug: 'rodalaser',
  brand: 'rodalaser',
  legalName: 'Rodalaser S.R.L.',
  tradeName: 'Rodalaser',
  nit: '1020304050',
  phone: null,
  email: null,
  address: null,
  hasLogo: false,
  nitLocked: false,
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

describe('CompanyPage (HU-CFG-01)', () => {
  async function open(data: SettingsCompany, granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: settingsProviders(granted) });
    const fixture = TestBed.createComponent(CompanyPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/company').flush(data);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  const fill = (fixture: Awaited<ReturnType<typeof open>>, testId: string, value: string) => {
    const input = el(fixture).querySelector(`[data-testid="${testId}"]`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  afterEach(() => httpOf().verify());

  it('shows the data of the company, with the URL and the brand as read-only text', async () => {
    const fixture = await open(company());
    expect((el(fixture).querySelector('[data-testid="company-legal"]') as HTMLInputElement).value).toBe('Rodalaser S.R.L.');
    expect(text(el(fixture))).toContain('rodalaser');
  });

  it('saves the edited data', async () => {
    const fixture = await open(company());
    fill(fixture, 'company-trade', 'Roda Láser');
    fill(fixture, 'company-phone', '70000000');
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="company-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/company');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toMatchObject({ tradeName: 'Roda Láser', phone: '70000000', nit: '1020304050', email: null });
    request.flush(company({ tradeName: 'Roda Láser' }));
  });

  it('asks for a valid NIT and e-mail before saving', async () => {
    const fixture = await open(company());
    fill(fixture, 'company-nit', '12');
    fill(fixture, 'company-email', 'no-es-un-correo');
    (el(fixture).querySelector('[data-testid="company-save"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('El NIT lleva entre 5 y 15 dígitos.');
    expect(text(el(fixture))).toContain('Escribe un correo válido.');
    httpOf().expectNone('/api/v1/settings/company');
  });

  it('locks the NIT once invoicing is in production and does not send it', async () => {
    const fixture = await open(company({ nitLocked: true }));
    const nit = el(fixture).querySelector('[data-testid="company-nit"]') as HTMLInputElement;
    expect(nit.disabled).toBe(true);
    expect(text(el(fixture))).toContain('la facturación ya está en producción');
    (el(fixture).querySelector('[data-testid="company-save"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/company');
    expect('nit' in request.request.body).toBe(false);
    request.flush(company({ nitLocked: true }));
  });

  it('is read-only for who cannot edit the company', async () => {
    const fixture = await open(company(), ['settings.company.view']);
    expect(el(fixture).querySelector('[data-testid="company-save"]')).toBeNull();
  });
});
