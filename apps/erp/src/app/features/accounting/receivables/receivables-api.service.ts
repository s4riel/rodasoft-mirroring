import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AgingQuery,
  AgingResponse,
  CancelRequest,
  CollectionDetail,
  CollectionFormContext,
  CollectionsListResponse,
  CollectionWriteRequest,
  ReceivablesQuery,
  ReceivablesResponse,
  StatementEmailRequest,
  StatementResponse,
  StoreCreditRefundDetail,
  StoreCreditRefundRequest,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/accounting';

const paramsOf = (query: object): HttpParams => {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  return params;
};

/** Every call of the receivables screens (HU-CON-03, 14, 15). The API checks the permission of each one. */
@Injectable({ providedIn: 'root' })
export class ReceivablesApi {
  private readonly http = inject(HttpClient);

  receivables(query: ReceivablesQuery = {}): Observable<ReceivablesResponse> {
    return this.http.get<ReceivablesResponse>(`${BASE}/receivables`, { params: paramsOf(query) });
  }
  aging(query: AgingQuery = {}): Observable<AgingResponse> {
    return this.http.get<AgingResponse>(`${BASE}/receivables/aging`, { params: paramsOf(query) });
  }
  exportAging(query: AgingQuery = {}): Observable<Blob> {
    return this.http.get(`${BASE}/receivables/aging/export`, { params: paramsOf({ ...query, format: 'xlsx' }), responseType: 'blob' });
  }
  formContext(customerId: string): Observable<CollectionFormContext> {
    return this.http.get<CollectionFormContext>(`${BASE}/customers/${customerId}/open-items`);
  }
  createCollection(body: CollectionWriteRequest): Observable<CollectionDetail> {
    return this.http.post<CollectionDetail>(`${BASE}/collections`, body);
  }
  collections(query: { customerId?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}): Observable<CollectionsListResponse> {
    return this.http.get<CollectionsListResponse>(`${BASE}/collections`, { params: paramsOf(query) });
  }
  collection(id: string): Observable<CollectionDetail> {
    return this.http.get<CollectionDetail>(`${BASE}/collections/${id}`);
  }
  cancelCollection(id: string, body: CancelRequest): Observable<CollectionDetail> {
    return this.http.post<CollectionDetail>(`${BASE}/collections/${id}/cancel`, body);
  }
  statement(customerId: string, range: { from?: string; to?: string } = {}): Observable<StatementResponse> {
    return this.http.get<StatementResponse>(`${BASE}/customers/${customerId}/statement`, { params: paramsOf(range) });
  }
  statementPdf(customerId: string, range: { from?: string; to?: string } = {}): Observable<Blob> {
    return this.http.get(`${BASE}/customers/${customerId}/statement/pdf`, { params: paramsOf(range), responseType: 'blob' });
  }
  emailStatement(customerId: string, body: StatementEmailRequest): Observable<{ queued: true; to: string }> {
    return this.http.post<{ queued: true; to: string }>(`${BASE}/customers/${customerId}/statement/email`, body);
  }
  refundStoreCredit(body: StoreCreditRefundRequest): Observable<StoreCreditRefundDetail> {
    return this.http.post<StoreCreditRefundDetail>(`${BASE}/store-credit-refunds`, body);
  }
  cancelRefund(id: string, body: CancelRequest): Observable<StoreCreditRefundDetail> {
    return this.http.post<StoreCreditRefundDetail>(`${BASE}/store-credit-refunds/${id}/cancel`, body);
  }
}
