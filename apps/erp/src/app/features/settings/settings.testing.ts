import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal, type EnvironmentProviders, type Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RS_PERMISSIONS } from '@rodasoft/ui';

export const SETTINGS_ADMIN = [
  'settings.company.view',
  'settings.company.edit',
  'settings.branches.manage',
  'settings.users.view',
  'settings.users.manage',
  'settings.roles.manage',
  'settings.taxes.manage',
  'settings.numbering.manage',
  'settings.integrations.manage',
  'settings.backups.view',
  'settings.backups.manage',
];
export const SETTINGS_VIEWER = ['settings.company.view'];

/** The providers every Settings page spec needs: HTTP with a test backend, the router and the permissions of the caller. */
export const settingsProviders = (granted: readonly string[] = SETTINGS_ADMIN): (Provider | EnvironmentProviders)[] => [
  provideHttpClient(),
  provideHttpClientTesting(),
  provideRouter([]),
  { provide: RS_PERMISSIONS, useValue: signal(new Set(granted)) },
];

export const http = () => TestBed.inject(HttpTestingController);
export const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
