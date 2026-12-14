/** API contracts of the fixed assets module (HU-CON-29, 30). Money values are decimal strings, days are `YYYY-MM-DD`, periods `YYYY-MM`. */
import type { LedgerAccountRef } from './banks-contracts';
import type { AssetAcquisitionSource, DepreciationRunStatus, DisposalKind, FixedAssetStatus, ScheduleRow } from './fixed-assets';

// ── Categories ──

export interface AssetCategoryRow {
  id: string;
  code: string;
  name: string;
  usefulLifeYears: number | null;
  /** Yearly rate in percent. */
  ratePercent: string;
  depreciable: boolean;
  assetAccount: LedgerAccountRef;
  accumulatedAccount: LedgerAccountRef | null;
  /** Null: the run uses the role `depreciation.expense`. */
  expenseAccount: LedgerAccountRef | null;
  status: 'ACTIVE' | 'INACTIVE';
  assetCount: number;
}

export interface AssetCategoryWriteRequest {
  /** Creation only. */
  code?: string;
  name: string;
  usefulLifeYears: number | null;
  ratePercent: string;
  depreciable: boolean;
  assetAccountId: string;
  accumulatedAccountId?: string | null;
  expenseAccountId?: string | null;
  status?: 'ACTIVE' | 'INACTIVE';
}

export interface AssetCategoriesResponse {
  items: AssetCategoryRow[];
  /** The postable accounts a category can point to. */
  accountOptions: LedgerAccountRef[];
}

// ── Assets ──

export interface FixedAssetRow {
  id: string;
  number: string;
  name: string;
  category: { id: string; name: string };
  branch: { id: string; name: string };
  status: FixedAssetStatus;
  acquisitionDate: string;
  acquisitionValue: string;
  accumulated: string;
  bookValue: string;
}

export interface FixedAssetsResponse {
  rows: FixedAssetRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface FixedAssetWriteRequest {
  name: string;
  description?: string | null;
  categoryId: string;
  branchId: string;
  /** Omitted: the cost center of the branch. */
  costCenterId?: string | null;
  responsibleUserId?: string | null;
  responsibleName?: string | null;
  acquisitionSource: AssetAcquisitionSource;
  acquisitionDate: string;
  acquisitionValue: string;
  residualValue?: string | null;
  /** `PURCHASE_INVOICE`: a registered purchase invoice (optional link). */
  purchaseInvoiceId?: string | null;
  /** `OTHER`: the account the asset is booked against. */
  counterAccountId?: string | null;
  /** `EXISTING`: the accumulated depreciation in the opening balance and the day it covers. */
  accumulatedAtStart?: string | null;
  accumulatedAsOf?: string | null;
}

/** What an asset allows to change once created: the value, the category and the dates are part of its entries. */
export interface FixedAssetUpdateRequest {
  name?: string;
  description?: string | null;
  branchId?: string;
  costCenterId?: string | null;
  responsibleUserId?: string | null;
  responsibleName?: string | null;
  expectedUpdatedAt?: string;
}

export interface AssetHistoryRow {
  runId: string;
  period: string;
  amount: string;
  accumulatedAfter: string;
  bookValueAfter: string;
  entry: { id: string; number: string } | null;
}

export interface FixedAssetDetail extends FixedAssetRow {
  description: string | null;
  categoryRate: string;
  costCenter: { id: string; name: string } | null;
  responsibleUser: { id: string; name: string } | null;
  responsibleName: string | null;
  acquisitionSource: AssetAcquisitionSource;
  residualValue: string;
  accumulatedAtStart: string;
  depreciationStartPeriod: string;
  purchaseInvoice: { id: string; number: string } | null;
  counterAccount: LedgerAccountRef | null;
  acquisitionEntry: { id: string; number: string } | null;
  remaining: string;
  history: AssetHistoryRow[];
  schedule: ScheduleRow[];
  disposal: {
    kind: DisposalKind;
    date: string;
    reason: string;
    price: string | null;
    result: string | null;
    counterAccount: LedgerAccountRef | null;
    entry: { id: string; number: string } | null;
  } | null;
  /** Why "Dar de baja" is not offered, when it is not (`ASSET_ALREADY_DISPOSED`, `DEPRECIATION_PENDING`); null when it is. */
  disposeBlocked: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetPurchaseInvoiceOption {
  id: string;
  number: string;
  supplierName: string;
  date: string;
  /** Total less the VAT credit, in Bs. */
  netValue: string;
}

export interface FixedAssetFormContext {
  categories: AssetCategoryRow[];
  branches: { id: string; name: string; costCenterId: string | null }[];
  costCenters: { id: string; code: string; name: string }[];
  users: { id: string; name: string }[];
  purchaseInvoices: AssetPurchaseInvoiceOption[];
  /** The accounts an `OTHER` acquisition or a sale can use. */
  accountOptions: LedgerAccountRef[];
}

export interface AssetDisposalRequest {
  kind: DisposalKind;
  date: string;
  reason: string;
  /** Net of VAT; a sale only. */
  price?: string | null;
  /** The bank, cash or receivable account that receives the price; a sale only. */
  counterAccountId?: string | null;
}

// ── Depreciation runs ──

export interface DepreciationPreviewLine {
  assetId: string;
  number: string;
  name: string;
  categoryName: string;
  costCenterName: string | null;
  amount: string;
  accumulatedAfter: string;
  bookValueAfter: string;
}

export interface DepreciationPreviewResponse {
  period: string;
  lines: DepreciationPreviewLine[];
  total: string;
  /** Why the run cannot be posted now (`PREVIOUS_RUN_MISSING`, `RUN_ALREADY_POSTED`, `ACCOUNTING_PERIOD_CLOSED`, `NOTHING_TO_DEPRECIATE`); null when it can. */
  blocked: string | null;
}

export interface DepreciationRunRow {
  id: string;
  period: string;
  status: DepreciationRunStatus;
  total: string;
  assetCount: number;
  entry: { id: string; number: string } | null;
  cancelReason: string | null;
  createdAt: string;
  /** Latest run of an open month: the only one that can be cancelled. */
  canCancel: boolean;
}

export interface DepreciationRunsResponse {
  rows: DepreciationRunRow[];
  /** The month "Depreciar mes" proposes: the one after the latest posted run. */
  suggestedPeriod: string;
}

export interface DepreciationRunWriteRequest {
  period: string;
}

export interface DepreciationRunCancelRequest {
  reason: string;
}
