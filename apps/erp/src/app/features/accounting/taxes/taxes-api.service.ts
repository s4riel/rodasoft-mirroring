import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  BankingRiskResponse,
  TaxCalendarResponse,
  TaxReturnContext,
  TaxReturnDetail,
  TaxReturnFileRequest,
  TaxReturnPayRequest,
  TaxReturnReopenRequest,
  TaxReturnUpdateRequest,
  WithholdingsResponse,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/accounting';

/** Every call of the taxes screens (HU-CON-24 to 28). The API checks the permission of each one. */
@Injectable({ providedIn: 'root' })
export class TaxesApi {
  private readonly http = inject(HttpClient);

  calendar(year?: number): Observable<TaxCalendarResponse> {
    return this.http.get<TaxCalendarResponse>(`${BASE}/taxes/calendar`, { params: year ? new HttpParams().set('year', String(year)) : undefined });
  }
  context(): Observable<TaxReturnContext> {
    return this.http.get<TaxReturnContext>(`${BASE}/taxes/context`);
  }

  taxReturn(form: string, period: string): Observable<TaxReturnDetail> {
    return this.http.get<TaxReturnDetail>(`${BASE}/tax-returns/${form}/${period}`);
  }
  update(form: string, period: string, body: TaxReturnUpdateRequest): Observable<TaxReturnDetail> {
    return this.http.put<TaxReturnDetail>(`${BASE}/tax-returns/${form}/${period}`, body);
  }
  provision(year: string): Observable<TaxReturnDetail> {
    return this.http.post<TaxReturnDetail>(`${BASE}/tax-returns/F500/${year}/provision`, {});
  }
  file(form: string, period: string, body: TaxReturnFileRequest): Observable<TaxReturnDetail> {
    return this.http.post<TaxReturnDetail>(`${BASE}/tax-returns/${form}/${period}/file`, body);
  }
  pay(form: string, period: string, body: TaxReturnPayRequest): Observable<TaxReturnDetail> {
    return this.http.post<TaxReturnDetail>(`${BASE}/tax-returns/${form}/${period}/pay`, body);
  }
  reopen(form: string, period: string, body: TaxReturnReopenRequest): Observable<TaxReturnDetail> {
    return this.http.post<TaxReturnDetail>(`${BASE}/tax-returns/${form}/${period}/reopen`, body);
  }

  withholdings(month: string): Observable<WithholdingsResponse> {
    return this.http.get<WithholdingsResponse>(`${BASE}/withholdings`, { params: new HttpParams().set('month', month) });
  }
  exportWithholdings(month: string): Observable<Blob> {
    return this.http.get(`${BASE}/withholdings/export`, { params: new HttpParams().set('month', month), responseType: 'blob' });
  }
  withholdingVoucher(id: string): Observable<Blob> {
    return this.http.get(`${BASE}/withholdings/${id}/pdf`, { responseType: 'blob' });
  }

  bankingRisk(from: string, to: string): Observable<BankingRiskResponse> {
    return this.http.get<BankingRiskResponse>(`${BASE}/taxes/banking-risk`, { params: new HttpParams().set('from', from).set('to', to) });
  }
  exportBankingRisk(from: string, to: string): Observable<Blob> {
    return this.http.get(`${BASE}/taxes/banking-risk/export`, { params: new HttpParams().set('from', from).set('to', to), responseType: 'blob' });
  }
}
