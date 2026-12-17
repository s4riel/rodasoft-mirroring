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
  unit: null,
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
        item({ key: 'inventory.import.maxRows', label: 'Filas máximas por importación', control: 'integer', unit: 'filas', value: 500, defaultValue: 500 }),
        item({ key: 'adjustments.approvalThresholdValue', label: 'Ajustes que necesitan aprobación', control: 'money', unit: 'Bs', nullable: true, value: null, defaultValue: null }),
        item({ key: 'inventory.import.createMissingBrands', label: 'Crear las marcas nuevas al importar', control: 'switch', unsupported: [true] }),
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

  const type = (fixture: Awaited<ReturnType<typeof open>>, id: string, value: string) => {
    const input = el(fixture).querySelector(`[id="${id}"]`) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const tabs = (fixture: Awaited<ReturnType<typeof open>>) => Array.from(el(fixture).querySelectorAll('[role="tab"]')) as HTMLButtonElement[];

  it('shows one module at a time, in tabs, with the label and the help of each parameter', async () => {
    const fixture = await open();
    expect(tabs(fixture).map((tab) => text(tab))).toEqual(['Inventario', 'Contabilidad']);
    const content = text(el(fixture));
    expect(content).toContain('Permitir stock negativo');
    expect(content).toContain('Si está activo, un movimiento puede dejar un almacén por debajo de cero.');
    expect(content).toContain('Filas máximas por importación');
    expect(content).not.toContain('Prefijo del SKU');
    tabs(fixture)[1].click();
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('Prefijo del SKU');
    expect(text(el(fixture))).not.toContain('Permitir stock negativo');
  });

  it('sizes each control to its type and writes the unit after a number', async () => {
    const fixture = await open();
    const rows = (key: string) => el(fixture).querySelector(`[data-testid="param-${key}"]`) as HTMLElement;
    expect(rows('inventory.import.maxRows').querySelector('.control')?.getAttribute('data-size')).toBe('sm');
    expect(rows('inventory.import.maxRows').querySelector('.unit')?.textContent).toBe('filas');
    expect(rows('inventory.allowNegativeStock').querySelector('.control')?.getAttribute('data-size')).toBe('auto');
    expect(rows('inventory.allowNegativeStock').querySelector('rs-switch')).not.toBeNull();
    expect(rows('adjustments.approvalThresholdValue').querySelector('rs-money-input')).not.toBeNull();
    expect(rows('adjustments.approvalThresholdValue').querySelector('.unit')?.textContent).toBe('Bs');
    // the label is bound to its control
    expect(rows('inventory.import.maxRows').querySelector('label')?.getAttribute('for')).toBe('p-inventory.import.maxRows');
  });

  it('links a parameter that another screen owns instead of editing it', async () => {
    const fixture = await open();
    expect(text(el(fixture))).toContain('Se cambia en Contabilidad');
    expect(el(fixture).querySelector('#p-accounting\\.itRate')).toBeNull();
  });

  it('keeps the parameters that are not available yet in a collapsed "Próximamente" group, with no switch to flip', async () => {
    const fixture = await open();
    expect(text(el(fixture))).toContain('Próximamente (1)');
    const soon = el(fixture).querySelector('[data-testid="param-inventory.import.createMissingBrands"]');
    expect(soon).toBeNull();
    expect(el(fixture).querySelector('#p-inventory\\.import\\.createMissingBrands')).toBeNull();
  });

  it('shows the save bar only while something changed, and sends only what changed', async () => {
    const fixture = await open();
    expect(el(fixture).querySelector('[data-testid="save-inventory"]')).toBeNull();
    expect(text(el(fixture))).not.toContain('Tienes cambios sin guardar');
    type(fixture, 'p-inventory.import.maxRows', '1000');
    expect(text(el(fixture))).toContain('Tienes cambios sin guardar');
    expect(text(el(fixture))).toContain('Sin guardar');
    (el(fixture).querySelector('[data-testid="save-inventory"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/parameters');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ values: { 'inventory.import.maxRows': 1000 } });
    request.flush(RESPONSE);
    fixture.detectChanges();
    expect(el(fixture).querySelector('[data-testid="save-inventory"]')).toBeNull();
  });

  it('discards the edits of a module', async () => {
    const fixture = await open();
    type(fixture, 'p-inventory.import.maxRows', '1000');
    (el(fixture).querySelector('[data-testid="discard-inventory"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect((el(fixture).querySelector('[id="p-inventory.import.maxRows"]') as HTMLInputElement).value).toBe('500');
    expect(el(fixture).querySelector('[data-testid="save-inventory"]')).toBeNull();
  });

  it('shows the refusal of the server under the module', async () => {
    const fixture = await open();
    type(fixture, 'p-inventory.import.maxRows', '0');
    (el(fixture).querySelector('[data-testid="save-inventory"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/parameters').flush({ code: 'SETTING_INVALID', message: 'x' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('El valor del parámetro no es válido.');
  });

  it('shows the default and "Restablecer" only for a value that differs from it, and highlights it', async () => {
    const fixture = await open();
    const row = () => el(fixture).querySelector('[data-testid="param-inventory.import.maxRows"]') as HTMLElement;
    expect(row().querySelector('.restore')).toBeNull();
    expect(row().classList.contains('modified')).toBe(false);
    type(fixture, 'p-inventory.import.maxRows', '1000');
    expect(row().classList.contains('modified')).toBe(true);
    expect(text(row().querySelector('.default'))).toContain('Por defecto: 500 filas');
    // typed but not saved: "Restablecer" only puts the default back in the field
    (row().querySelector('.restore') as HTMLButtonElement).click();
    fixture.detectChanges();
    httpOf().expectNone('/api/v1/settings/parameters');
    expect((el(fixture).querySelector('[id="p-inventory.import.maxRows"]') as HTMLInputElement).value).toBe('500');
    expect(row().querySelector('.restore')).toBeNull();
  });

  it('goes back to the default of a saved parameter right away with "Restablecer"', async () => {
    const response: ParametersResponse = { sections: [{ ...RESPONSE.sections[0], items: [item({ value: true, isDefault: false })] }] };
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(ParametersPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/parameters').flush(response);
    fixture.detectChanges();
    (el(fixture).querySelector('[data-testid="param-inventory.allowNegativeStock"] .restore') as HTMLButtonElement).click();
    const request = httpOf().expectOne('/api/v1/settings/parameters');
    expect(request.request.body).toEqual({ reset: ['inventory.allowNegativeStock'] });
    request.flush(RESPONSE);
  });

  it('keeps the edits of other parameters when one is restored', async () => {
    const saved = item({ value: true, isDefault: false });
    const response: ParametersResponse = { sections: [{ prefix: 'inventory', title: 'Inventario', items: [saved, RESPONSE.sections[0].items[1]] }] };
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(ParametersPage);
    fixture.detectChanges();
    httpOf().expectOne('/api/v1/settings/parameters').flush(response);
    fixture.detectChanges();
    type(fixture, 'p-inventory.import.maxRows', '1000');
    (el(fixture).querySelector('[data-testid="param-inventory.allowNegativeStock"] .restore') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/parameters').flush({ sections: [{ ...response.sections[0], items: [item({}), response.sections[0].items[1]] }] });
    fixture.detectChanges();
    expect((el(fixture).querySelector('[id="p-inventory.import.maxRows"]') as HTMLInputElement).value).toBe('1000');
  });

  it('finds a parameter by name in every module, ignoring accents and case', async () => {
    const fixture = await open();
    const search = el(fixture).querySelector('[data-testid="param-search"]') as HTMLInputElement;
    search.value = 'PREFIJO';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el(fixture).querySelector('[role="tab"]')).toBeNull();
    expect(text(el(fixture))).toContain('Contabilidad');
    expect(text(el(fixture))).toContain('Prefijo del SKU');
    expect(text(el(fixture))).not.toContain('Filas máximas por importación');
    search.value = 'zzz';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(text(el(fixture))).toContain('No encontramos ese parámetro');
  });

  it('asks before leaving with unsaved changes, and lets go when there are none', async () => {
    const fixture = await open();
    const page = fixture.componentInstance;
    expect(page.confirmLeave()).toBe(true);
    type(fixture, 'p-inventory.import.maxRows', '1000');
    const answer = page.confirmLeave() as Promise<boolean>;
    fixture.detectChanges();
    expect(text(document.body)).toContain('¿Salir sin guardar?');
    (document.querySelector('[data-testid="leave-stay"]') as HTMLButtonElement).click();
    await expect(answer).resolves.toBe(false);
    const again = page.confirmLeave() as Promise<boolean>;
    fixture.detectChanges();
    (document.querySelector('[data-testid="leave-confirm"]') as HTMLButtonElement).click();
    await expect(again).resolves.toBe(true);
  });

  it('shows the parameters without a way to edit them to who may only read', async () => {
    const fixture = await open(['settings.company.view']);
    expect((el(fixture).querySelector('[id="p-inventory.import.maxRows"]') as HTMLInputElement).disabled).toBe(true);
    expect(el(fixture).querySelector('rs-save-bar')).toBeNull();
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
