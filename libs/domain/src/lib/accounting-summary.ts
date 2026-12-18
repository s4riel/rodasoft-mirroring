/** The "Resumen" tab of Contabilidad (HU-CON-35). Every figure comes from the service that owns it; nothing is recalculated here. */

export type SummaryWidgetKey = 'cash-and-banks' | 'receivables-overdue' | 'payables' | 'vat-estimate' | 'month-result' | 'upcoming-taxes' | 'pending-postings' | 'drafts' | 'month-close';

export type SummarySeverity = 'info' | 'warning' | 'danger';

/** A money indicator (KPI). `value` is a Decimal as text in bolivianos. */
export interface SummaryKpi {
  key: SummaryWidgetKey;
  kind: 'kpi';
  label: string;
  value: string;
  /** Screen of the owner where the figure is detailed. */
  href: string;
  severity?: SummarySeverity;
  /** A short explanation under the figure ("Período 2026-12"). */
  note?: string;
}

export interface SummaryTaxDue {
  id: string;
  form: string;
  period: string;
  dueDate: string;
  status: string;
}

export interface SummaryPendingItem {
  key: SummaryWidgetKey;
  kind: 'count';
  label: string;
  count: number;
  href: string;
  severity?: SummarySeverity;
}

export interface SummaryTaxList {
  key: 'upcoming-taxes';
  kind: 'taxes';
  label: string;
  items: SummaryTaxDue[];
  href: string;
}

export interface SummaryMonthClose {
  key: 'month-close';
  kind: 'close';
  label: string;
  period: string;
  /** `OPEN`, `CLOSED`… as the closings service names it. */
  status: string;
  href: string;
}

/** A widget whose source failed: the others still answer and the screen shows "Reintentar" for this one only. */
export interface SummaryFailure {
  key: SummaryWidgetKey;
  kind: 'error';
  label: string;
}

export type SummaryWidget = SummaryKpi | SummaryPendingItem | SummaryTaxList | SummaryMonthClose | SummaryFailure;

export interface AccountingSummary {
  generatedAt: string;
  /** Business month the figures cover (`YYYY-MM`). A widget whose source does not exist is simply absent. */
  period: string;
  widgets: SummaryWidget[];
}
