import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  WebCatalogBulkRequest,
  WebCatalogBulkResponse,
  WebCatalogItem,
  WebCatalogListResponse,
  WebCatalogQuery,
  WebCatalogUpdateRequest,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/inventory/web-catalog';

/** HU-TIE-02 · what the ERP controls of the online catalog. */
@Injectable({ providedIn: 'root' })
export class WebCatalogApi {
  private readonly http = inject(HttpClient);

  list(query: WebCatalogQuery): Observable<WebCatalogListResponse> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<WebCatalogListResponse>(BASE, { params });
  }

  update(id: string, body: WebCatalogUpdateRequest): Observable<WebCatalogItem> {
    return this.http.patch<WebCatalogItem>(`${BASE}/${id}`, body);
  }

  bulk(body: WebCatalogBulkRequest): Observable<WebCatalogBulkResponse> {
    return this.http.post<WebCatalogBulkResponse>(`${BASE}/bulk`, body);
  }
}
