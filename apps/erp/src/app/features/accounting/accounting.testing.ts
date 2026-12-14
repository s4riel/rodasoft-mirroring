import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal, type EnvironmentProviders, type Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AccountingChartInfo, AccountItem } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';

export const ACCOUNTANT = ['accounting.accounts.view', 'accounting.accounts.manage', 'accounting.settings.manage', 'accounting.entries.view'];
export const VIEWER = ['accounting.accounts.view'];

/** The providers every accounting page spec needs: HTTP with a test backend, the router and the permissions of the caller. */
export const accountingProviders = (granted: readonly string[] = ACCOUNTANT): (Provider | EnvironmentProviders)[] => [
  provideHttpClient(),
  provideHttpClientTesting(),
  provideRouter([]),
  { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
];

export const http = () => TestBed.inject(HttpTestingController);
export const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

export const INFO: AccountingChartInfo = { codeMask: [1, 1, 1, 2, 3], maskHint: '9.9.9.99.999', importLocked: false, maskConflicts: 0 };

export const account = (over: Partial<AccountItem> = {}): AccountItem => ({
  id: 'a1',
  code: '1',
  name: 'ACTIVO',
  level: 1,
  parentId: null,
  type: 'ASSET',
  nature: 'DEBIT',
  isPostable: false,
  currency: 'BOB',
  requiresParty: false,
  requiresCostCenter: false,
  cashFlowClass: null,
  statementSection: null,
  status: 'ACTIVE',
  hasMovements: false,
  childCount: 1,
  matched: true,
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

/** A small chart: ACTIVO > Activo corriente > Disponible > Caja. */
export const CHART: AccountItem[] = [
  account(),
  account({ id: 'a11', code: '1.1', name: 'Activo corriente', level: 2, parentId: 'a1' }),
  account({ id: 'a111', code: '1.1.1', name: 'Disponible', level: 3, parentId: 'a11' }),
  account({ id: 'a11101', code: '1.1.1.01', name: 'Caja', level: 4, parentId: 'a111', isPostable: true, childCount: 0 }),
  account({ id: 'a2', code: '2', name: 'PASIVO', type: 'LIABILITY', nature: 'CREDIT', childCount: 0 }),
];

/** Answers the info request the chart page makes when it opens. */
export function answerInfo(controller: HttpTestingController, info: AccountingChartInfo = INFO): void {
  for (const request of controller.match('/api/v1/accounting/accounts/info')) request.flush(info);
}
