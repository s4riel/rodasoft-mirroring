import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * The bar that stays at the bottom of the scroll area while a form has unsaved changes. `message`
 * says so ("Tienes cambios sin guardar"); the projected buttons are the actions, secondary first, primary last. Below `md` the buttons share one row and fill the
 * width. The parent shows it only while there is something to save. The text comes from the app (Spanish copy).
 *   <rs-save-bar message="Tienes cambios sin guardar"><button rsButton variant="ghost">Descartar</button><button rsButton>Guardar</button></rs-save-bar>
 */
@Component({
  selector: 'rs-save-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'status' },
  templateUrl: './save-bar.component.html',
  styleUrl: './save-bar.component.scss',
})
export class SaveBarComponent {
  readonly message = input.required<string>();
}
