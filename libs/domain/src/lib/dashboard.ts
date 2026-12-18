/**
 * The Home panel and the alerts drawer (HU-BC-05, HU-BC-08). The dashboard computes no figure of its own: every widget and task is the answer of the
 * module that owns the data, filtered by the permission of its source screen and by the branch scope of the request.
 */

export type DashboardSeverity = 'info' | 'warning' | 'danger';

export type DashboardUnit = 'BOB' | 'count';

/** One point of a series drawn under a widget (a spark line or the 14 days chart). `value` is a Decimal as text. */
export interface DashboardPoint {
  /** Business day `YYYY-MM-DD`. */
  day: string;
  value: string;
}

export interface DashboardWidget {
  key: string;
  /** `kpi` is a card with a figure; `task` a count that waits for someone; `list` a series drawn as a chart. */
  kind: 'kpi' | 'task' | 'list';
  label: string;
  /** A Decimal (money) or a count, as text. */
  value?: string;
  unit?: DashboardUnit;
  /** The same figure for the comparison day or month, as text. */
  previous?: string;
  /** What `previous` is ("ayer", "mes anterior"): the screen writes "vs. ayer". */
  previousLabel?: string;
  severity?: DashboardSeverity;
  /** Values over time, oldest first. */
  series?: DashboardPoint[];
  /** The screen of the owner where the figure is detailed. */
  href: string;
}

export interface PendingTask {
  key: string;
  label: string;
  count: number;
  severity: DashboardSeverity;
  href: string;
}

export interface DashboardHome {
  widgets: DashboardWidget[];
  generatedAt: string;
}

export interface DashboardTasks {
  tasks: PendingTask[];
  /** The sum of the counts: what the bell shows. */
  total: number;
  generatedAt: string;
}

const SEVERITY_RANK: Record<DashboardSeverity, number> = { danger: 0, warning: 1, info: 2 };

/** Danger first, then warnings, then the rest; inside a severity the bigger count goes first and the key breaks ties. */
export const DASHBOARD_TASK_ORDER = (a: PendingTask, b: PendingTask): number =>
  SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.count - a.count || a.key.localeCompare(b.key);

/** Orders the tasks for display without touching the input. */
export const orderTasks = (tasks: readonly PendingTask[]): PendingTask[] => [...tasks].sort(DASHBOARD_TASK_ORDER);

/** What the bell shows: the total of the counts. */
export const totalTasks = (tasks: readonly PendingTask[]): number => tasks.reduce((sum, task) => sum + task.count, 0);

/** A receivable or payable is "due soon" when it falls due within this many days (decision of the plan: 7). */
export const DASHBOARD_DUE_SOON_DAYS = 7;

/** Longest a provider may take for the Home before the dashboard gives up on it and answers without it. */
export const DASHBOARD_PROVIDER_TIMEOUT_MS = 1000;

/** The same for the tasks of the bell: receivables and payables read more, so they get longer. */
export const DASHBOARD_TASKS_TIMEOUT_MS = 3000;
