import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CustomerImportCommitResponse, CustomerImportPreviewResponse } from '@rodasoft/domain';
import { crmProviders, http as httpOf, text } from '../crm.testing';
import { ImportCustomersDialog } from './import-customers.dialog';

@Component({
  imports: [ImportCustomersDialog],
  template: `<rs-import-customers-dialog [(open)]="open" (imported)="done.push($event)" />`,
})
class HostComponent {
  readonly open = signal(false);
  readonly done: CustomerImportCommitResponse[] = [];
}

const PREVIEW: CustomerImportPreviewResponse = {
  summary: { total: 3, valid: 2, withErrors: 1 },
  rows: [
    { rowNumber: 2, name: 'Minera Andina', nit: '1023456018', status: 'valid', errors: [] },
    { rowNumber: 3, name: '', nit: '12', status: 'error', errors: ['NAME_REQUIRED', 'NIT_INVALID'] },
    { rowNumber: 4, name: 'Agro Valles', nit: '2023456018', status: 'valid', errors: [] },
  ],
  unknownColumns: ['Extra'],
};

describe('ImportCustomersDialog', () => {
  async function open() {
    TestBed.configureTestingModule({ providers: crmProviders() });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }
  const file = (name = 'clientes.xlsx') => new File([new Uint8Array([0x50, 0x4b, 3, 4])], name);
  const pick = (fixture: Awaited<ReturnType<typeof open>>, picked: File) => {
    const input = document.querySelector('rs-import-customers-dialog input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [picked], configurable: true });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  };
  afterEach(() => httpOf().verify());

  it('refuses a file that is not an Excel before sending it', async () => {
    const fixture = await open();
    pick(fixture, file('clientes.csv'));
    expect(text(document.body)).toContain('Solo se aceptan archivos Excel (.xlsx).');
    expect((document.querySelector('[data-testid="import-review"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('reviews the rows, shows each error in Spanish and imports only the valid ones', async () => {
    const fixture = await open();
    pick(fixture, file());
    (document.querySelector('[data-testid="import-review"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/crm/customers/import/preview').flush(PREVIEW);
    fixture.detectChanges();
    const content = text(document.body);
    expect(content).toContain('Revisa la importación');
    expect(content).toContain('Falta la razón social · El NIT no es válido');
    expect(content).toContain('Columnas ignoradas');
    expect(content).toContain('Solo se importarán las filas válidas.');
    const confirm = document.querySelector('[data-testid="import-confirm"]') as HTMLButtonElement;
    expect(text(confirm)).toBe('Importar 2 clientes');
    confirm.click();
    const request = httpOf().expectOne('/api/v1/crm/customers/import/commit');
    request.flush({ created: 2, skipped: 1, failed: [] });
    fixture.detectChanges();
    expect(fixture.componentInstance.done).toEqual([{ created: 2, skipped: 1, failed: [] }]);
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('cannot import when no row is valid', async () => {
    const fixture = await open();
    pick(fixture, file());
    (document.querySelector('[data-testid="import-review"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/crm/customers/import/preview').flush({ ...PREVIEW, summary: { total: 1, valid: 0, withErrors: 1 }, rows: [PREVIEW.rows[1]], unknownColumns: [] });
    fixture.detectChanges();
    expect(text(document.body)).toContain('No hay filas válidas');
    expect((document.querySelector('[data-testid="import-confirm"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('tells which columns are missing when the file is not the template', async () => {
    const fixture = await open();
    pick(fixture, file());
    (document.querySelector('[data-testid="import-review"]') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/crm/customers/import/preview').flush({ code: 'IMPORT_INVALID_TEMPLATE', message: 'x', details: { missing: ['Razón social', 'NIT'] } }, { status: 422, statusText: 'Unprocessable' });
    fixture.detectChanges();
    expect(text(document.querySelector('[data-testid="import-error"]'))).toContain('Faltan columnas obligatorias: Razón social, NIT.');
  });
});
