import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import type { PendingCount } from '@rodasoft/domain';
import { ToastService } from '@rodasoft/ui';
import { AuthService } from '../../../core/auth/auth.service';
import { CrmApi } from '../crm-api.service';
import { todayLaPaz } from '../crm-format';

export const CRM_PENDING_POLL_MS = 5 * 60_000;

/**
 * The count of activities that are due (late plus today) for the badge of the CRM menu item and the "Seguimiento" tab, and the reminder of
 * the day (decision #65, `IN_APP` channel): one toast per person and per day, remembered in this browser. A user without the follow-up
 * permission gets a 403 and the count stays empty.
 */
@Injectable({ providedIn: 'root' })
export class CrmPendingBadgeService {
  private readonly api = inject(CrmApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthService);
  private timer: ReturnType<typeof setInterval> | null = null;

  private readonly state = signal<PendingCount | null>(null);
  readonly count = this.state.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  /** Starts the polling (idempotent) and loads once right away. */
  start(): void {
    if (this.timer !== null) return;
    this.refresh();
    this.timer = setInterval(() => this.refresh(), CRM_PENDING_POLL_MS);
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    // the next person in the same page load must not see this one's count
    this.state.set(null);
  }

  refresh(): void {
    this.api.pendingCount().subscribe({
      next: (count) => {
        this.state.set(count);
        this.remindOncePerDay(count);
      },
      error: (err: { status?: number }) => {
        if (err.status === 403) {
          this.state.set(null);
          // no follow-up permission: asking again only adds noise
          this.stop();
        }
      },
    });
  }

  private remindOncePerDay(count: PendingCount): void {
    if (count.total === 0) return;
    const key = `rs:crm:reminder:${this.auth.user()?.id ?? 'anonymous'}:${todayLaPaz()}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      /* storage unavailable: the toast shows every session instead of once a day */
    }
    this.toast.info(
      `Tienes ${count.total} ${count.total === 1 ? 'actividad pendiente' : 'actividades pendientes'} (${count.overdue} vencidas, ${count.today} para hoy). Revisa Seguimiento.`,
      { duration: 0 },
    );
  }
}
