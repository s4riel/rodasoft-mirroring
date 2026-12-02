import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ChartImportSummary } from '@rodasoft/domain';
import { accountingProviders, http as httpOf, text } from '../accounting.testing';
import { ImportAccountsDialog } from './import-accounts.dialog';

@Component({
  imports: [ImportAccountsDialog],
  template: `<rs-import-accounts-dialog [(open)]="open" (imported)="done.push($event)" />`,
})
class Host {
  readonly open = signal(false);
  readonly done: ChartImportSummary[] = [];
}

const summary = (over: Partial<ChartImportSummary> = {}): ChartImportSummary => ({ dryRun: true, total: 3, valid: 3, created: 0, errors: [], clearedMappings: [], locked: false, ...over });

describe('ImportAccountsDialog', () => {
  async function open() {
    TestBed.configureTestingModule({ providers: accountingProviders() });
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }
  const file = (name = 'plan.xlsx') => new File([new Uint8Array([0x50, 0x4b, 3, 4])], name);
  const pick = (fixture: Awaited<ReturnType<typeof open>>, picked: File) => {
    const input = document.querySelector('rs-import-accounts-dialog input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [picked], configurable: true });
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  };
  const review = (fixture: Awaited<ReturnType<typeof open>>, body: ChartImportSummary) => {
    pick(fixture, file());
    (document.querySelector('[data-testid="import-review"]') as HTMLButtonElement).click();
    const request = httpOf().expectOne((r) => r.url === '/api/v1/accounting/accounts/import');
    expect(request.request.params.get('dryRun')).toBe('true');
    request.flush(body);
    fixture.detectChanges();
  };
  const confirm = () => document.querySelector('[data-testid="import-confirm"]') as HTMLButtonElement;
  afterEach(() => httpOf().verify());

  it('refuses a file that is not an Excel before sending it', async () => {
    const fixture = await open();
    pick(fixture, file('plan.csv'));
    expect(text(document.body)).toContain('Solo se aceptan archivos Excel (.xlsx).');
    expect((document.querySelector('[data-testid="import-review"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('reviews first, then replaces the chart on confirm', async () => {
    const fixture = await open();
    review(fixture, summary());
    expect(text(document.body)).toContain('Revisa la importación');
    expect(text(document.body)).toContain('Se reemplazarán todas las cuentas por las 3 del archivo.');
    confirm().click();
    const request = httpOf().expectOne((r) => r.url === '/api/v1/accounting/accounts/import');
    expect(request.request.params.get('dryRun')).toBe('false');
    request.flush(summary({ dryRun: false, created: 3 }));
    fixture.detectChanges();
    expect(fixture.componentInstance.done).toHaveLength(1);
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('lists the row errors in Spanish and does not let the file be confirmed', async () => {
    const fixture = await open();
    review(fixture, summary({ valid: 2, errors: [{ row: 3, field: 'code', code: 'ACCOUNT_PARENT_NOT_FOUND' }] }));
    const content = text(document.body);
    expect(content).toContain('No existe la cuenta superior de este código.');
    expect(content).toContain('Código');
    expect(confirm().disabled).toBe(true);
  });

  it('warns about the mappings that will be cleared, and blocks a locked chart', async () => {
    const fixture = await open();
    review(fixture, summary({ clearedMappings: ['sales.revenue'], locked: true }));
    const content = text(document.body);
    expect(content).toContain('Ventas de mercaderías');
    expect(content).toContain('El plan está bloqueado');
    expect(confirm().disabled).toBe(true);
  });
});
