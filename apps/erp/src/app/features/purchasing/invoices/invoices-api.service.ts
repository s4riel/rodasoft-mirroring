import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  PurchaseInvoiceDetail,
  PurchaseInvoiceFormContext,
  PurchaseInvoiceListQuery,
  PurchaseInvoiceListResponse,
  PurchaseInvoiceNitCheck,
  PurchaseInvoiceWriteRequest,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/purchasing/invoices';

function paramsOf(query: object): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  }
  return params;
}

/** Purchase invoices (CO-18, CO-19, CO-20). */
@Injectable({ providedIn: 'root' })
export class PurchaseInvoicesApi {
  private readonly http = inject(HttpClient);

  list(query: PurchaseInvoiceListQuery): Observable<PurchaseInvoiceListResponse> {
    return this.http.get<PurchaseInvoiceListResponse>(BASE, { params: paramsOf(query) });
  }

  /** The XLSX of the rows that match the filters. */
  export(query: PurchaseInvoiceListQuery): Observable<Blob> {
    return this.http.get(`${BASE}/export`, { params: paramsOf({ ...query, page: undefined, pageSize: undefined }), responseType: 'blob' });
  }

  detail(id: string): Observable<PurchaseInvoiceDetail> {
    return this.http.get<PurchaseInvoiceDetail>(`${BASE}/${id}`);
  }

  /** What the form starts from when it is opened from a receipt or an order. */
  formContext(query: { receiptId?: string; orderId?: string }): Observable<PurchaseInvoiceFormContext> {
    return this.http.get<PurchaseInvoiceFormContext>(`${BASE}/new`, { params: paramsOf(query) });
  }

  create(body: PurchaseInvoiceWriteRequest): Observable<PurchaseInvoiceDetail> {
    return this.http.post<PurchaseInvoiceDetail>(BASE, body);
  }

  update(id: string, body: PurchaseInvoiceWriteRequest): Observable<PurchaseInvoiceDetail> {
    return this.http.patch<PurchaseInvoiceDetail>(`${BASE}/${id}`, body);
  }

  register(id: string, expectedUpdatedAt: string): Observable<PurchaseInvoiceDetail> {
    return this.http.post<PurchaseInvoiceDetail>(`${BASE}/${id}/register`, { expectedUpdatedAt });
  }

  /** "Corregir NIT": asks the SIN again, optionally with a corrected NIT of the supplier. */
  verifyNit(id: string, nit: string | null): Observable<PurchaseInvoiceNitCheck> {
    return this.http.post<PurchaseInvoiceNitCheck>(`${BASE}/${id}/verify-nit`, { nit });
  }
}
