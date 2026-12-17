import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { ReportFormat, ReportResult } from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/reports';

/** The filters every report takes. */
export interface ReportFilters {
  from: string;
  to: string;
  /** One branch; empty = every branch the user may see. */
  branchId?: string | null;
  compare?: boolean;
}

/** Every call of the reports screens: `GET /reports/<area>/<report>` and its `/export`. The API checks the permission of each one. */
@Injectable({ providedIn: 'root' })
export class ReportsApi {
  private readonly http = inject(HttpClient);

  get<T = unknown>(path: string, filters: ReportFilters): Observable<ReportResult<T>> {
    return this.http.get<ReportResult<T>>(`${BASE}/${path}`, { params: this.params(filters) });
  }

  export(path: string, filters: ReportFilters, format: ReportFormat): Observable<Blob> {
    return this.http.get(`${BASE}/${path}/export`, { params: this.params(filters).set('format', format), responseType: 'blob' });
  }

  private params(filters: ReportFilters): HttpParams {
    let params = new HttpParams().set('from', filters.from).set('to', filters.to);
    if (filters.branchId) params = params.set('branchId', filters.branchId);
    if (filters.compare) params = params.set('compare', 'true');
    return params;
  }
}
