import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '../icon/icon.component';
import type { IconName } from '../icon/icons';
import { StatusPillComponent, type Status } from '../status-pill/status-pill.component';

export type TaskSeverity = 'info' | 'warning' | 'danger';

export interface TaskListItem {
  key: string;
  label: string;
  /** What waits: 0 shows a green pill, more takes the color of `severity`. */
  count: number;
  severity: TaskSeverity;
  /** Router link of the screen that resolves the task. */
  href: string;
  icon?: IconName;
  /** Text of the pill instead of the count ("Abierto"); `status` then sets its color. */
  badgeText?: string;
  status?: Status;
  /** A short line under the label. */
  detail?: string;
}

/**
 * A list of linked tasks: icon, label, a pill with how many wait (colored by severity) and the link that resolves them. Used by the Home ("Tareas de hoy"),
 * the alerts drawer and the accounting summary ("Por hacer"). With no items it says `emptyText` ("Todo al día") instead of an empty list.
 *   <rs-task-list label="Tareas de hoy" emptyText="Todo al día" [items]="tasks()" (itemClick)="drawer.close()" />
 */
@Component({
  selector: 'rs-task-list',
  imports: [IconComponent, RouterLink, StatusPillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './task-list.component.html',
  styleUrl: './task-list.component.scss',
})
export class TaskListComponent {
  readonly items = input.required<readonly TaskListItem[]>();
  /** Accessible name of the list (Spanish copy lives in the app). */
  readonly label = input('');
  /** Shown instead of the list when there are no items. */
  readonly emptyText = input('');
  /** A task was followed (its `key`), so a host such as a drawer can close. */
  readonly itemClick = output<string>();

  protected pillStatus(item: TaskListItem): Status {
    if (item.status) return item.status;
    return item.count === 0 ? 'success' : item.severity;
  }

  protected pillText(item: TaskListItem): string {
    return item.badgeText ?? String(item.count);
  }
}
