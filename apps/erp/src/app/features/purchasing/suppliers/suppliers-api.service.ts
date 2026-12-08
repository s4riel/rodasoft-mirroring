import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  SupplierCountryOption,
  SupplierDetail,
  SupplierDocumentItem,
  SupplierDocumentKind,
  SupplierListQuery,
  SupplierListResponse,
  SupplierNitCheck,
  SupplierWriteRequest,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/purchasing/suppliers';

function paramsOf(query: SupplierListQuery): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  }
  return params;
}

/** Suppliers (CO-01, CO-02, CO-03, CO-03b). */
@Injectable({ providedIn: 'root' })
export class SuppliersApi {
  private readonly http = inject(HttpClient);

  list(query: SupplierListQuery): Observable<SupplierListResponse> {
    return this.http.get<SupplierListResponse>(BASE, { params: paramsOf(query) });
  }

  /** The list as an XLSX with the filters of the screen. */
  export(query: SupplierListQuery): Observable<Blob> {
    return this.http.get(`${BASE}/export`, { params: paramsOf({ ...query, page: undefined, pageSize: undefined }), responseType: 'blob' });
  }

  /** The countries of origin the form of a foreign supplier offers. */
  countries(): Observable<SupplierCountryOption[]> {
    return this.http.get<SupplierCountryOption[]>(`${BASE}/countries`);
  }

  detail(id: string): Observable<SupplierDetail> {
    return this.http.get<SupplierDetail>(`${BASE}/${id}`);
  }

  create(body: SupplierWriteRequest): Observable<SupplierDetail> {
    return this.http.post<SupplierDetail>(BASE, body);
  }

  update(id: string, body: SupplierWriteRequest): Observable<SupplierDetail> {
    return this.http.patch<SupplierDetail>(`${BASE}/${id}`, body);
  }

  /** Asks the SIN about a NIT typed in the form, without saving. */
  checkNit(nit: string): Observable<SupplierNitCheck> {
    return this.http.post<SupplierNitCheck>(`${BASE}/verify-nit`, { nit });
  }

  /** Verifies the NIT of a saved supplier again. */
  verifyNit(id: string): Observable<SupplierDetail> {
    return this.http.post<SupplierDetail>(`${BASE}/${id}/verify-nit`, {});
  }

  deactivate(id: string): Observable<SupplierDetail> {
    return this.http.post<SupplierDetail>(`${BASE}/${id}/deactivate`, {});
  }

  reactivate(id: string): Observable<SupplierDetail> {
    return this.http.post<SupplierDetail>(`${BASE}/${id}/reactivate`, {});
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/${id}`);
  }

  uploadDocument(id: string, file: File, kind: SupplierDocumentKind): Observable<SupplierDocumentItem> {
    const body = new FormData();
    body.append('file', file);
    body.append('kind', kind);
    body.append('name', file.name);
    return this.http.post<SupplierDocumentItem>(`${BASE}/${id}/documents`, body);
  }

  downloadDocument(id: string, documentId: string): Observable<Blob> {
    return this.http.get(`${BASE}/${id}/documents/${documentId}/file`, { responseType: 'blob' });
  }

  removeDocument(id: string, documentId: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/${id}/documents/${documentId}`);
  }
}
