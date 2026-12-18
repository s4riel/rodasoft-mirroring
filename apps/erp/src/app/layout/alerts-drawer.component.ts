import { ChangeDetectionStrategy, Component, computed, inject, model } from '@angular/core';
import type { PendingTask } from '@rodasoft/domain';
import { ButtonComponent, DrawerComponent, NoteComponent, SkeletonComponent, TaskListComponent, type IconName, type TaskListItem } from '@rodasoft/ui';
import { AlertsStore } from '../core/alerts.store';

/** The icon of each task of the alerts, by its key. */
export const TASK_ICONS: Readonly<Record<string, IconName>> = {
  approvals: 'check',
  'transfers-to-receive': 'transfer',
  'invoices-rejected': 'invoice',
  'invoices-pending': 'invoice',
  'cash-shifts-to-review': 'wallet',
  'orders-to-dispatch': 'truck',
  'receivables-overdue': 'currency',
  'receivables-due-soon': 'calendar',
  'payables-overdue': 'purchases',
  'payables-due-soon': 'calendar',
};

/** A task of the API as a row of the shared task list. */
export const taskItem = (task: PendingTask): TaskListItem => ({ key: task.key, label: task.label, count: task.count, severity: task.severity, href: task.href, icon: TASK_ICONS[task.key] ?? 'alert' });

/** HU-BC-08 · the drawer the bell of the topbar opens: the same tasks as "Tareas de hoy", or "Todo al día". `[(open)]` two-way. */
@Component({
  selector: 'rs-alerts-drawer',
  imports: [ButtonComponent, DrawerComponent, NoteComponent, SkeletonComponent, TaskListComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './alerts-drawer.component.html',
  styleUrl: './alerts-drawer.component.scss',
})
export class AlertsDrawerComponent {
  protected readonly alerts = inject(AlertsStore);
  readonly open = model(false);
  protected readonly items = computed(() => this.alerts.tasks().map(taskItem));

  protected retry(): void {
    this.alerts.refresh();
  }
}
