import type { DashboardWidget, PendingTask, Permission } from '@rodasoft/domain';

/** Injection token of the registry every owner module adds its provider to. */
export const DASHBOARD_PROVIDERS = Symbol('DASHBOARD_PROVIDERS');

/** Longest a database statement of a heavy provider may run (ms), under the provider timeout of the tasks, so abandoned work stops. */
export const DASHBOARD_TASKS_STATEMENT_MS = 2500;

/** The time a provider may take (ms) for the Home and for the tasks; tests lower it. */
export interface DashboardTimeouts {
  home: number;
  tasks: number;
}

/** Injection token of the `DashboardTimeouts`. */
export const DASHBOARD_TIMEOUT_MS = Symbol('DASHBOARD_TIMEOUT_MS');

/** What a provider may read about the request: the day, who asks, which branches count and what the user may open. */
export interface DashboardContext {
  /** The business day in La Paz (`YYYY-MM-DD`). */
  today: string;
  userId: string | null;
  /** The branches the figures cover: the one picked in the selector or all the user operates; `null` = every branch of the company. */
  branchIds: string[] | null;
  /** Whether the user holds the permission of the screen a widget comes from. A provider asks before it reads anything. */
  can(permission: Permission): boolean;
}

/**
 * What an owner module contributes to the Home and to the alerts drawer. The dashboard never reads the tables of the owners: each provider
 * answers with its own services and checks the permission of its source screen. A provider returns nothing for a user who cannot open its screen.
 */
export interface DashboardProvider {
  /** Names the provider in the log when it fails or times out. */
  readonly key: string;
  widgets?(ctx: DashboardContext): Promise<DashboardWidget[]>;
  tasks?(ctx: DashboardContext): Promise<PendingTask[]>;
}

/** The filter of a branch column for the scope of the request; `undefined` (no restriction) when it covers every branch. */
export const branchScope = (ctx: Pick<DashboardContext, 'branchIds'>): { in: string[] } | undefined => (ctx.branchIds === null ? undefined : { in: ctx.branchIds });
