import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  ActivityAgenda,
  ActivityAgendaQuery,
  ActivityItem,
  ActivitySummary,
  ChangeStageInput,
  CompleteActivityInput,
  CrmCreditListItem,
  CrmCreditListQuery,
  CrmCustomerDetail,
  CrmCustomerListQuery,
  CrmCustomerListResponse,
  CrmOptions,
  CrmSegmentItem,
  CrmSegmentListQuery,
  CrmSegmentListResponse,
  CustomerContactItem,
  CustomerDocumentFile,
  CustomerHistoryItem,
  CustomerImportCommitResponse,
  CustomerImportPreviewResponse,
  CustomerOverview,
  OpportunityBoard,
  OpportunityBoardQuery,
  OpportunityDetail,
  OverdueActivityQuery,
  Page,
  PendingCount,
  QuoteListResponse,
  RescheduleActivitiesInput,
  SaveContactInput,
  SaveCrmActivityInput,
  SaveCrmCustomerInput,
  SaveOpportunityInput,
  SaveSegmentInput,
  SegmentExportFormat,
  SegmentMember,
  SegmentPreview,
  SegmentRules,
  SetCreditInput,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/crm';

/** The query as URL parameters: what is not set is left out. */
function paramsOf(query: object): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  }
  return params;
}

/** Every call of the CRM screens (HU-CRM-01…12). The API checks the permission of each one. */
@Injectable({ providedIn: 'root' })
export class CrmApi {
  private readonly http = inject(HttpClient);

  options(): Observable<CrmOptions> {
    return this.http.get<CrmOptions>(`${BASE}/options`);
  }

  // ── Customers ──

  customers(query: CrmCustomerListQuery): Observable<CrmCustomerListResponse> {
    return this.http.get<CrmCustomerListResponse>(`${BASE}/customers`, { params: paramsOf(query) });
  }

  exportCustomers(query: CrmCustomerListQuery): Observable<Blob> {
    return this.http.get(`${BASE}/customers/export`, { params: paramsOf({ ...query, page: undefined, pageSize: undefined }), responseType: 'blob' });
  }

  customer(id: string): Observable<CrmCustomerDetail> {
    return this.http.get<CrmCustomerDetail>(`${BASE}/customers/${id}`);
  }

  createCustomer(body: SaveCrmCustomerInput): Observable<CrmCustomerDetail> {
    return this.http.post<CrmCustomerDetail>(`${BASE}/customers`, body);
  }

  updateCustomer(id: string, body: SaveCrmCustomerInput): Observable<CrmCustomerDetail> {
    return this.http.patch<CrmCustomerDetail>(`${BASE}/customers/${id}`, body);
  }

  deactivateCustomer(id: string): Observable<CrmCustomerDetail> {
    return this.http.post<CrmCustomerDetail>(`${BASE}/customers/${id}/deactivate`, {});
  }

  reactivateCustomer(id: string): Observable<CrmCustomerDetail> {
    return this.http.post<CrmCustomerDetail>(`${BASE}/customers/${id}/reactivate`, {});
  }

  overview(id: string): Observable<CustomerOverview> {
    return this.http.get<CustomerOverview>(`${BASE}/customers/${id}/overview`);
  }

  history(id: string, page = 1, pageSize = 10): Observable<Page<CustomerHistoryItem>> {
    return this.http.get<Page<CustomerHistoryItem>>(`${BASE}/customers/${id}/documents-history`, { params: paramsOf({ page, pageSize }) });
  }

  // ── Files ──

  uploadFile(id: string, file: File, name?: string): Observable<CustomerDocumentFile> {
    const body = new FormData();
    body.append('file', file);
    if (name) body.append('name', name);
    return this.http.post<CustomerDocumentFile>(`${BASE}/customers/${id}/files`, body);
  }

  downloadFile(id: string, fileId: string): Observable<Blob> {
    return this.http.get(`${BASE}/customers/${id}/files/${fileId}`, { responseType: 'blob' });
  }

  removeFile(id: string, fileId: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/customers/${id}/files/${fileId}`);
  }

  // ── Contacts ──

  contacts(id: string): Observable<CustomerContactItem[]> {
    return this.http.get<CustomerContactItem[]>(`${BASE}/customers/${id}/contacts`);
  }

  createContact(id: string, body: SaveContactInput): Observable<CustomerContactItem> {
    return this.http.post<CustomerContactItem>(`${BASE}/customers/${id}/contacts`, body);
  }

  updateContact(id: string, contactId: string, body: SaveContactInput): Observable<CustomerContactItem> {
    return this.http.patch<CustomerContactItem>(`${BASE}/customers/${id}/contacts/${contactId}`, body);
  }

  setPrimaryContact(id: string, contactId: string): Observable<CustomerContactItem> {
    return this.http.post<CustomerContactItem>(`${BASE}/customers/${id}/contacts/${contactId}/primary`, {});
  }

  removeContact(id: string, contactId: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/customers/${id}/contacts/${contactId}`);
  }

  // ── Credit ──

  credits(query: CrmCreditListQuery): Observable<Page<CrmCreditListItem>> {
    return this.http.get<Page<CrmCreditListItem>>(`${BASE}/credits`, { params: paramsOf(query) });
  }

  exportCredits(query: CrmCreditListQuery): Observable<Blob> {
    return this.http.get(`${BASE}/credits/export`, { params: paramsOf({ ...query, page: undefined, pageSize: undefined }), responseType: 'blob' });
  }

  setCredit(id: string, body: SetCreditInput): Observable<CrmCustomerDetail> {
    return this.http.patch<CrmCustomerDetail>(`${BASE}/customers/${id}/credit`, body);
  }

  // ── Import ──

  importTemplate(): Observable<Blob> {
    return this.http.get(`${BASE}/customers/import/template`, { responseType: 'blob' });
  }

  importPreview(file: File): Observable<CustomerImportPreviewResponse> {
    return this.http.post<CustomerImportPreviewResponse>(`${BASE}/customers/import/preview`, fileBody(file));
  }

  importCommit(file: File): Observable<CustomerImportCommitResponse> {
    return this.http.post<CustomerImportCommitResponse>(`${BASE}/customers/import/commit`, fileBody(file));
  }

  importErrorReport(file: File): Observable<Blob> {
    return this.http.post(`${BASE}/customers/import/error-report`, fileBody(file), { responseType: 'blob' });
  }

  // ── Opportunities ──

  board(query: OpportunityBoardQuery): Observable<OpportunityBoard> {
    return this.http.get<OpportunityBoard>(`${BASE}/opportunities/board`, { params: paramsOf(query) });
  }

  exportOpportunities(query: OpportunityBoardQuery): Observable<Blob> {
    return this.http.get(`${BASE}/opportunities/export`, { params: paramsOf(query), responseType: 'blob' });
  }

  opportunity(id: string): Observable<OpportunityDetail> {
    return this.http.get<OpportunityDetail>(`${BASE}/opportunities/${id}`);
  }

  createOpportunity(body: SaveOpportunityInput): Observable<OpportunityDetail> {
    return this.http.post<OpportunityDetail>(`${BASE}/opportunities`, body);
  }

  updateOpportunity(id: string, body: SaveOpportunityInput): Observable<OpportunityDetail> {
    return this.http.patch<OpportunityDetail>(`${BASE}/opportunities/${id}`, body);
  }

  changeStage(id: string, body: ChangeStageInput): Observable<OpportunityDetail> {
    return this.http.post<OpportunityDetail>(`${BASE}/opportunities/${id}/stage`, body);
  }

  reopen(id: string, expectedUpdatedAt: string): Observable<OpportunityDetail> {
    return this.http.post<OpportunityDetail>(`${BASE}/opportunities/${id}/reopen`, { expectedUpdatedAt });
  }

  /** The quotes of a customer, for the opportunity form (it needs the sales permission to read them). */
  quotesOf(customerId: string): Observable<QuoteListResponse> {
    return this.http.get<QuoteListResponse>('/api/v1/sales/quotes', { params: paramsOf({ customerId, pageSize: 50 }) });
  }

  // ── Activities ──

  agenda(query: ActivityAgendaQuery): Observable<ActivityAgenda> {
    return this.http.get<ActivityAgenda>(`${BASE}/activities`, { params: paramsOf(query) });
  }

  summary(ownerId?: string): Observable<ActivitySummary> {
    return this.http.get<ActivitySummary>(`${BASE}/activities/summary`, { params: paramsOf({ ownerId }) });
  }

  overdue(query: OverdueActivityQuery): Observable<Page<ActivityItem>> {
    return this.http.get<Page<ActivityItem>>(`${BASE}/activities/overdue`, { params: paramsOf(query) });
  }

  pendingCount(): Observable<PendingCount> {
    return this.http.get<PendingCount>(`${BASE}/activities/pending-count`);
  }

  activityHistory(filter: { customerId?: string; opportunityId?: string }): Observable<ActivityItem[]> {
    return this.http.get<ActivityItem[]>(`${BASE}/activities/history`, { params: paramsOf(filter) });
  }

  createActivity(body: SaveCrmActivityInput): Observable<ActivityItem> {
    return this.http.post<ActivityItem>(`${BASE}/activities`, body);
  }

  completeActivity(id: string, body: CompleteActivityInput): Observable<ActivityItem> {
    return this.http.post<ActivityItem>(`${BASE}/activities/${id}/complete`, body);
  }

  reschedule(body: RescheduleActivitiesInput): Observable<{ rescheduled: number }> {
    return this.http.post<{ rescheduled: number }>(`${BASE}/activities/reschedule`, body);
  }

  // ── Segments ──

  segments(query: CrmSegmentListQuery): Observable<CrmSegmentListResponse> {
    return this.http.get<CrmSegmentListResponse>(`${BASE}/segments`, { params: paramsOf(query) });
  }

  segment(id: string): Observable<CrmSegmentItem> {
    return this.http.get<CrmSegmentItem>(`${BASE}/segments/${id}`);
  }

  createSegment(body: SaveSegmentInput): Observable<CrmSegmentItem> {
    return this.http.post<CrmSegmentItem>(`${BASE}/segments`, body);
  }

  updateSegment(id: string, body: SaveSegmentInput): Observable<CrmSegmentItem> {
    return this.http.patch<CrmSegmentItem>(`${BASE}/segments/${id}`, body);
  }

  removeSegment(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/segments/${id}`);
  }

  previewSegment(rules: SegmentRules): Observable<SegmentPreview> {
    return this.http.post<SegmentPreview>(`${BASE}/segments/preview`, { rules });
  }

  segmentMembers(id: string): Observable<SegmentMember[]> {
    return this.http.get<SegmentMember[]>(`${BASE}/segments/${id}/members`);
  }

  exportSegment(id: string, format: SegmentExportFormat): Observable<Blob> {
    return this.http.get(`${BASE}/segments/${id}/export`, { params: paramsOf({ format }), responseType: 'blob' });
  }
}

function fileBody(file: File): FormData {
  const body = new FormData();
  body.append('file', file);
  return body;
}
