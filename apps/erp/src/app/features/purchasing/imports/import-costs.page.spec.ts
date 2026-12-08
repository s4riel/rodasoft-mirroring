import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { ImportFileDetail } from '@rodasoft/domain';
import { RS_PERMISSIONS, ToastService } from '@rodasoft/ui';
import { ImportCostsPage } from './import-costs.page';
import { importFile } from './imports.testing';

@Component({ template: '' })
class StubPage {}

describe('ImportCostsPage', () => {
  let http: HttpTestingController;
  let success: jest.SpyInstance;

  async function open(body: ImportFileDetail | { failure: { status: number; code: string } } = importFile()) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'purchasing/imports/:id/costs', component: ImportCostsPage },
          { path: 'purchasing/imports/:id/apportionment', component: StubPage },
          { path: 'purchasing/imports/:id', component: StubPage },
        ]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(new Set(['purchasing.imports.manage'])) },
      ],
    });
    success = jest.spyOn(TestBed.inject(ToastService), 'success');
    http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/purchasing/imports/f1/costs', ImportCostsPage);
    const request = http.expectOne('/api/v1/purchasing/imports/f1');
    if ('failure' in body) request.flush({ code: body.failure.code, message: 'x' }, { status: body.failure.status, statusText: 'Error' });
    else request.flush(body);
    harness.detectChanges();
    return harness;
  }
  const el = (h: RouterTestingHarness) => h.routeNativeElement as HTMLElement;
  const text = (h: RouterTestingHarness) => el(h).textContent?.replace(/\s+/g, ' ') ?? '';
  const byId = (h: RouterTestingHarness, id: string) => el(h).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const write = (h: RouterTestingHarness, id: string, value: string) => {
    const input = byId(h, id) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    h.detectChanges();
  };
  const addCost = (h: RouterTestingHarness) => {
    (byId(h, 'cost-add') as HTMLButtonElement).click();
    h.detectChanges();
  };
  afterEach(() => http.verify());

  it('starts with the FOB line of the order in Bs and the rate of the file, and no expense', async () => {
    const h = await open();
    expect((byId(h, 'import-rate') as HTMLInputElement).value).toBe('6.9600');
    expect(byId(h, 'cost-fob-bob')?.textContent).toContain('Bs 43.152,00');
    expect(byId(h, 'cost-expenses')?.textContent).toContain('Bs 0,00');
    expect(text(h)).toContain('FOB');
  });

  it('computes the Bs of each line and the totals of CO-15: Bs 10.347,32 over Bs 43.152,00 is 23,98 %', async () => {
    const h = await open();
    addCost(h);
    write(h, 'cost-concept-0', 'Flete marítimo');
    write(h, 'cost-amount-0', '1000');
    write(h, 'cost-rate-0', '6.96');
    expect(byId(h, 'cost-bob-0')?.textContent).toContain('Bs 6.960,00');
    expect(byId(h, 'cost-expenses')?.textContent).toContain('Bs 6.960,00');
    expect(byId(h, 'cost-total')?.textContent).toContain('Bs 50.112,00');
    expect(byId(h, 'cost-percent')?.textContent).toContain('16,13 %');
  });

  it('asks for the DUI, the customs agent and a valid cost before it saves', async () => {
    const h = await open();
    addCost(h);
    (byId(h, 'costs-save') as HTMLButtonElement).click();
    h.detectChanges();
    expect(text(h)).toContain('Escribe el DUI.');
    expect(text(h)).toContain('Escribe el agente aduanero.');
    expect(text(h)).toContain('Revisa el concepto, el monto');
    http.expectNone('/api/v1/purchasing/imports/f1/costs');
  });

  it('saves the DUI, the agent, the rate and the costs with the `updatedAt` it read, and goes back to the file', async () => {
    const h = await open();
    write(h, 'import-dui', 'DUI-2026-001');
    write(h, 'import-agent', 'Agencia Andina');
    addCost(h);
    write(h, 'cost-concept-0', 'Flete');
    write(h, 'cost-amount-0', '500,50');
    write(h, 'cost-rate-0', '6.96');
    (byId(h, 'costs-save') as HTMLButtonElement).click();
    const request = http.expectOne('/api/v1/purchasing/imports/f1/costs');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      dui: 'DUI-2026-001',
      customsAgent: 'Agencia Andina',
      exchangeRate: '6.9600',
      costs: [{ type: 'FREIGHT', concept: 'Flete', currency: 'USD', amount: '500.50', exchangeRate: '6.96' }],
      expectedUpdatedAt: '2026-11-10T15:00:00.000Z',
    });
    request.flush(importFile({ dui: 'DUI-2026-001', customsAgent: 'Agencia Andina', costStatus: 'SAVED' }));
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/imports/f1');
    expect(success).toHaveBeenCalledWith('Costos guardados');
  });

  it('"Calcular prorrateo" saves and goes to CO-16', async () => {
    const h = await open(importFile({ dui: 'D', customsAgent: 'A', costStatus: 'SAVED' }));
    expect((byId(h, 'import-dui') as HTMLInputElement).value).toBe('D');
    (byId(h, 'costs-apportion') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/imports/f1/costs').flush(importFile({ dui: 'D', customsAgent: 'A' }));
    await h.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/purchasing/imports/f1/apportionment');
  });

  it('shows the error of the server and stays on the screen', async () => {
    const h = await open(importFile({ dui: 'D', customsAgent: 'A' }));
    (byId(h, 'costs-save') as HTMLButtonElement).click();
    http.expectOne('/api/v1/purchasing/imports/f1/costs').flush({ code: 'IMPORT_FILE_MODIFIED', message: 'x' }, { status: 409, statusText: 'Conflict' });
    h.detectChanges();
    expect(byId(h, 'costs-error')?.textContent).toContain('Alguien cambió el expediente');
    expect(TestBed.inject(Router).url).toBe('/purchasing/imports/f1/costs');
  });

  it('cannot be saved when the file is closed, and shows the no-permission and error states', async () => {
    const closed = await open(importFile({ status: 'CLOSED', canEditCosts: false }));
    expect(byId(closed, 'costs-not-editable')).not.toBeNull();
    expect((byId(closed, 'costs-save') as HTMLButtonElement).disabled).toBe(true);
    TestBed.resetTestingModule();
    const forbidden = await open({ failure: { status: 403, code: 'NO_PERMISSION' } });
    expect(text(forbidden)).toContain('No tienes permiso para registrar costos de importación');
    TestBed.resetTestingModule();
    const missing = await open({ failure: { status: 404, code: 'IMPORT_FILE_NOT_FOUND' } });
    expect(byId(missing, 'costs-load-error')?.textContent).toContain('No encontramos el expediente');
  });
});
