import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  TemporaryPasswordResult,
  BackupDownload,
  BackupsSummary,
  BackupView,
  BranchItem,
  EffectiveExchangeRate,
  ExchangeRateItem,
  IntegrationsSummary,
  ApproveUserInput,
  MailSettingsView,
  MailTestResult,
  NumberingSeries,
  OverviewResponse,
  ParametersResponse,
  PermissionGroup,
  RoleItem,
  SaveBranchInput,
  SaveMailSettings,
  SaveRoleInput,
  SettingsCompany,
  SettingsUserItem,
  SettingsUserStatus,
  TaxesInfo,
  UpdateBranchInput,
  UpdateCompanyInput,
  UpdateMembershipInput,
  UpdateNumberingInput,
  UpdateParametersInput,
  UpdateRoleInput,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/settings';

export interface UserFilters {
  status?: SettingsUserStatus;
  roleId?: string;
  branchId?: string;
  q?: string;
}

/** Every call of the Settings screens (HU-CFG-01…04, parameters and overview). The API checks the permission of each one. */
@Injectable({ providedIn: 'root' })
export class SettingsApi {
  private readonly http = inject(HttpClient);

  // ── Overview and parameters ──
  overview(): Observable<OverviewResponse> {
    return this.http.get<OverviewResponse>(`${BASE}/overview`);
  }
  parameters(): Observable<ParametersResponse> {
    return this.http.get<ParametersResponse>(`${BASE}/parameters`);
  }
  updateParameters(body: UpdateParametersInput): Observable<ParametersResponse> {
    return this.http.patch<ParametersResponse>(`${BASE}/parameters`, body);
  }

  // ── Company and branches (HU-CFG-01) ──
  company(): Observable<SettingsCompany> {
    return this.http.get<SettingsCompany>(`${BASE}/company`);
  }
  updateCompany(body: UpdateCompanyInput): Observable<SettingsCompany> {
    return this.http.patch<SettingsCompany>(`${BASE}/company`, body);
  }
  uploadLogo(file: File): Observable<SettingsCompany> {
    const form = new FormData();
    form.append('file', file);
    return this.http.put<SettingsCompany>(`${BASE}/company/logo`, form);
  }
  logo(): Observable<Blob> {
    return this.http.get(`${BASE}/company/logo`, { responseType: 'blob' });
  }
  branches(): Observable<BranchItem[]> {
    return this.http.get<BranchItem[]>(`${BASE}/branches`);
  }
  createBranch(body: SaveBranchInput): Observable<BranchItem> {
    return this.http.post<BranchItem>(`${BASE}/branches`, body);
  }
  updateBranch(id: string, body: UpdateBranchInput): Observable<BranchItem> {
    return this.http.patch<BranchItem>(`${BASE}/branches/${id}`, body);
  }
  deactivateBranch(id: string): Observable<BranchItem> {
    return this.http.post<BranchItem>(`${BASE}/branches/${id}/deactivate`, {});
  }
  reactivateBranch(id: string): Observable<BranchItem> {
    return this.http.post<BranchItem>(`${BASE}/branches/${id}/reactivate`, {});
  }

  // ── Users and roles (HU-CFG-02) ──
  users(filters: UserFilters = {}): Observable<SettingsUserItem[]> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(filters)) if (value) params = params.set(key, value);
    return this.http.get<SettingsUserItem[]>(`${BASE}/users`, { params });
  }
  approveUser(membershipId: string, body: ApproveUserInput): Observable<SettingsUserItem> {
    return this.http.post<SettingsUserItem>(`${BASE}/users/${membershipId}/approve`, body);
  }
  rejectUser(membershipId: string): Observable<SettingsUserItem> {
    return this.http.post<SettingsUserItem>(`${BASE}/users/${membershipId}/reject`, {});
  }
  removeUserRequest(membershipId: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/users/${membershipId}/request`);
  }
  pendingUsersCount(): Observable<{ count: number }> {
    return this.http.get<{ count: number }>(`${BASE}/users/pending-count`);
  }
  updateMembership(membershipId: string, body: UpdateMembershipInput): Observable<SettingsUserItem> {
    return this.http.patch<SettingsUserItem>(`${BASE}/users/${membershipId}`, body);
  }
  deactivateUser(membershipId: string): Observable<SettingsUserItem> {
    return this.http.post<SettingsUserItem>(`${BASE}/users/${membershipId}/deactivate`, {});
  }
  revokeUserSessions(membershipId: string): Observable<SettingsUserItem> {
    return this.http.post<SettingsUserItem>(`${BASE}/users/${membershipId}/sessions/revoke`, {});
  }
  unlockUser(membershipId: string): Observable<SettingsUserItem> {
    return this.http.post<SettingsUserItem>(`${BASE}/users/${membershipId}/unlock`, {});
  }
  setTemporaryPassword(membershipId: string): Observable<TemporaryPasswordResult> {
    return this.http.post<TemporaryPasswordResult>(`${BASE}/users/${membershipId}/password`, {});
  }
  reactivateUser(membershipId: string): Observable<SettingsUserItem> {
    return this.http.post<SettingsUserItem>(`${BASE}/users/${membershipId}/reactivate`, {});
  }
  roles(): Observable<RoleItem[]> {
    return this.http.get<RoleItem[]>(`${BASE}/roles`);
  }
  permissionGroups(): Observable<PermissionGroup[]> {
    return this.http.get<PermissionGroup[]>(`${BASE}/permissions`);
  }
  createRole(body: SaveRoleInput): Observable<RoleItem> {
    return this.http.post<RoleItem>(`${BASE}/roles`, body);
  }
  updateRole(id: string, body: UpdateRoleInput): Observable<RoleItem> {
    return this.http.patch<RoleItem>(`${BASE}/roles/${id}`, body);
  }
  setRolePermissions(id: string, permissions: string[]): Observable<RoleItem> {
    return this.http.put<RoleItem>(`${BASE}/roles/${id}/permissions`, { permissions });
  }
  deleteRole(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/roles/${id}`);
  }

  // ── Numbering (HU-CFG-04) ──
  numbering(): Observable<NumberingSeries[]> {
    return this.http.get<NumberingSeries[]>(`${BASE}/numbering`);
  }
  updateNumbering(key: string, body: UpdateNumberingInput): Observable<NumberingSeries> {
    return this.http.patch<NumberingSeries>(`${BASE}/numbering/${key}`, body);
  }

  // ── Integrations (HU-CFG-05) ──
  integrations(): Observable<IntegrationsSummary> {
    return this.http.get<IntegrationsSummary>(`${BASE}/integrations`);
  }
  saveMail(body: SaveMailSettings): Observable<MailSettingsView> {
    return this.http.put<MailSettingsView>(`${BASE}/integrations/mail`, body);
  }
  disableMail(): Observable<MailSettingsView> {
    return this.http.post<MailSettingsView>(`${BASE}/integrations/mail/disable`, {});
  }
  testMail(to: string): Observable<MailTestResult> {
    return this.http.post<MailTestResult>(`${BASE}/integrations/mail/test`, { to });
  }

  // ── Backups (HU-CFG-07) ──
  backups(): Observable<BackupsSummary> {
    return this.http.get<BackupsSummary>(`${BASE}/backups`);
  }
  runBackup(): Observable<BackupView> {
    return this.http.post<BackupView>(`${BASE}/backups/run`, {});
  }
  backupDownload(id: string): Observable<BackupDownload> {
    return this.http.get<BackupDownload>(`${BASE}/backups/${id}/download`);
  }
  /** The file itself, for the local driver of development (`path` is relative to `/api/v1`). */
  backupFile(path: string): Observable<Blob> {
    return this.http.get(`/api/v1/${path}`, { responseType: 'blob' });
  }

  // ── Taxes and currencies (HU-CFG-03) ──
  taxes(): Observable<TaxesInfo> {
    return this.http.get<TaxesInfo>(`${BASE}/taxes`);
  }
  exchangeRates(): Observable<ExchangeRateItem[]> {
    return this.http.get<ExchangeRateItem[]>(`${BASE}/taxes/exchange-rates`);
  }
  effectiveRate(): Observable<EffectiveExchangeRate> {
    return this.http.get<EffectiveExchangeRate>(`${BASE}/taxes/exchange-rates/effective`);
  }
  setExchangeRate(date: string, rate: string): Observable<ExchangeRateItem> {
    return this.http.put<ExchangeRateItem>(`${BASE}/taxes/exchange-rates/${date}`, { rate });
  }
}
