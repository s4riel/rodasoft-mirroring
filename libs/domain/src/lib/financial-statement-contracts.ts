/**
 * API contracts of the financial statements and the legal books (HU-CON-19, 20, 21, 22), shared by the API and the ERP.
 * Money is a decimal string, days are `YYYY-MM-DD`, instants are ISO 8601.
 */
import type { AccountType, StatementSection } from './accounting-chart';

/** A figure with its comparison: `previous`, `variation` and `variationPct` are null when the comparative is off, and the percentage when the previous figure is zero. */
export interface StatementAmount {
  current: string;
  previous: string | null;
  variation: string | null;
  variationPct: string | null;
}

export interface FinancialStatementLine extends StatementAmount {
  /** Null for a line the statement computes itself ("Resultado de la gestión (calculado)"). */
  accountId: string | null;
  code: string;
  name: string;
  level: number;
  parentId: string | null;
  type: AccountType;
  isPostable: boolean;
  computed: boolean;
}

export interface BalanceSheetQuery {
  date?: string;
  level?: number;
  compare?: boolean;
}

export interface BalanceSheetResponse {
  date: string;
  /** The same day one year earlier; null when the comparative is off. */
  previousDate: string | null;
  fiscalYear: number;
  /** First day of the fiscal year the result of the year is computed from. */
  fiscalYearStart: string;
  level: number;
  rows: FinancialStatementLine[];
  totals: { assets: StatementAmount; liabilities: StatementAmount; equity: StatementAmount; liabilitiesAndEquity: StatementAmount };
  /** Income minus expense of the fiscal year up to the date; zero once the year-end close (HU-CON-23) wrote it into equity. */
  resultOfYear: StatementAmount;
  /** Income minus expense of the earlier fiscal years that no closing entry has moved yet (zero when they are closed). */
  resultOfPriorYears: StatementAmount;
  balanced: boolean;
  /** A month up to the date is still open: the legal files are drafts. */
  draft: boolean;
}

export interface IncomeStatementQuery {
  from?: string;
  to?: string;
  /** Empty = consolidated. */
  costCenterId?: string;
  compare?: boolean;
  level?: number;
}

export type IncomeStatementSectionKey = StatementSection | 'UNCLASSIFIED';

export interface IncomeStatementSectionResult {
  section: IncomeStatementSectionKey;
  label: string;
  rows: FinancialStatementLine[];
  total: StatementAmount;
}

export interface IncomeStatementSubtotals {
  netSales: StatementAmount;
  grossProfit: StatementAmount;
  operatingResult: StatementAmount;
  resultBeforeTax: StatementAmount;
  netResult: StatementAmount;
}

export interface IncomeStatementResponse {
  from: string;
  to: string;
  previousFrom: string | null;
  previousTo: string | null;
  fiscalYear: number;
  level: number;
  costCenter: { id: string; code: string; name: string } | null;
  sections: IncomeStatementSectionResult[];
  subtotals: IncomeStatementSubtotals;
  /** Income and expense accounts with movements that no block of the statement claims: they are summed into "Otros". */
  unclassified: { code: string; name: string }[];
  /** With a cost center selected: the net result of the lines that have none, left out of the figures. Null when consolidated. */
  untaggedResult: string | null;
  draft: boolean;
}

export interface FiscalYearStatementQuery {
  fiscalYearId?: string;
}

export const EQUITY_ROW_KEYS = ['OPENING', 'CAPITAL', 'RESERVES', 'RESULT_TRANSFER', 'DISTRIBUTION', 'OTHER', 'RESULT', 'CLOSING'] as const;
export type EquityRowKey = (typeof EQUITY_ROW_KEYS)[number];

export const EQUITY_ROW_LABELS: Record<EquityRowKey, string> = {
  OPENING: 'Saldo inicial',
  CAPITAL: 'Aportes / retiros de capital',
  RESERVES: 'Constitución de reservas',
  RESULT_TRANSFER: 'Traspaso de resultados',
  DISTRIBUTION: 'Distribución de utilidades',
  OTHER: 'Otros movimientos',
  RESULT: 'Resultado de la gestión',
  CLOSING: 'Saldo final',
};

export interface EquityColumn {
  key: string;
  code: string;
  name: string;
}

export interface EquityRow {
  key: EquityRowKey;
  label: string;
  /** One amount per column, in the order of `columns`. */
  cells: string[];
  total: string;
}

export interface EquityChangesResponse {
  fiscalYear: number;
  from: string;
  to: string;
  columns: EquityColumn[];
  rows: EquityRow[];
  /** The final balance of the matrix equals the equity of the balance sheet at the end of the year. */
  balanced: boolean;
  draft: boolean;
}

export interface CashFlowLine {
  accountId: string;
  code: string;
  name: string;
  amount: string;
}

export interface CashFlowSection {
  lines: CashFlowLine[];
  total: string;
}

export interface CashFlowResponse {
  fiscalYear: number;
  from: string;
  to: string;
  netResult: string;
  /** Non-cash items: the change in balance sheet accounts that have no cash flow class, such as accumulated depreciation. */
  adjustments: CashFlowSection;
  /** The change in accounts classified as operating (working capital). */
  workingCapital: CashFlowSection;
  operatingTotal: string;
  investing: CashFlowSection;
  financing: CashFlowSection;
  /** Operating + investing + financing. */
  netChange: string;
  cashStart: string;
  cashEnd: string;
  /** The change of the cash accounts as the ledger shows it. */
  cashChange: string;
  /** `netChange` minus `cashChange`: it must be zero. */
  difference: string;
  /** Balance sheet accounts without a cash flow class that moved: the accountant must classify them. */
  unclassified: { code: string; name: string }[];
  draft: boolean;
}

/** The highest folio a book accepts as its first one. */
export const LEGAL_BOOK_MAX_FOLIO = 1_000_000;

export const LEGAL_BOOKS = ['JOURNAL', 'LEDGER', 'INVENTORY_BALANCES'] as const;
export type LegalBookKind = (typeof LEGAL_BOOKS)[number];

export const LEGAL_BOOK_LABELS: Record<LegalBookKind, string> = {
  JOURNAL: 'Libro Diario',
  LEDGER: 'Libro Mayor',
  INVENTORY_BALANCES: 'Libro de Inventarios y Balances',
};

export interface LegalBookExportItem {
  id: string;
  book: LegalBookKind;
  firstFolio: number;
  lastFolio: number;
  pageCount: number;
  draft: boolean;
  generatedBy: string | null;
  createdAt: string;
}

export interface LegalBookSummary {
  book: LegalBookKind;
  /** The last export that used folios (a draft does not). */
  lastExport: LegalBookExportItem | null;
  /** Last folio used + 1, or 1. */
  /** Null when the book used up the folios (`LEGAL_BOOK_MAX_FOLIO`): the accountant types the folio to restart from. */
  suggestedFirstFolio: number | null;
  /** Where the numbering continues from: the book's highest folio used in this or an earlier fiscal year; null when it starts at 1. */
  continuesFrom: { folio: number; fiscalYear: number } | null;
  history: LegalBookExportItem[];
}

export interface LegalBooksResponse {
  fiscalYear: { id: string; year: number; from: string; to: string };
  /** A month of the year is still open: the books come out marked BORRADOR. */
  draft: boolean;
  /** The signature settings that are empty, so the PDF prints a blank line. */
  missingSignatures: string[];
  books: LegalBookSummary[];
}

export const LEGAL_BOOK_URL_NAMES: Record<LegalBookKind, string> = {
  JOURNAL: 'journal',
  LEDGER: 'ledger',
  INVENTORY_BALANCES: 'inventory-balances',
};
