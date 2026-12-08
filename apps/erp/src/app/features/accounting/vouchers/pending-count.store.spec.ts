import { TestBed } from '@angular/core/testing';
import { accountingProviders, http as httpOf } from '../accounting.testing';
import { PendingCountStore } from './pending-count.store';

describe('PendingCountStore', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: accountingProviders() }));
  afterEach(() => httpOf().verify());

  it('keeps how many documents wait for the badge of the tab', () => {
    const store = TestBed.inject(PendingCountStore);
    store.refresh();
    httpOf().expectOne((r) => r.url === '/api/v1/accounting/pending-postings').flush({ items: [], waiting: 4 });
    expect(store.waiting()).toBe(4);
  });

  it('keeps the last count when the request fails', () => {
    const store = TestBed.inject(PendingCountStore);
    store.waiting.set(2);
    store.refresh();
    httpOf().expectOne((r) => r.url === '/api/v1/accounting/pending-postings').flush({}, { status: 500, statusText: 'err' });
    expect(store.waiting()).toBe(2);
  });
});
