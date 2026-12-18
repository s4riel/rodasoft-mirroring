import { DOCUMENT } from '@angular/common';
import { DestroyRef, computed, inject, Injectable, signal } from '@angular/core';
import { totalTasks, type PendingTask } from '@rodasoft/domain';
import type { Subscription } from 'rxjs';
import { ContextStore } from './context.store';
import { DashboardApi } from './dashboard-api.service';

export const ALERTS_POLL_MS = 60_000;
/** Navigations ask again at most this often: the list is not worth a query per click. */
export const ALERTS_NAVIGATION_THROTTLE_MS = 15_000;

export type AlertsState = 'idle' | 'loading' | 'ready' | 'error';

/**
 * HU-BC-08 · the pending tasks behind the bell of the topbar and the "Tareas de hoy" of the Home. The shell starts it: it loads at once, the shell
 * asks again when a navigation ends or the branch changes, and it polls every minute only while the tab is visible (coming back to a visible tab
 * refreshes at once). A failed refresh keeps the last list, so the badge does not flicker.
 */
@Injectable({ providedIn: 'root' })
export class AlertsStore {
  private readonly api = inject(DashboardApi);
  private readonly ctx = inject(ContextStore);
  private readonly document = inject(DOCUMENT);
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Subscription | null = null;
  private lastAskedAt = 0;
  private readonly onVisibility = () => {
    if (this.document.visibilityState === 'visible') this.refresh();
  };

  private readonly list = signal<PendingTask[]>([]);
  private readonly loadState = signal<AlertsState>('idle');
  readonly tasks = this.list.asReadonly();
  readonly state = this.loadState.asReadonly();
  /** What the bell shows. */
  readonly total = computed(() => totalTasks(this.list()));

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  /** Starts the polling (idempotent) and loads once right away. */
  start(): void {
    if (this.timer !== null) return;
    this.refresh();
    this.timer = setInterval(() => {
      if (this.document.visibilityState === 'visible') this.refresh();
    }, ALERTS_POLL_MS);
    this.document.addEventListener('visibilitychange', this.onVisibility);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.document.removeEventListener('visibilitychange', this.onVisibility);
    this.inFlight?.unsubscribe();
    this.inFlight = null;
    this.lastAskedAt = 0;
    // the next person in the same page load must not see this one's tasks
    this.list.set([]);
    this.loadState.set('idle');
  }

  /** Asks again; an answer still on its way is dropped, so the last question wins. */
  /** The refresh of a navigation: skipped when the list was asked for a moment ago. */
  refreshOnNavigation(): void {
    if (Date.now() - this.lastAskedAt < ALERTS_NAVIGATION_THROTTLE_MS) return;
    this.refresh();
  }

  refresh(): void {
    this.lastAskedAt = Date.now();
    this.inFlight?.unsubscribe();
    if (this.loadState() !== 'ready') this.loadState.set('loading');
    this.inFlight = this.api.tasks(this.ctx.branchId()).subscribe({
      next: (result) => {
        this.list.set(result.tasks);
        this.loadState.set('ready');
      },
      error: () => this.loadState.set(this.list().length > 0 ? 'ready' : 'error'),
    });
  }
}
