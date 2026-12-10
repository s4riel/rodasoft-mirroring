import type { AssetCategoryRow, DepreciationPreviewResponse, DepreciationRunRow, FixedAssetDetail, FixedAssetFormContext, FixedAssetRow } from '@rodasoft/domain';

export const BASE = '/api/v1/accounting';
export const MANAGER = ['accounting.assets.view', 'accounting.assets.manage'];
export const VIEWER = ['accounting.assets.view'];

const ledger = { id: 'l1', code: '1.2.2.04', name: 'Equipos de computación' };

export const category = (over: Partial<AssetCategoryRow> = {}): AssetCategoryRow => ({
  id: 'c1',
  code: 'COMPUTERS',
  name: 'Equipos de computación',
  usefulLifeYears: 4,
  ratePercent: '25',
  depreciable: true,
  assetAccount: ledger,
  accumulatedAccount: { id: 'l2', code: '1.2.2.05', name: 'Depreciación acumulada equipos de computación' },
  expenseAccount: null,
  status: 'ACTIVE',
  assetCount: 1,
  ...over,
});

export const assetRow = (over: Partial<FixedAssetRow> = {}): FixedAssetRow => ({
  id: 'a1',
  number: 'AF-0001',
  name: 'Laptop de contabilidad',
  category: { id: 'c1', name: 'Equipos de computación' },
  branch: { id: 'br1', name: 'Casa matriz' },
  status: 'ACTIVE',
  acquisitionDate: '2026-10-15',
  acquisitionValue: '4800.00',
  accumulated: '200.00',
  bookValue: '4600.00',
  ...over,
});

export const formContext = (over: Partial<FixedAssetFormContext> = {}): FixedAssetFormContext => ({
  categories: [category()],
  branches: [{ id: 'br1', name: 'Casa matriz', costCenterId: 'cc1' }],
  costCenters: [{ id: 'cc1', code: 'CC-01', name: 'Administración' }],
  users: [{ id: 'u1', name: 'Ana Pérez' }],
  purchaseInvoices: [{ id: 'pi1', number: 'FC-0012', supplierName: 'Proveedor SRL', date: '2026-10-15', netValue: '4800.00' }],
  accountOptions: [{ id: 'bank1', code: '1.1.1.02', name: 'Bancos moneda nacional' }],
  ...over,
});

export const assetDetail = (over: Partial<FixedAssetDetail> = {}): FixedAssetDetail => ({
  ...assetRow(),
  description: null,
  categoryRate: '25',
  costCenter: { id: 'cc1', name: 'Administración' },
  responsibleUser: { id: 'u1', name: 'Ana Pérez' },
  responsibleName: null,
  acquisitionSource: 'PURCHASE_INVOICE',
  residualValue: '0.00',
  accumulatedAtStart: '0.00',
  depreciationStartPeriod: '2026-11',
  purchaseInvoice: { id: 'pi1', number: 'FC-0012' },
  counterAccount: null,
  acquisitionEntry: { id: 'e1', number: 'T-2026-0001' },
  remaining: '4600.00',
  history: [{ runId: 'r1', period: '2026-11', amount: '100.00', accumulatedAfter: '100.00', bookValueAfter: '4700.00', entry: { id: 'e2', number: 'T-2026-0002' } }],
  schedule: [{ period: '2026-12', amount: '100.00', accumulatedAfter: '200.00', bookValueAfter: '4600.00' }],
  disposal: null,
  disposeBlocked: null,
  createdBy: 'Ana Pérez',
  createdAt: '2026-10-15T10:00:00.000Z',
  updatedAt: '2026-10-15T10:00:00.000Z',
  ...over,
});

export const run = (over: Partial<DepreciationRunRow> = {}): DepreciationRunRow => ({
  id: 'r1',
  period: '2026-11',
  status: 'POSTED',
  total: '100.00',
  assetCount: 1,
  entry: { id: 'e2', number: 'T-2026-0002' },
  cancelReason: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  canCancel: true,
  ...over,
});

export const previewOf = (over: Partial<DepreciationPreviewResponse> = {}): DepreciationPreviewResponse => ({
  period: '2026-12',
  lines: [{ assetId: 'a1', number: 'AF-0001', name: 'Laptop de contabilidad', categoryName: 'Equipos de computación', costCenterName: 'Administración', amount: '100.00', accumulatedAfter: '200.00', bookValueAfter: '4600.00' }],
  total: '100.00',
  blocked: null,
  ...over,
});
