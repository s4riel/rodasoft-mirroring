import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route } from '@angular/router';
import { RS_PERMISSIONS } from '@rodasoft/ui';

export const storeProviders = (routes: Route[] = []) => [
  provideHttpClient(),
  provideHttpClientTesting(),
  provideRouter(routes),
  { provide: RS_PERMISSIONS, useValue: signal(new Set(['store.orders.manage', 'store.settings.manage', 'sales.orders.manage'])) },
];

export const http = () => TestBed.inject(HttpTestingController);
export const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
export const click = (testId: string) => (document.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click();
export const fill = (testId: string, value: string) => {
  const input = document.querySelector(`[data-testid="${testId}"]`) as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
};
