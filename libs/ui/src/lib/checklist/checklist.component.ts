import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IconComponent } from '../icon/icon.component';
import type { IconName } from '../icon/icons';
import { LinkComponent } from '../link/link.component';

export type ChecklistState = 'ok' | 'blocker' | 'warning' | 'na';

export interface ChecklistLink {
  label: string;
  route: string;
  queryParams?: Record<string, string>;
}

export interface ChecklistItem {
  key: string;
  label: string;
  /** What is left to do ("3 eventos en espera"). */
  detail?: string | null;
  state: ChecklistState;
  link?: ChecklistLink | null;
}

const ICONS: Record<ChecklistState, IconName> = { ok: 'check', blocker: 'close', warning: 'alert', na: 'info' };

/**
 * Checklist with severity (HU-CON-06): one row per check, with an icon for its state (done, blocking, warning, not applicable), its label,
 * what is left and an optional link to where it is fixed. `rs-steps` and `rs-status-timeline` are ordered flows; this one is a set of
 * independent checks. States are data, hover and focus are CSS. The state also travels as text for screen readers.
 */
@Component({
  selector: 'rs-checklist',
  imports: [IconComponent, LinkComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './checklist.component.html',
  styleUrl: './checklist.component.scss',
})
export class ChecklistComponent {
  readonly items = input.required<readonly ChecklistItem[]>();
  /** Accessible name of the list. */
  readonly label = input('');
  /** Spoken text of each state; the Spanish copy comes from the app. */
  readonly stateLabels = input.required<Record<ChecklistState, string>>();

  protected icon(state: ChecklistState): IconName {
    return ICONS[state];
  }
}
