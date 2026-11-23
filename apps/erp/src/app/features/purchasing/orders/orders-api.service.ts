import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  PurchaseOrderDecideRequest,
  PurchaseOrderDetail,
  PurchaseOrderEditorContext,
  PurchaseOrderListQuery,
  PurchaseOrderListResponse,
  PurchaseOrderProductResult,
  PurchaseOrderSendRequest,
  PurchaseOrderWriteRequest,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/purchasing/orders';

/** Purchase orders (CO-04, CO-05, CO-06). */
@Injectable({ providedIn: 'root' })
export class PurchaseOrdersApi {
  private readonly http = inject(HttpClient);

  list(query: PurchaseOrderListQuery): Observable<PurchaseOrderListResponse> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<PurchaseOrderListResponse>(BASE, { params });
  }

  detail(id: string): Observable<PurchaseOrderDetail> {
    return this.http.get<PurchaseOrderDetail>(`${BASE}/${id}`);
  }

  /** The rate, the approval threshold and the branches the form offers. */
  context(): Observable<PurchaseOrderEditorContext> {
    return this.http.get<PurchaseOrderEditorContext>(`${BASE}/context`);
  }

  searchProducts(q: string, warehouseId: string): Observable<{ items: PurchaseOrderProductResult[] }> {
    return this.http.get<{ items: PurchaseOrderProductResult[] }>(`${BASE}/product-search`, { params: { q, warehouseId } });
  }

  create(body: PurchaseOrderWriteRequest): Observable<PurchaseOrderDetail> {
    return this.http.post<PurchaseOrderDetail>(BASE, body);
  }

  update(id: string, body: PurchaseOrderWriteRequest): Observable<PurchaseOrderDetail> {
    return this.http.patch<PurchaseOrderDetail>(`${BASE}/${id}`, body);
  }

  submit(id: string, expectedUpdatedAt: string): Observable<PurchaseOrderDetail> {
    return this.http.post<PurchaseOrderDetail>(`${BASE}/${id}/submit`, { expectedUpdatedAt });
  }

  cancel(id: string, expectedUpdatedAt: string): Observable<PurchaseOrderDetail> {
    return this.http.post<PurchaseOrderDetail>(`${BASE}/${id}/cancel`, { expectedUpdatedAt });
  }

  /** CO-07 · approve, query or reject an order that waits for Management. */
  decide(id: string, body: PurchaseOrderDecideRequest): Observable<PurchaseOrderDetail> {
    return this.http.post<PurchaseOrderDetail>(`${BASE}/${id}/decide`, body);
  }

  /** CO-08 · send an approved order to the supplier. */
  send(id: string, body: PurchaseOrderSendRequest): Observable<PurchaseOrderDetail> {
    return this.http.post<PurchaseOrderDetail>(`${BASE}/${id}/send`, body);
  }
}
