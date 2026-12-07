import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ContextStore } from '../../core/context.store';
import { AccountingLayoutPage } from './accounting-layout.page';
import { ACCOUNTING_TABS, canSeeAccountingTab } from './accounting-tabs';
import { RS_PERMISSIONS } from '@rodasoft/ui';
import { text } from './accounting.testing';

describe('AccountingLayoutPage', () => {
  async function open(granted: readonly string[]) {
    const permissions = new Set(granted);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'accounting', component: AccountingLayoutPage }]),
        provideHttpClient(),
        { provide: RS_PERMISSIONS, useValue: signal(permissions) },
        { provide: ContextStore, useValue: { context: signal({ id: 'x' }), can: (permission: string) => permissions.has(permission) } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/accounting', AccountingLayoutPage);
    harness.detectChanges();
    return harness;
  }

  it('shows the three tabs to the accountant', async () => {
    const h = await open(['accounting.accounts.view', 'accounting.settings.manage']);
    const content = text(h.routeNativeElement);
    for (const label of ['Plan de cuentas', 'Gestiones', 'Configuración']) expect(content).toContain(label);
  });

  it('shows only the chart to who can only view accounts', async () => {
    const h = await open(['accounting.accounts.view']);
    const content = text(h.routeNativeElement);
    expect(content).toContain('Plan de cuentas');
    expect(content).not.toContain('Configuración');
  });

  it('says there is no access when the role holds no accounting permission', async () => {
    const h = await open(['sales.quotes.manage']);
    expect(text(h.routeNativeElement)).toContain('Sin acceso a Contabilidad');
  });

  it('shows the ledger and the trial balance only to who can view the reports', async () => {
    const reports = await open(['accounting.reports.view']);
    const content = text(reports.routeNativeElement);
    expect(content).toContain('Libro mayor');
    expect(content).toContain('Sumas y saldos');
    TestBed.resetTestingModule();
    const entries = await open(['accounting.entries.view']);
    expect(text(entries.routeNativeElement)).not.toContain('Libro mayor');
    expect(text(entries.routeNativeElement)).not.toContain('Sumas y saldos');
  });

  it('decides each tab by its permissions', () => {
    const settings = ACCOUNTING_TABS.find((tab) => tab.key === 'settings');
    expect(settings && canSeeAccountingTab(settings, (p) => p === 'accounting.settings.manage')).toBe(true);
    expect(settings && canSeeAccountingTab(settings, (p) => p === 'accounting.accounts.view')).toBe(false);
  });
});

describe('AccountingLayoutPage voucher tabs', () => {
  async function open(granted: readonly string[]) {
    const permissions = new Set(granted);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'accounting', component: AccountingLayoutPage }]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RS_PERMISSIONS, useValue: signal(permissions) },
        { provide: ContextStore, useValue: { context: signal({ id: 'x' }), can: (permission: string) => permissions.has(permission) } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/accounting', AccountingLayoutPage);
    harness.detectChanges();
    return harness;
  }
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('shows the journal, "En espera" and the opening entry to who can view entries', async () => {
    const h = await open(['accounting.entries.view']);
    TestBed.inject(HttpTestingController).expectOne((r) => r.url === '/api/v1/accounting/pending-postings').flush({ items: [], waiting: 0 });
    h.detectChanges();
    const content = text(h.routeNativeElement);
    for (const label of ['Libro diario', 'En espera', 'Apertura']) expect(content).toContain(label);
  });

  it('badges "En espera" with how many documents wait', async () => {
    const h = await open(['accounting.entries.view']);
    TestBed.inject(HttpTestingController).expectOne((r) => r.url === '/api/v1/accounting/pending-postings').flush({ items: [], waiting: 3 });
    h.detectChanges();
    expect(text(h.routeNativeElement)).toMatch(/En espera\s*3/);
  });

  it('does not ask for the count of who cannot view entries', async () => {
    await open(['accounting.accounts.view']);
    TestBed.inject(HttpTestingController).expectNone((r) => r.url === '/api/v1/accounting/pending-postings');
  });
});
