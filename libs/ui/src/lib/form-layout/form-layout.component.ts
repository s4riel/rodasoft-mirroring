import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { IconComponent } from '../icon/icon.component';

/**
 * Main column + aside of a form or detail screen (order summary, totals, status). From `lg` the aside is sticky on the right
 * (`--size-form-aside`); below it the aside becomes a collapsible summary above the form (`asideLabel` is its toggle) so the form comes first.
 * Slots: `[rsFormMain]` (the form) and `[rsFormAside]` (the summary). Pair it with `rs-action-bar` for the primary action.
 */
@Component({
  selector: 'rs-form-layout',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './form-layout.component.html',
  styleUrl: './form-layout.component.scss',
})
export class FormLayoutComponent {
  /** Toggle text of the collapsible aside below `lg` (e.g. "Resumen"). */
  readonly asideLabel = input('');
  /** The aside starts expanded below `lg`. */
  readonly asideOpen = signal(false);

  protected toggleAside(): void {
    this.asideOpen.update((v) => !v);
  }
}
