import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { DashboardTasks } from '@rodasoft/domain';
import { ALL_BRANCHES } from '@rodasoft/ui';
import { ALERTS_POLL_MS, AlertsStore } from './alerts.store';
import { ContextStore } from './context.store';

const URL = '/api/v1/dashboard/tasks';
const tasks = (counts: number[]): DashboardTasks => ({
  tasks: counts.map((count, i) => ({ key: `t${i}`, label: `T${i}`, count, severity: 'warning' as const, href: '/' })),
  total: counts.reduce((a, b) => a + b, 0),
  generatedAt: '2026-12-17T14:30:00Z',
});

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('AlertsStore (HU-BC-08)', () => {
  let http: HttpTestingController;
  let store: AlertsStore;
  const branchId = signal(ALL_BRANCHES);

  beforeEach(() => {
    jest.useFakeTimers();
    branchId.set(ALL_BRANCHES);
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), { provide: ContextStore, useValue: { branchId } }] });
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(AlertsStore);
    setVisibility('visible');
  });

  afterEach(() => {
    store.stop();
    http.verify();
    jest.useRealTimers();
  });

  it('loads at once and the total is the sum of the counts', () => {
    store.start();
    store.start(); // idempotent
    http.expectOne(URL).flush(tasks([3, 4]));
    expect(store.total()).toBe(7);
    expect(store.state()).toBe('ready');
  });

  it('polls every minute while the tab is visible', () => {
    store.start();
    http.expectOne(URL).flush(tasks([1]));
    jest.advanceTimersByTime(ALERTS_POLL_MS);
    http.expectOne(URL).flush(tasks([2]));
    expect(store.total()).toBe(2);
  });

  it('does not poll while the tab is hidden and refreshes when it comes back', () => {
    store.start();
    http.expectOne(URL).flush(tasks([1]));
    setVisibility('hidden');
    jest.advanceTimersByTime(ALERTS_POLL_MS * 3);
    http.expectNone(URL);
    setVisibility('visible');
    http.expectOne(URL).flush(tasks([5]));
    expect(store.total()).toBe(5);
  });

  it('sends the active branch and drops an answer that is overtaken by a newer question', () => {
    store.start();
    http.expectOne(URL).flush(tasks([1]));
    branchId.set('b-1');
    store.refresh();
    const first = http.expectOne((r) => r.params.get('branchId') === 'b-1');
    store.refresh();
    expect(first.cancelled).toBe(true);
    http.expectOne((r) => r.params.get('branchId') === 'b-1').flush(tasks([9]));
    expect(store.total()).toBe(9);
  });

  it('keeps the last list when a refresh fails, and says error only when there is nothing to show', () => {
    store.start();
    http.expectOne(URL).flush({}, { status: 500, statusText: 'Server Error' });
    expect(store.state()).toBe('error');
    store.refresh();
    http.expectOne(URL).flush(tasks([2]));
    store.refresh();
    http.expectOne(URL).flush({}, { status: 500, statusText: 'Server Error' });
    expect(store.state()).toBe('ready');
    expect(store.total()).toBe(2);
  });

  it('a navigation does not ask again within the throttle window', () => {
    jest.setSystemTime(new Date('2026-12-17T10:00:00Z'));
    store.start();
    http.expectOne(URL).flush(tasks([1]));
    store.refreshOnNavigation();
    http.expectNone(URL);
    jest.setSystemTime(new Date('2026-12-17T10:00:20Z'));
    store.refreshOnNavigation();
    http.expectOne(URL).flush(tasks([2]));
  });

  it('forgets the tasks when it stops', () => {
    store.start();
    http.expectOne(URL).flush(tasks([4]));
    store.stop();
    expect(store.total()).toBe(0);
    expect(store.state()).toBe('idle');
    jest.advanceTimersByTime(ALERTS_POLL_MS * 2);
    http.expectNone(URL);
  });
});
