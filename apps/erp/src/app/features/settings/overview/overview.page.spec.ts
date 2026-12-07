import { TestBed } from '@angular/core/testing';
import { http as httpOf, settingsProviders, text } from '../settings.testing';
import { OverviewPage } from './overview.page';

describe('OverviewPage', () => {
  async function open() {
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(OverviewPage);
    fixture.detectChanges();
    httpOf()
      .expectOne('/api/v1/settings/overview')
      .flush({
        items: [
          { key: 'company', title: 'Datos de la empresa', status: 'COMPLETE', detail: 'Razón social, NIT y contacto cargados.', link: '/settings/company', linkLabel: 'Ver empresa' },
          { key: 'siat', title: 'Facturación SIAT', status: 'PENDING', detail: 'Falta conectar el SIAT.', link: '/invoicing/settings', linkLabel: 'Configurar SIAT' },
          { key: 'numbering', title: 'Numeración', status: 'ATTENTION', detail: 'Hay series sin revisar.', link: '/settings/numbering', linkLabel: 'Ver numeración' },
        ],
      });
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => httpOf().verify());

  it('lists what is ready and what is missing, each with its link', async () => {
    const fixture = await open();
    const content = text(fixture.nativeElement);
    expect(content).toContain('Datos de la empresa');
    expect(content).toContain('Completo');
    expect(content).toContain('Pendiente');
    expect(content).toContain('Requiere atención');
    expect(content).toContain('2 puntos por revisar.');
    const link = (fixture.nativeElement as HTMLElement).querySelector('[data-testid="overview-siat"] a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/invoicing/settings');
  });
});
