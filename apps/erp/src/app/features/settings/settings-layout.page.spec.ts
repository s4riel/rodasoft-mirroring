import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { RS_PERMISSIONS, ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { navItemVisible } from '../../layout/navigation';
import { requiresSettingsTab, settingsHomeRedirect } from './settings-permission.guard';
import { SettingsLayoutPage } from './settings-layout.page';
import { SETTINGS_TABS, canSeeSettingsTab } from './settings-tabs';
import { text } from './settings.testing';

function provide(granted: readonly string[], loaded = true) {
  const permissions = new Set(granted);
  return [
    provideRouter([{ path: 'settings', component: SettingsLayoutPage }]),
    provideHttpClient(),
    provideHttpClientTesting(),
    { provide: RS_PERMISSIONS, useValue: signal(permissions) },
    {
      provide: ContextStore,
      useValue: { context: signal(loaded ? { id: 'x' } : null), can: (p: string) => permissions.has(p), permissions: () => permissions },
    },
  ];
}

describe('SettingsLayoutPage tabs', () => {
  async function open(granted: readonly string[]) {
    TestBed.configureTestingModule({ providers: provide(granted) });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/settings', SettingsLayoutPage);
    harness.detectChanges();
    return harness;
  }

  it('shows the number of pending access requests as a badge on the Usuarios tab (HU-BC-14)', async () => {
    TestBed.configureTestingModule({ providers: provide(['settings.users.view']) });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/settings', SettingsLayoutPage);
    TestBed.inject(HttpTestingController).expectOne('/api/v1/settings/users/pending-count').flush({ count: 3 });
    harness.detectChanges();
    expect(text(harness.routeNativeElement?.querySelector('.badge'))).toBe('3');
  });

  it('shows every tab to who holds all the permissions', async () => {
    const h = await open(SETTINGS_TABS.flatMap((tab) => tab.permissions));
    const content = text(h.routeNativeElement);
    for (const tab of SETTINGS_TABS) expect(content).toContain(tab.label);
  });

  it('shows only the tabs the role may use', async () => {
    const h = await open(['settings.users.view']);
    const content = text(h.routeNativeElement);
    expect(content).toContain('Usuarios');
    for (const hidden of ['Roles y permisos', 'Sucursales', 'Numeración', 'Impuestos y monedas', 'Parámetros']) expect(content).not.toContain(hidden);
  });

  it('says there is no access when the role holds no Settings permission', async () => {
    const h = await open(['sales.quotes.manage']);
    expect(text(h.routeNativeElement)).toContain('Sin acceso a Configuración');
  });

  it('decides each tab by its permissions', () => {
    const roles = SETTINGS_TABS.find((tab) => tab.key === 'roles');
    expect(roles && canSeeSettingsTab(roles, (p) => p === 'settings.roles.manage')).toBe(true);
    expect(roles && canSeeSettingsTab(roles, (p) => p === 'settings.users.manage')).toBe(false);
  });
});

describe('Settings tab guard', () => {
  const numbering = SETTINGS_TABS.find((tab) => tab.key === 'numbering') as (typeof SETTINGS_TABS)[number];

  it('lets in who holds the permission of the tab', () => {
    TestBed.configureTestingModule({ providers: provide(['settings.numbering.manage']) });
    expect(TestBed.runInInjectionContext(() => requiresSettingsTab(numbering)({} as never, {} as never))).toBe(true);
  });

  it('sends home, with a message, who does not hold it', () => {
    TestBed.configureTestingModule({ providers: provide(['settings.users.view']) });
    const result = TestBed.runInInjectionContext(() => requiresSettingsTab(numbering)({} as never, {} as never));
    expect(TestBed.inject(Router).serializeUrl(result as never)).toBe('/');
    expect(TestBed.inject(ToastService).toasts().length).toBe(1);
  });

  it('opens the Integraciones tab only to who manages integrations', () => {
    const integrations = SETTINGS_TABS.find((tab) => tab.key === 'integrations') as (typeof SETTINGS_TABS)[number];
    expect(integrations.path).toBe('integrations');
    TestBed.configureTestingModule({ providers: provide(['settings.integrations.manage']) });
    expect(TestBed.runInInjectionContext(() => requiresSettingsTab(integrations)({} as never, {} as never))).toBe(true);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: provide(['settings.company.view', 'settings.company.edit']) });
    const result = TestBed.runInInjectionContext(() => requiresSettingsTab(integrations)({} as never, {} as never));
    expect(TestBed.inject(Router).serializeUrl(result as never)).toBe('/');
  });

  it('opens the Datos tab, after Integraciones, to who can view the backups', () => {
    const keys = SETTINGS_TABS.map((tab) => tab.key);
    expect(keys.indexOf('data')).toBe(keys.indexOf('integrations') + 1);
    const data = SETTINGS_TABS.find((tab) => tab.key === 'data') as (typeof SETTINGS_TABS)[number];
    expect(data.path).toBe('data');
    TestBed.configureTestingModule({ providers: provide(['settings.backups.view']) });
    expect(TestBed.runInInjectionContext(() => requiresSettingsTab(data)({} as never, {} as never))).toBe(true);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: provide(['settings.integrations.manage', 'settings.company.view']) });
    const result = TestBed.runInInjectionContext(() => requiresSettingsTab(data)({} as never, {} as never));
    expect(TestBed.inject(Router).serializeUrl(result as never)).toBe('/');
  });

  it('lets the route through while the context is still loading', () => {
    TestBed.configureTestingModule({ providers: provide([], false) });
    expect(TestBed.runInInjectionContext(() => requiresSettingsTab(numbering)({} as never, {} as never))).toBe(true);
  });

  it('opens the first tab the user may see, or home', () => {
    TestBed.configureTestingModule({ providers: provide(['settings.roles.manage']) });
    expect(TestBed.runInInjectionContext(() => settingsHomeRedirect({} as never))).toBe('/settings/roles');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: provide(['sales.quotes.manage']) });
    expect(TestBed.runInInjectionContext(() => settingsHomeRedirect({} as never))).toBe('/');
  });
});

describe('menu items by permission', () => {
  it('shows an item to whoever holds a permission of its module', () => {
    const permissions = new Set(['settings.users.view', 'sales.quotes.manage']);
    expect(navItemVisible('settings', permissions)).toBe(true);
    expect(navItemVisible('sales', permissions)).toBe(true);
    expect(navItemVisible('accounting', permissions)).toBe(false);
  });

  it('always shows Inicio, and everything while the context loads', () => {
    expect(navItemVisible('home', new Set())).toBe(true);
    expect(navItemVisible('accounting', null)).toBe(true);
  });
});
