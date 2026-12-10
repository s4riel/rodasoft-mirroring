import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AssetCategoriesResponse,
  AssetCategoryRow,
  AssetCategoryWriteRequest,
  AssetDisposalRequest,
  DepreciationPreviewResponse,
  DepreciationRunCancelRequest,
  DepreciationRunRow,
  DepreciationRunsResponse,
  DepreciationRunWriteRequest,
  FixedAssetDetail,
  FixedAssetFormContext,
  FixedAssetsResponse,
  FixedAssetStatus,
  FixedAssetUpdateRequest,
  FixedAssetWriteRequest,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/accounting';

const paramsOf = (query: object): HttpParams => {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  return params;
};

/** The filters of the asset list. */
export interface FixedAssetsQuery {
  categoryId?: string;
  branchId?: string;
  status?: FixedAssetStatus | '';
  q?: string;
  page?: number;
  pageSize?: number;
}

/** Every call of the fixed assets screens (HU-CON-29, 30). The API checks the permission of each one. */
@Injectable({ providedIn: 'root' })
export class FixedAssetsApi {
  private readonly http = inject(HttpClient);

  categories(includeInactive = false): Observable<AssetCategoriesResponse> {
    return this.http.get<AssetCategoriesResponse>(`${BASE}/asset-categories`, { params: paramsOf({ includeInactive: includeInactive ? 'true' : undefined }) });
  }
  createCategory(body: AssetCategoryWriteRequest): Observable<AssetCategoryRow> {
    return this.http.post<AssetCategoryRow>(`${BASE}/asset-categories`, body);
  }
  updateCategory(id: string, body: AssetCategoryWriteRequest): Observable<AssetCategoryRow> {
    return this.http.patch<AssetCategoryRow>(`${BASE}/asset-categories/${id}`, body);
  }

  assets(query: FixedAssetsQuery): Observable<FixedAssetsResponse> {
    return this.http.get<FixedAssetsResponse>(`${BASE}/fixed-assets`, { params: paramsOf(query) });
  }
  formContext(): Observable<FixedAssetFormContext> {
    return this.http.get<FixedAssetFormContext>(`${BASE}/fixed-assets/form-context`);
  }
  asset(id: string): Observable<FixedAssetDetail> {
    return this.http.get<FixedAssetDetail>(`${BASE}/fixed-assets/${id}`);
  }
  createAsset(body: FixedAssetWriteRequest): Observable<FixedAssetDetail> {
    return this.http.post<FixedAssetDetail>(`${BASE}/fixed-assets`, body);
  }
  updateAsset(id: string, body: FixedAssetUpdateRequest): Observable<FixedAssetDetail> {
    return this.http.patch<FixedAssetDetail>(`${BASE}/fixed-assets/${id}`, body);
  }
  dispose(id: string, body: AssetDisposalRequest): Observable<FixedAssetDetail> {
    return this.http.post<FixedAssetDetail>(`${BASE}/fixed-assets/${id}/dispose`, body);
  }

  runs(): Observable<DepreciationRunsResponse> {
    return this.http.get<DepreciationRunsResponse>(`${BASE}/depreciation-runs`);
  }
  preview(period: string): Observable<DepreciationPreviewResponse> {
    return this.http.get<DepreciationPreviewResponse>(`${BASE}/depreciation-runs/preview`, { params: paramsOf({ period }) });
  }
  postRun(body: DepreciationRunWriteRequest): Observable<DepreciationRunRow> {
    return this.http.post<DepreciationRunRow>(`${BASE}/depreciation-runs`, body);
  }
  cancelRun(id: string, body: DepreciationRunCancelRequest): Observable<DepreciationRunRow> {
    return this.http.post<DepreciationRunRow>(`${BASE}/depreciation-runs/${id}/cancel`, body);
  }
}
