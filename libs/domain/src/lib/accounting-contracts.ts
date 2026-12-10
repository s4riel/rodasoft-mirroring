/** API contracts of the accounting foundations (HU-CON-01, 07, 08, 09), shared by the API and the ERP. Money is a decimal string, days are `YYYY-MM-DD`, instants are ISO 8601. */
import type { AccountNature, AccountStatus, AccountType, CashFlowClass, StatementSection } from './accounting-chart';
import type { ChartImportError } from './accounting-import';
import type { AccountMappingGroup } from './accounting-mappings';

export interface AccountItem {
  id: string;
  code: string;
  name: string;
  level: number;
  parentId: string | null;
  type: AccountType;
  nature: AccountNature;
  isPostable: boolean;
  currency: 'BOB' | 'USD';
  requiresParty: boolean;
  requiresCostCenter: boolean;
  cashFlowClass: CashFlowClass | null;
  /** The income statement block of an income or expense account; null inherits it from the parent. */
  statementSection: StatementSection | null;
  status: AccountStatus;
  hasMovements: boolean;
  childCount: number;
  /** With a filter, the rows that match; the others are their ancestors, kept so the tree stays whole. */
  matched: boolean;
  updatedAt: string;
}

export interface AccountListQuery {
  q?: string;
  status?: AccountStatus;
  postable?: boolean;
}

export interface SaveAccountInput {
  code: string;
  name: string;
  parentId?: string | null;
  type?: AccountType;
  nature?: AccountNature;
  currency?: 'BOB' | 'USD';
  requiresParty?: boolean;
  requiresCostCenter?: boolean;
  cashFlowClass?: CashFlowClass | null;
  statementSection?: StatementSection | null;
}

export interface UpdateAccountInput extends Partial<Omit<SaveAccountInput, 'parentId'>> {
  expectedUpdatedAt: string;
}

export interface AccountingChartInfo {
  codeMask: number[];
  maskHint: string;
  /** The chart can be replaced by an import only while there is no posted entry. */
  importLocked: boolean;
  /** How many accounts have a code that does not follow the configured mask (0 when the chart fits it). */
  maskConflicts: number;
}

export interface ChartImportSummary {
  dryRun: boolean;
  total: number;
  valid: number;
  created: number;
  errors: ChartImportError[];
  /** Mappings whose account is not in the new chart: cleared, listed by role. */
  clearedMappings: string[];
  locked: boolean;
}

export interface FiscalYearItem {
  id: string;
  year: number;
  startDate: string;
  endDate: string;
  status: 'OPEN' | 'CLOSED';
  closedAt: string | null;
  closedByName: string | null;
}

export interface AccountingPeriodItem {
  id: string;
  period: string;
  startDate: string;
  endDate: string;
  status: 'OPEN' | 'CLOSED';
  closedAt: string | null;
  closedByName: string | null;
  reopenedAt: string | null;
  reopenedByName: string | null;
  reopenReason: string | null;
}

export interface AccountMappingItem {
  role: string;
  group: AccountMappingGroup;
  label: string;
  accountId: string | null;
  accountCode: string | null;
  accountName: string | null;
}

export interface AccountMappingGroupItem {
  group: AccountMappingGroup;
  label: string;
  items: AccountMappingItem[];
}

export interface CostCenterItem {
  id: string;
  code: string;
  name: string;
  branchId: string | null;
  branchName: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  updatedAt: string;
}

export interface SaveCostCenterInput {
  code: string;
  name: string;
  branchId?: string | null;
  status?: 'ACTIVE' | 'INACTIVE';
}

export interface ExchangeRateItem {
  date: string;
  currency: 'USD';
  /** Bs per USD, scale 4. */
  rate: string;
  createdByName: string | null;
}

export interface EffectiveExchangeRate {
  date: string;
  currency: 'USD';
  rate: string;
  /** The day of the rate found, or `null` when it comes from the company setting. */
  rateDate: string | null;
  source: 'RATE' | 'SETTING';
}
