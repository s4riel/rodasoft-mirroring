import { NgTemplateOutlet } from '@angular/common';
import { booleanAttribute, ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { ButtonComponent } from '../button/button.component';
import { DrawerComponent } from '../drawer/drawer.component';
import { FilterChipComponent } from '../filter-chip/filter-chip.component';
import { IconComponent } from '../icon/icon.component';
import { BreakpointService } from '../layout/breakpoint.service';

/** An applied filter shown as a removable chip while the panel is collapsed (below `md`). */
export interface FilterPanelChip {
  key: string;
  label: string;
}

/**
 * Responsive container of a list's filters. From `md` the projected filters (`<ng-content />`) sit inline where the panel is placed
 * (the host is `display: contents`, so they share the row of the surrounding bar). Below `md` they collapse behind a "Filtros (n)" button that opens
 * them in an `rs-drawer`; the applied ones show as `rs-filter-chip`s (`chips`, removed with `chipRemoved`).
 * The projected controls live once and just move between the inline spot and the drawer, so their state is kept.
 * Labels come from the screen (Spanish copy).
 */
@Component({
  selector: 'rs-filter-panel',
  imports: [NgTemplateOutlet, ButtonComponent, DrawerComponent, FilterChipComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './filter-panel.component.html',
  styleUrl: './filter-panel.component.scss',
})
export class FilterPanelComponent {
  private readonly breakpoints = inject(BreakpointService);
  protected readonly collapsed = this.breakpoints.isMobile;

  /** Number of applied filters, shown in the button: "Filtros (2)". */
  readonly activeCount = input(0);
  /** Text of the button and heading of the drawer. */
  readonly label = input('');
  readonly applyLabel = input('');
  readonly clearLabel = input('');
  readonly closeLabel = input('');
  /** Applied filters shown as chips under the button while collapsed. */
  readonly chips = input<readonly FilterPanelChip[]>([]);
  /** Accessible name of the remove action of a chip; the chip label is appended. */
  readonly removeLabel = input('');
  readonly clearDisabled = input(false, { transform: booleanAttribute });
  readonly cleared = output<void>();
  readonly chipRemoved = output<string>();

  protected readonly open = signal(false);

  protected clear(): void {
    this.cleared.emit();
  }
}
