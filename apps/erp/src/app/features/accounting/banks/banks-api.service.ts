import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AcceptSuggestionsRequest,
  BankAccountRow,
  BankAccountsResponse,
  BankAccountWriteRequest,
  BankCancelRequest,
  BankLedgerResponse,
  BankMovementDetail,
  BankMovementFormContext,
  BankMovementsResponse,
  BankMovementType,
  BankMovementWriteRequest,
  BankReconciliationDetail,
  MatchRequest,
  ReconciliationCloseRequest,
  ReconciliationReopenRequest,
  StartReconciliationRequest,
  StatementLineVoucherRequest,
  StatementLineVoucherResponse,
  StatementDetail,
  StatementPreview,
  StatementsResponse,
  StatementTemplate,
  StatementTemplateResponse,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/accounting';

const paramsOf = (query: object): HttpParams => {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  return params;
};

/** What the statement upload sends next to the file. */
export interface StatementUploadFields {
  bankAccountId: string;
  template?: StatementTemplate | null;
  openingBalance?: string | null;
  closingBalance?: string | null;
  confirmUnbalanced?: boolean;
}

const formOf = (file: File, fields: StatementUploadFields): FormData => {
  const form = new FormData();
  form.set('file', file, file.name);
  form.set('bankAccountId', fields.bankAccountId);
  if (fields.template) form.set('template', JSON.stringify(fields.template));
  if (fields.openingBalance) form.set('openingBalance', fields.openingBalance);
  if (fields.closingBalance) form.set('closingBalance', fields.closingBalance);
  if (fields.confirmUnbalanced) form.set('confirmUnbalanced', 'true');
  return form;
};

/** Every call of the banks screens (HU-CON-16, 17, 04). The API checks the permission of each one. */
@Injectable({ providedIn: 'root' })
export class BanksApi {
  private readonly http = inject(HttpClient);

  // ── Accounts ──
  accounts(includeInactive = false): Observable<BankAccountsResponse> {
    return this.http.get<BankAccountsResponse>(`${BASE}/bank-accounts`, { params: paramsOf({ includeInactive: includeInactive || undefined }) });
  }
  createAccount(body: BankAccountWriteRequest): Observable<BankAccountRow> {
    return this.http.post<BankAccountRow>(`${BASE}/bank-accounts`, body);
  }
  updateAccount(id: string, body: BankAccountWriteRequest): Observable<BankAccountRow> {
    return this.http.patch<BankAccountRow>(`${BASE}/bank-accounts/${id}`, body);
  }
  deactivateAccount(id: string): Observable<BankAccountRow> {
    return this.http.post<BankAccountRow>(`${BASE}/bank-accounts/${id}/deactivate`, {});
  }
  activateAccount(id: string): Observable<BankAccountRow> {
    return this.http.post<BankAccountRow>(`${BASE}/bank-accounts/${id}/activate`, {});
  }
  ledger(id: string, range: { from?: string; to?: string } = {}): Observable<BankLedgerResponse> {
    return this.http.get<BankLedgerResponse>(`${BASE}/bank-accounts/${id}/movements`, { params: paramsOf(range) });
  }
  template(id: string): Observable<StatementTemplateResponse> {
    return this.http.get<StatementTemplateResponse>(`${BASE}/bank-accounts/${id}/statement-template`);
  }
  saveTemplate(id: string, template: StatementTemplate): Observable<StatementTemplateResponse> {
    return this.http.put<StatementTemplateResponse>(`${BASE}/bank-accounts/${id}/statement-template`, { template });
  }

  // ── Movements ──
  movementContext(): Observable<BankMovementFormContext> {
    return this.http.get<BankMovementFormContext>(`${BASE}/bank-movements/form-context`);
  }
  movements(query: { bankAccountId?: string; type?: BankMovementType; from?: string; to?: string; page?: number; pageSize?: number } = {}): Observable<BankMovementsResponse> {
    return this.http.get<BankMovementsResponse>(`${BASE}/bank-movements`, { params: paramsOf(query) });
  }
  movement(id: string): Observable<BankMovementDetail> {
    return this.http.get<BankMovementDetail>(`${BASE}/bank-movements/${id}`);
  }
  createMovement(body: BankMovementWriteRequest): Observable<BankMovementDetail> {
    return this.http.post<BankMovementDetail>(`${BASE}/bank-movements`, body);
  }
  cancelMovement(id: string, body: BankCancelRequest): Observable<BankMovementDetail> {
    return this.http.post<BankMovementDetail>(`${BASE}/bank-movements/${id}/cancel`, body);
  }

  // ── Statements ──
  previewStatement(file: File, fields: StatementUploadFields): Observable<StatementPreview> {
    return this.http.post<StatementPreview>(`${BASE}/bank-statements/preview`, formOf(file, fields));
  }
  importStatement(file: File, fields: StatementUploadFields): Observable<StatementDetail> {
    return this.http.post<StatementDetail>(`${BASE}/bank-statements`, formOf(file, fields));
  }
  statements(bankAccountId?: string): Observable<StatementsResponse> {
    return this.http.get<StatementsResponse>(`${BASE}/bank-statements`, { params: paramsOf({ bankAccountId }) });
  }
  statement(id: string): Observable<StatementDetail> {
    return this.http.get<StatementDetail>(`${BASE}/bank-statements/${id}`);
  }
  removeStatement(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/bank-statements/${id}`);
  }

  // ── Reconciliation ──
  reconciliation(bankAccountId: string, period: string): Observable<BankReconciliationDetail> {
    return this.http.get<BankReconciliationDetail>(`${BASE}/reconciliations/${bankAccountId}/${period}`);
  }
  startReconciliation(bankAccountId: string, period: string, body: StartReconciliationRequest): Observable<BankReconciliationDetail> {
    return this.http.post<BankReconciliationDetail>(`${BASE}/reconciliations/${bankAccountId}/${period}/start`, body);
  }
  match(bankAccountId: string, period: string, body: MatchRequest): Observable<BankReconciliationDetail> {
    return this.http.post<BankReconciliationDetail>(`${BASE}/reconciliations/${bankAccountId}/${period}/matches`, body);
  }
  acceptSuggestions(bankAccountId: string, period: string, body: AcceptSuggestionsRequest): Observable<BankReconciliationDetail> {
    return this.http.post<BankReconciliationDetail>(`${BASE}/reconciliations/${bankAccountId}/${period}/matches/accept-suggestions`, body);
  }
  unmatch(bankAccountId: string, period: string, groupId: string, expectedUpdatedAt: string): Observable<BankReconciliationDetail> {
    return this.http.delete<BankReconciliationDetail>(`${BASE}/reconciliations/${bankAccountId}/${period}/matches/${groupId}`, { params: paramsOf({ expectedUpdatedAt }) });
  }
  closeReconciliation(bankAccountId: string, period: string, body: ReconciliationCloseRequest): Observable<BankReconciliationDetail> {
    return this.http.post<BankReconciliationDetail>(`${BASE}/reconciliations/${bankAccountId}/${period}/close`, body);
  }
  reopenReconciliation(bankAccountId: string, period: string, body: ReconciliationReopenRequest): Observable<BankReconciliationDetail> {
    return this.http.post<BankReconciliationDetail>(`${BASE}/reconciliations/${bankAccountId}/${period}/reopen`, body);
  }
  createVoucher(bankAccountId: string, period: string, lineId: string, body: StatementLineVoucherRequest): Observable<StatementLineVoucherResponse> {
    return this.http.post<StatementLineVoucherResponse>(`${BASE}/reconciliations/${bankAccountId}/${period}/statement-lines/${lineId}/voucher`, body);
  }
}
