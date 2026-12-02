import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AccountingChartInfo,
  AccountingPeriodItem,
  AccountItem,
  AccountListQuery,
  AccountMappingGroupItem,
  AccountMappingItem,
  ChartImportSummary,
  CostCenterItem,
  EffectiveExchangeRate,
  ExchangeRateItem,
  FiscalYearItem,
  SaveAccountInput,
  SaveCostCenterInput,
  UpdateAccountInput,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/accounting';

/** Every call of the accounting foundations screens (HU-CON-01, 07, 08, 09). The API checks the permission of each one. */
@Injectable({ providedIn: 'root' })
export class AccountingApi {
  private readonly http = inject(HttpClient);

  // ── Chart of accounts ──
  accounts(query: AccountListQuery = {}): Observable<AccountItem[]> {
    let params = new HttpParams();
    if (query.q) params = params.set('q', query.q);
    if (query.status) params = params.set('status', query.status);
    if (query.postable !== undefined) params = params.set('postable', String(query.postable));
    return this.http.get<AccountItem[]>(`${BASE}/accounts`, { params });
  }
  chartInfo(): Observable<AccountingChartInfo> {
    return this.http.get<AccountingChartInfo>(`${BASE}/accounts/info`);
  }
  createAccount(body: SaveAccountInput): Observable<AccountItem> {
    return this.http.post<AccountItem>(`${BASE}/accounts`, body);
  }
  updateAccount(id: string, body: UpdateAccountInput): Observable<AccountItem> {
    return this.http.patch<AccountItem>(`${BASE}/accounts/${id}`, body);
  }
  deactivateAccount(id: string): Observable<AccountItem> {
    return this.http.post<AccountItem>(`${BASE}/accounts/${id}/deactivate`, {});
  }
  activateAccount(id: string): Observable<AccountItem> {
    return this.http.post<AccountItem>(`${BASE}/accounts/${id}/activate`, {});
  }
  deleteAccount(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/accounts/${id}`);
  }
  exportAccounts(): Observable<Blob> {
    return this.http.get(`${BASE}/accounts/export`, { responseType: 'blob' });
  }
  importTemplate(): Observable<Blob> {
    return this.http.get(`${BASE}/accounts/import-template`, { responseType: 'blob' });
  }
  /** With `dryRun` the file is only validated and reported; without it the chart is replaced. */
  importAccounts(file: File, dryRun: boolean): Observable<ChartImportSummary> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.http.post<ChartImportSummary>(`${BASE}/accounts/import`, form, { params: new HttpParams().set('dryRun', String(dryRun)) });
  }

  // ── Fiscal years ──
  fiscalYears(): Observable<FiscalYearItem[]> {
    return this.http.get<FiscalYearItem[]>(`${BASE}/fiscal-years`);
  }
  periods(fiscalYearId: string): Observable<AccountingPeriodItem[]> {
    return this.http.get<AccountingPeriodItem[]>(`${BASE}/fiscal-years/${fiscalYearId}/periods`);
  }
  createFiscalYear(year: number): Observable<FiscalYearItem> {
    return this.http.post<FiscalYearItem>(`${BASE}/fiscal-years`, { year });
  }

  // ── Setup ──
  mappings(): Observable<AccountMappingGroupItem[]> {
    return this.http.get<AccountMappingGroupItem[]>(`${BASE}/mappings`);
  }
  setMapping(role: string, accountId: string | null): Observable<AccountMappingItem> {
    return this.http.put<AccountMappingItem>(`${BASE}/mappings/${encodeURIComponent(role)}`, { accountId });
  }
  costCenters(): Observable<CostCenterItem[]> {
    return this.http.get<CostCenterItem[]>(`${BASE}/cost-centers`);
  }
  createCostCenter(body: SaveCostCenterInput): Observable<CostCenterItem> {
    return this.http.post<CostCenterItem>(`${BASE}/cost-centers`, body);
  }
  updateCostCenter(id: string, body: Partial<SaveCostCenterInput>): Observable<CostCenterItem> {
    return this.http.patch<CostCenterItem>(`${BASE}/cost-centers/${id}`, body);
  }
  deleteCostCenter(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/cost-centers/${id}`);
  }
  exchangeRates(): Observable<ExchangeRateItem[]> {
    return this.http.get<ExchangeRateItem[]>(`${BASE}/exchange-rates`);
  }
  effectiveRate(): Observable<EffectiveExchangeRate> {
    return this.http.get<EffectiveExchangeRate>(`${BASE}/exchange-rates/effective`);
  }
  setExchangeRate(date: string, rate: string): Observable<ExchangeRateItem> {
    return this.http.put<ExchangeRateItem>(`${BASE}/exchange-rates/${date}`, { rate });
  }
}
