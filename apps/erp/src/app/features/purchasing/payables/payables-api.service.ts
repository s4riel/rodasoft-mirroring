import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  PayablesQuery,
  PayablesResponse,
  PaymentAccountOption,
  PaymentFormContext,
  SupplierPaymentDetail,
  SupplierPaymentWriteRequest,
  SupplierStatement,
  WithholdingPreviewRequest,
  WithholdingPreviewResponse,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/purchasing';

function paramsOf(query: object): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  }
  return params;
}

/** Accounts payable and supplier payments (CO-21 to CO-24). */
@Injectable({ providedIn: 'root' })
export class PayablesApi {
  private readonly http = inject(HttpClient);

  list(query: PayablesQuery): Observable<PayablesResponse> {
    return this.http.get<PayablesResponse>(`${BASE}/payables`, { params: paramsOf(query) });
  }

  /** The XLSX of the rows that match the filters. */
  export(query: PayablesQuery): Observable<Blob> {
    return this.http.get(`${BASE}/payables/export`, { params: paramsOf({ ...query, page: undefined, pageSize: undefined }), responseType: 'blob' });
  }

  statement(supplierId: string): Observable<SupplierStatement> {
    return this.http.get<SupplierStatement>(`${BASE}/suppliers/${supplierId}/statement`);
  }

  accounts(): Observable<PaymentAccountOption[]> {
    return this.http.get<PaymentAccountOption[]>(`${BASE}/payment-accounts`);
  }

  /** The accounts and, for a supplier, the invoices that can still be paid. */
  formContext(supplierId?: string): Observable<PaymentFormContext> {
    return this.http.get<PaymentFormContext>(`${BASE}/payments/new`, { params: paramsOf({ supplierId }) });
  }

  payment(id: string): Observable<SupplierPaymentDetail> {
    return this.http.get<SupplierPaymentDetail>(`${BASE}/payments/${id}`);
  }

  /** What the payment would withhold on its purchases without invoice (HU-CON-27). */
  previewWithholdings(body: WithholdingPreviewRequest): Observable<WithholdingPreviewResponse> {
    return this.http.post<WithholdingPreviewResponse>(`${BASE}/payments/withholding-preview`, body);
  }

  /** The withholding voucher (PDF) of one withholding of a payment. */
  withholdingVoucher(id: string): Observable<Blob> {
    return this.http.get(`/api/v1/accounting/withholdings/${id}/pdf`, { responseType: 'blob' });
  }

  create(body: SupplierPaymentWriteRequest): Observable<SupplierPaymentDetail> {
    return this.http.post<SupplierPaymentDetail>(`${BASE}/payments`, body);
  }

  pay(id: string, expectedUpdatedAt: string): Observable<SupplierPaymentDetail> {
    return this.http.post<SupplierPaymentDetail>(`${BASE}/payments/${id}/pay`, { expectedUpdatedAt });
  }

  cancel(id: string, expectedUpdatedAt: string): Observable<SupplierPaymentDetail> {
    return this.http.post<SupplierPaymentDetail>(`${BASE}/payments/${id}/cancel`, { expectedUpdatedAt });
  }
}
