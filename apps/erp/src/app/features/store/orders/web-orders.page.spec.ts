import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import type { WebOrderListItem, WebOrderListResponse } from '@rodasoft/domain';
import { http, storeProviders, text } from '../store.testing';
import { WebOrdersPage } from './web-orders.page';

const ITEM: WebOrderListItem = {
  id: 'w1',
  number: 'PED-000007',
  createdAt: '2026-12-22T15:00:00.000Z',
  customerName: 'Juana Flores',
  contactPhone: '70712345',
  fulfillment: 'PICKUP',
  paymentMethod: 'QR',
  paymentStatus: 'IN_REVIEW',
  orderStatus: 'OPEN',
  total: '252.50',
  expiresAt: null,
};

const response = (items: WebOrderListItem[]): WebOrderListResponse => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 20,
  counts: { AWAITING_PROOF: 0, IN_REVIEW: items.length, REJECTED: 0, CONFIRMED: 0, EXPIRED: 0, CANCELLED: 0 },
});

describe('WebOrdersPage (HU-TIE-01)', () => {
  async function open(items: WebOrderListItem[], url = '/store/orders') {
    TestBed.configureTestingModule({ providers: storeProviders([{ path: 'store/orders', component: WebOrdersPage }]) });
    const harness = await RouterTestingHarness.create(url);
    const request = http().expectOne((r) => r.url === '/api/v1/store/admin/orders');
    request.flush(response(items));
    harness.detectChanges();
    return { request: request.request, element: harness.routeNativeElement as HTMLElement };
  }
  afterEach(() => http().verify());

  it('lists the orders with their payment status and a link to each', async () => {
    const { element } = await open([ITEM]);

    expect(text(element)).toContain('Juana Flores');
    expect(text(element)).toContain('Por revisar');
    expect(element.querySelector('a[href="/store/orders/w1"]')).not.toBeNull();
  });

  it('asks the API for the status in the address', async () => {
    const { request } = await open([], '/store/orders?status=IN_REVIEW');

    expect(request.params.get('status')).toBe('IN_REVIEW');
  });

  it('says when there are none yet', async () => {
    const { element } = await open([]);

    expect(text(element)).toContain('Aún no hay pedidos web');
  });
});
