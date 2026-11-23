import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  GoodsReceiptDetail,
  GoodsReceiptFormContext,
  GoodsReceiptListQuery,
  GoodsReceiptListResponse,
  GoodsReceiptWriteRequest,
  ReceivableOrder,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/purchasing/receipts';

/** Goods receipts (CO-09, CO-10, CO-11, CO-12). */
@Injectable({ providedIn: 'root' })
export class GoodsReceiptsApi {
  private readonly http = inject(HttpClient);

  list(query: GoodsReceiptListQuery): Observable<GoodsReceiptListResponse> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<GoodsReceiptListResponse>(BASE, { params });
  }

  detail(id: string): Observable<GoodsReceiptDetail> {
    return this.http.get<GoodsReceiptDetail>(`${BASE}/${id}`);
  }

  /** The orders that can receive goods now. */
  receivableOrders(): Observable<{ items: ReceivableOrder[] }> {
    return this.http.get<{ items: ReceivableOrder[] }>(`${BASE}/receivable-orders`);
  }

  /** What the form of a receipt shows for an order. */
  formContext(orderId: string): Observable<GoodsReceiptFormContext> {
    return this.http.get<GoodsReceiptFormContext>(`${BASE}/new`, { params: { orderId } });
  }

  create(body: GoodsReceiptWriteRequest): Observable<GoodsReceiptDetail> {
    return this.http.post<GoodsReceiptDetail>(BASE, body);
  }
}
