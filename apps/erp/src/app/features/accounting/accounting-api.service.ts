import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { LEGAL_BOOK_URL_NAMES } from '@rodasoft/domain';
import type {
  AccountingChartInfo,
  BalanceSheetQuery,
  BalanceSheetResponse,
  CashFlowResponse,
  EquityChangesResponse,
  IncomeStatementQuery,
  IncomeStatementResponse,
  LegalBookKind,
  LegalBooksResponse,
  AccountingPeriodItem,
  AccountItem,
  AccountListQuery,
  AccountMappingGroupItem,
  AccountMappingItem,
  ChartImportSummary,
  CostCenterItem,
  DismissPendingInput,
  EffectiveExchangeRate,
  EntryAttachmentItem,
  EntryDetail,
  EntryListQuery,
  EntryListResponse,
  ExchangeRateItem,
  FiscalYearItem,
  MonthCloseDetail,
  MonthCloseListResponse,
  YearCloseDetail,
  YearOpeningDocument,
  LedgerQuery,
  LedgerResponse,
  OpeningEntryResponse,
  PartyOption,
  OpeningImportSummary,
  PendingPostingListResponse,
  ReverseEntryInput,
  SaveEntryInput,
  TrialBalanceQuery,
  TrialBalanceResponse,
  SaveOpeningEntryInput,
  VoidEntryInput,
  SaveAccountInput,
  SaveCostCenterInput,
  UpdateAccountInput,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/accounting';

/** Every call of the accounting foundations screens (HU-CON-01, 07, 08, 09 and the vouchers HU-CON-02, 10, 11, 12, 13). The API checks the permission of each one. */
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

  // ── Monthly close (HU-CON-06) ──
  closings(fiscalYearId?: string): Observable<MonthCloseListResponse> {
    return this.http.get<MonthCloseListResponse>(`${BASE}/closings`, { params: fiscalYearId ? new HttpParams().set('fiscalYearId', fiscalYearId) : undefined });
  }
  closing(period: string): Observable<MonthCloseDetail> {
    return this.http.get<MonthCloseDetail>(`${BASE}/closings/${period}`);
  }
  closeMonth(period: string, expectedUpdatedAt: string): Observable<MonthCloseDetail> {
    return this.http.post<MonthCloseDetail>(`${BASE}/closings/${period}/close`, { expectedUpdatedAt });
  }
  reopenMonth(period: string, reason: string, expectedUpdatedAt: string): Observable<MonthCloseDetail> {
    return this.http.post<MonthCloseDetail>(`${BASE}/closings/${period}/reopen`, { reason, expectedUpdatedAt });
  }

  // ── Year-end close (HU-CON-23) ──
  yearClosing(fiscalYearId: string): Observable<YearCloseDetail> {
    return this.http.get<YearCloseDetail>(`${BASE}/year-closings/${fiscalYearId}`);
  }
  closeYear(fiscalYearId: string, expectedUpdatedAt: string, confirmInflationAdjustment: boolean): Observable<YearCloseDetail> {
    return this.http.post<YearCloseDetail>(`${BASE}/year-closings/${fiscalYearId}/close`, { expectedUpdatedAt, ...(confirmInflationAdjustment ? { confirmInflationAdjustment } : {}) });
  }
  reopenYear(fiscalYearId: string, reason: string, expectedUpdatedAt: string): Observable<YearCloseDetail> {
    return this.http.post<YearCloseDetail>(`${BASE}/year-closings/${fiscalYearId}/reopen`, { reason, expectedUpdatedAt });
  }
  yearOpening(fiscalYearId: string): Observable<YearOpeningDocument> {
    return this.http.get<YearOpeningDocument>(`${BASE}/year-closings/${fiscalYearId}/opening`);
  }
  exportYearOpening(fiscalYearId: string, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${BASE}/year-closings/${fiscalYearId}/opening/export`, { params: new HttpParams().set('format', format), responseType: 'blob' });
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

  // ── Vouchers (HU-CON-02, 10, 11, 12) ──
  private entryParams(query: object): HttpParams {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    return params;
  }
  entries(query: EntryListQuery = {}): Observable<EntryListResponse> {
    return this.http.get<EntryListResponse>(`${BASE}/entries`, { params: this.entryParams(query) });
  }
  exportEntries(query: EntryListQuery, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${BASE}/entries/export`, { params: this.entryParams(query).set('format', format), responseType: 'blob' });
  }
  parties(q = ''): Observable<PartyOption[]> {
    return this.http.get<PartyOption[]>(`${BASE}/entries/parties`, { params: new HttpParams().set('q', q) });
  }
  entry(id: string): Observable<EntryDetail> {
    return this.http.get<EntryDetail>(`${BASE}/entries/${id}`);
  }
  createEntry(body: SaveEntryInput): Observable<EntryDetail> {
    return this.http.post<EntryDetail>(`${BASE}/entries`, body);
  }
  updateEntry(id: string, body: SaveEntryInput): Observable<EntryDetail> {
    return this.http.patch<EntryDetail>(`${BASE}/entries/${id}`, body);
  }
  postEntry(id: string): Observable<EntryDetail> {
    return this.http.post<EntryDetail>(`${BASE}/entries/${id}/post`, {});
  }
  reverseEntry(id: string, body: ReverseEntryInput): Observable<EntryDetail> {
    return this.http.post<EntryDetail>(`${BASE}/entries/${id}/reverse`, body);
  }
  copyEntry(id: string): Observable<EntryDetail> {
    return this.http.post<EntryDetail>(`${BASE}/entries/${id}/copy`, {});
  }
  voidEntry(id: string, body: VoidEntryInput = {}): Observable<EntryDetail> {
    return this.http.post<EntryDetail>(`${BASE}/entries/${id}/void`, body);
  }
  attachments(id: string): Observable<EntryAttachmentItem[]> {
    return this.http.get<EntryAttachmentItem[]>(`${BASE}/entries/${id}/attachments`);
  }
  uploadAttachment(id: string, file: File): Observable<EntryAttachmentItem> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.http.post<EntryAttachmentItem>(`${BASE}/entries/${id}/attachments`, form);
  }
  downloadAttachment(id: string, fileId: string): Observable<Blob> {
    return this.http.get(`${BASE}/entries/${id}/attachments/${fileId}`, { responseType: 'blob' });
  }
  deleteAttachment(id: string, fileId: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/entries/${id}/attachments/${fileId}`);
  }

  // ── "En espera" inbox ──
  pendingPostings(status: 'WAITING' | 'RESOLVED' | 'DISMISSED' | 'ALL' = 'WAITING'): Observable<PendingPostingListResponse> {
    return this.http.get<PendingPostingListResponse>(`${BASE}/pending-postings`, { params: new HttpParams().set('status', status) });
  }
  retryPending(id: string): Observable<{ queued: true }> {
    return this.http.post<{ queued: true }>(`${BASE}/pending-postings/${id}/retry`, {});
  }
  dismissPending(id: string, body: DismissPendingInput): Observable<{ dismissed: true }> {
    return this.http.post<{ dismissed: true }>(`${BASE}/pending-postings/${id}/dismiss`, body);
  }

  // ── Opening entry (HU-CON-13) ──
  openingEntry(): Observable<OpeningEntryResponse> {
    return this.http.get<OpeningEntryResponse>(`${BASE}/opening-entry`);
  }
  saveOpeningEntry(body: SaveOpeningEntryInput): Observable<OpeningEntryResponse> {
    return this.http.put<OpeningEntryResponse>(`${BASE}/opening-entry`, body);
  }
  importOpeningEntry(file: File, dryRun: boolean, date?: string): Observable<OpeningImportSummary> {
    const form = new FormData();
    form.append('file', file, file.name);
    let params = new HttpParams().set('dryRun', String(dryRun));
    if (date) params = params.set('date', date);
    return this.http.post<OpeningImportSummary>(`${BASE}/opening-entry/import`, form, { params });
  }
  postOpeningEntry(): Observable<OpeningEntryResponse> {
    return this.http.post<OpeningEntryResponse>(`${BASE}/opening-entry/post`, {});
  }

  // ── Ledger and trial balance (HU-CON-05, 18) ──
  ledger(query: LedgerQuery): Observable<LedgerResponse> {
    return this.http.get<LedgerResponse>(`${BASE}/ledger`, { params: this.entryParams(query) });
  }
  exportLedger(query: LedgerQuery, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${BASE}/ledger/export`, { params: this.entryParams(query).set('format', format), responseType: 'blob' });
  }
  trialBalance(query: TrialBalanceQuery = {}): Observable<TrialBalanceResponse> {
    return this.http.get<TrialBalanceResponse>(`${BASE}/trial-balance`, { params: this.entryParams(query) });
  }
  exportTrialBalance(query: TrialBalanceQuery, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${BASE}/trial-balance/export`, { params: this.entryParams(query).set('format', format), responseType: 'blob' });
  }

  // ── Financial statements (HU-CON-19, 20, 21) ──
  balanceSheet(query: BalanceSheetQuery = {}): Observable<BalanceSheetResponse> {
    return this.http.get<BalanceSheetResponse>(`${BASE}/statements/balance-sheet`, { params: this.entryParams(query) });
  }
  exportBalanceSheet(query: BalanceSheetQuery, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${BASE}/statements/balance-sheet/export`, { params: this.entryParams(query).set('format', format), responseType: 'blob' });
  }
  incomeStatement(query: IncomeStatementQuery = {}): Observable<IncomeStatementResponse> {
    return this.http.get<IncomeStatementResponse>(`${BASE}/statements/income-statement`, { params: this.entryParams(query) });
  }
  exportIncomeStatement(query: IncomeStatementQuery, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${BASE}/statements/income-statement/export`, { params: this.entryParams(query).set('format', format), responseType: 'blob' });
  }
  equityChanges(fiscalYearId?: string): Observable<EquityChangesResponse> {
    return this.http.get<EquityChangesResponse>(`${BASE}/statements/equity-changes`, { params: this.entryParams({ fiscalYearId }) });
  }
  exportEquityChanges(fiscalYearId: string | undefined, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${BASE}/statements/equity-changes/export`, { params: this.entryParams({ fiscalYearId }).set('format', format), responseType: 'blob' });
  }
  cashFlow(fiscalYearId?: string): Observable<CashFlowResponse> {
    return this.http.get<CashFlowResponse>(`${BASE}/statements/cash-flow`, { params: this.entryParams({ fiscalYearId }) });
  }
  exportCashFlow(fiscalYearId: string | undefined, format: 'xlsx' | 'pdf'): Observable<Blob> {
    return this.http.get(`${BASE}/statements/cash-flow/export`, { params: this.entryParams({ fiscalYearId }).set('format', format), responseType: 'blob' });
  }

  // ── Legal books (HU-CON-22) ──
  legalBooks(fiscalYearId?: string): Observable<LegalBooksResponse> {
    return this.http.get<LegalBooksResponse>(`${BASE}/legal-books`, { params: this.entryParams({ fiscalYearId }) });
  }
  exportLegalBook(book: LegalBookKind, fiscalYearId: string | undefined, firstFolio: number): Observable<Blob> {
    return this.http.get(`${BASE}/legal-books/${LEGAL_BOOK_URL_NAMES[book]}/export`, { params: this.entryParams({ fiscalYearId, firstFolio }), responseType: 'blob' });
  }
}
