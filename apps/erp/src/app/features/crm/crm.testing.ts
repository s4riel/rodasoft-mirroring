import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal, type EnvironmentProviders, type Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { CrmCustomerDetail, CrmOptions } from '@rodasoft/domain';
import { RS_PERMISSIONS } from '@rodasoft/ui';

/** What the CRM forms and filters read of `GET /crm/options` in the specs. */
export const OPTIONS: CrmOptions = {
  sectors: [
    { id: 'sec-mining', name: 'Minería' },
    { id: 'sec-farm', name: 'Agro' },
  ],
  sellers: [
    { id: 'u-ana', name: 'Ana Vendedora' },
    { id: 'u-beto', name: 'Beto Vendedor' },
  ],
  creditTermDays: [5, 15, 30],
  opportunityStages: ['PROSPECT', 'QUOTED', 'NEGOTIATION'],
  stageProbabilities: { PROSPECT: 10, QUOTED: 30, NEGOTIATION: 60 },
  opportunitySuggestThreshold: '1500',
  reminderChannels: ['IN_APP'],
  seesAll: true,
};

export const MANAGER = [
  'crm.customers.view',
  'crm.customers.manage',
  'crm.customers.import',
  'crm.credit.approve',
  'crm.opportunities.view',
  'crm.opportunities.manage',
  'crm.activities.manage',
  'crm.segments.manage',
  'sales.quotes.manage',
];
export const SELLER = ['crm.customers.view', 'crm.customers.manage', 'crm.opportunities.view', 'crm.opportunities.manage', 'crm.activities.manage'];

/** The providers every CRM page spec needs: HTTP with a test backend and the permissions of the caller. */
export const crmProviders = (granted: readonly string[] = MANAGER): (Provider | EnvironmentProviders)[] => [
  provideHttpClient(),
  provideHttpClientTesting(),
  { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
];

/** Answers the options request every CRM screen makes when it opens. */
export function answerOptions(http: HttpTestingController, options: CrmOptions = OPTIONS): void {
  for (const request of http.match('/api/v1/crm/options')) request.flush(options);
}

export const http = () => TestBed.inject(HttpTestingController);

export const CUSTOMER: CrmCustomerDetail = {
  id: 'c1',
  code: 'CL-001',
  name: 'Minera Andina S.A.',
  documentType: 5,
  documentNumber: '1023456018',
  complement: null,
  email: 'compras@minera.test',
  phone: '71234567',
  city: 'Oruro',
  address: 'Av. Minera 123',
  sectorId: 'sec-mining',
  sectorName: 'Minería',
  assignedUserId: 'u-ana',
  assignedUserName: 'Ana Vendedora',
  creditEnabled: true,
  creditTermDays: 30,
  creditUntil: null,
  discount: { type: 'PERCENT', value: '5.00' },
  status: 'ACTIVE',
  createdAt: '2026-01-10T15:00:00.000Z',
  updatedAt: '2026-11-20T15:00:00.000Z',
  createdByName: 'Admin',
  updatedByName: 'Admin',
};

export const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
