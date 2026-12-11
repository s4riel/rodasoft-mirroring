import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Bar that keeps the primary action of a form within reach on phones: below `md` it sticks to the bottom of the scroll area (respecting the
 * device safe area) with the actions stacked or in a row; from `md` it is a plain row at the end of the form, not sticky.
 * Project the buttons in order: secondary first, primary last. Optional summary text (a total) goes in `[rsActionBarInfo]`.
 *   <rs-action-bar><span rsActionBarInfo>Total: Bs 120,00</span><button rsButton variant="ghost">Cancelar</button><button rsButton>Guardar</button></rs-action-bar>
 */
@Component({
  selector: 'rs-action-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'toolbar' },
  templateUrl: './action-bar.component.html',
  styleUrl: './action-bar.component.scss',
})
export class ActionBarComponent {}
