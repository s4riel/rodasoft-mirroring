import { TestBed } from '@angular/core/testing';
import type { ParameterItem, ParametersResponse } from '@rodasoft/domain';
import { http as httpOf, settingsProviders, text } from '../settings.testing';
import { draftOf, inputOf, ParametersPage } from './parameters.page';

const item = (over: Partial<ParameterItem>): ParameterItem => ({
  key: 'inventory.allowNegativeStock',
  section: 'inventory',
  label: 'Permitir stock negativo',
  help: 'Si está activo, un movimiento puede dejar un almacén por debajo de cero.',
  control: 'switch',
  options: [],
  nullable: false,
  managedIn: null,
  unsupported: [],
  value: false,
  defaultValue: false,
  isDefault: true,
  ...over,
});

const RESPONSE: ParametersResponse = {
  sections: [
    {
      prefix: 'inventory',
      title: 'Inventario',
      items: [
        item({}),
        item({ key: 'inventory.import.maxRows', label: 'Filas máximas por importación', control: 'integer', value: 500, defaultValue: 500 }),
        item({ key: 'adjustments.approvalThresholdValue', label: 'Ajustes que necesitan aprobación', control: 'money', nullable: true, value: null, defaultValue: null }),
        item({ key: 'accounting.itRate', label: 'Tasa del IT', control: 'readonly', managedIn: { label: 'Contabilidad', route: '/accounting/settings' }, value: '3', defaultValue: '3' }),
      ],
    },
    {
      prefix: 'accounting',
      title: 'Contabilidad',
      items: [item({ key: 'inventory.skuPrefix', label: 'Prefijo del SKU', control: 'text', value: 'SKU', defaultValue: 'SKU' })],
    },
  ],
};

describe('ParametersPage', () => {
  async function open(granted?: readonly string[]) {
    TestBed.configureTestingModule({ providers: settingsProviders(granted) });
    const fixture = TestBed.createComponent(ParametersPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/parameters').flush(RESPONSE);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: Awaited<ReturnType<typeof open>>) => fixture.nativeElement as HTMLElement;
  afterEach(() => httpOf().verify());

  it('generates a section per module with the label and help of each parameter', async () => {
    const fixture = await open();
    const content = text(el(fixture));
    expect(content).toContain('Inventario');
    expect(content).toContain('Contabilidad');
    expect(content).toContain('Permitir stock negativo');
    expect(content).toContain('Filas máximas por importación');
  });

  it('links a parameter that another screen owns instead of editing it', async () => {
    const fixture = await open();
    expect(text(el(fixture))).toContain('Se cambia en Contabilidad');
    expect(el(fixture).querySelector('#p-accounting\\.itRate')).toBeNull();
  });

  it('keeps "Guardar sección" off until something changes, then sends only what changed', async () => {
    const fixture = await open();
    const save = el(fixture).querySelector('[data-testid="save-inventory"]') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const input = el(fixture).querySelector('[id="p-inventory.import.maxRows"]') as HTMLInputElement;
    input.value = '1000';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(save.disabled).toBe(false);
    save.click();
    const request = httpOf().expectOne('/api/v1/settings/parameters');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ values: { 'inventory.import.maxRows': 1000 } });
    request.flush(RESPONSE);
  });

  it('shows the refusal of the server under the section', async () => {
    const fixture = await open();
    const input = el(fixture).querySelector('[id="p-inventory.import.maxRows"]') as HTMLInputElement;
    input.value = '0';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="save-inventory"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/parameters').flush({ code: 'SETTING_INVALID', message: 'x' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('El valor del parámetro no es válido.');
  });

  it('goes back to the default of a parameter with "Restablecer"', async () => {
    const response: ParametersResponse = { sections: [{ ...RESPONSE.sections[0], items: [item({ value: true, isDefault: false })] }] };
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(ParametersPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/parameters').flush(response);
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="restore-inventory.allowNegativeStock"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/parameters');
    expect(request.request.body).toEqual({ reset: ['inventory.allowNegativeStock'] });
    request.flush(RESPONSE);
  });

});

describe('parameter values', () => {
  it('turns what the form holds into the value the server stores', () => {
    expect(inputOf(item({ control: 'intList', value: [30, 60] }), '15, 30 45')).toEqual([15, 30, 45]);
    expect(inputOf(item({ control: 'money', nullable: true }), '')).toBeNull();
    expect(inputOf(item({ control: 'money' }), '1500,50')).toBe('1500.50');
    expect(inputOf(item({ control: 'integer', nullable: true }), '')).toBeNull();
    expect(draftOf(item({ control: 'intList', value: [30, 60] }))).toBe('30, 60');
    expect(draftOf(item({ control: 'money', nullable: true, value: null }))).toBe('');
  });
});
