import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  ApportionmentPreview,
  ApportionmentQuery,
  ImportBranchOption,
  ImportConfirmRequest,
  ImportCostsRequest,
  ImportFileDetail,
  ImportFileListQuery,
  ImportFileListResponse,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/purchasing/imports';

function paramsOf(query: object): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  }
  return params;
}

/** Import files (CO-13 to CO-17). */
@Injectable({ providedIn: 'root' })
export class ImportsApi {
  private readonly http = inject(HttpClient);

  list(query: ImportFileListQuery): Observable<ImportFileListResponse> {
    return this.http.get<ImportFileListResponse>(BASE, { params: paramsOf(query) });
  }

  detail(id: string): Observable<ImportFileDetail> {
    return this.http.get<ImportFileDetail>(`${BASE}/${id}`);
  }

  /** The branches the user operates, for the branch of the apportionment. */
  branches(): Observable<ImportBranchOption[]> {
    return this.http.get<ImportBranchOption[]>(`${BASE}/branches`);
  }

  ship(id: string, expectedUpdatedAt: string): Observable<ImportFileDetail> {
    return this.http.post<ImportFileDetail>(`${BASE}/${id}/ship`, { expectedUpdatedAt });
  }

  arrive(id: string, expectedUpdatedAt: string): Observable<ImportFileDetail> {
    return this.http.post<ImportFileDetail>(`${BASE}/${id}/arrive`, { expectedUpdatedAt });
  }

  cancel(id: string, expectedUpdatedAt: string): Observable<ImportFileDetail> {
    return this.http.post<ImportFileDetail>(`${BASE}/${id}/cancel`, { expectedUpdatedAt });
  }

  saveCosts(id: string, body: ImportCostsRequest): Observable<ImportFileDetail> {
    return this.http.put<ImportFileDetail>(`${BASE}/${id}/costs`, body);
  }

  apportionment(id: string, query: ApportionmentQuery): Observable<ApportionmentPreview> {
    return this.http.get<ApportionmentPreview>(`${BASE}/${id}/apportionment`, { params: paramsOf(query) });
  }

  confirm(id: string, body: ImportConfirmRequest): Observable<ImportFileDetail> {
    return this.http.post<ImportFileDetail>(`${BASE}/${id}/confirm`, body);
  }
}
