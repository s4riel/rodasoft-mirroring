import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { IconComponent } from '../icon/icon.component';

let nextId = 0;

/**
 * Pill search bar of the store: a small label above, a leading icon, the field and a round accent submit button.
 * It only collects the text: the host decides what a submit does (`submitted` emits the trimmed, non-empty text).
 */
@Component({
  selector: 'rs-search-bar',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './search-bar.component.html',
  styleUrl: './search-bar.component.scss',
})
export class SearchBarComponent {
  /** Small caption above the field. Empty hides it. */
  readonly label = input('');
  readonly placeholder = input('');
  readonly submitLabel = input('');
  readonly value = model('');
  /** Emits the trimmed text when the form is submitted (Enter or the button). */
  readonly submitted = output<string>();

  protected readonly inputId = `rs-search-bar-${nextId++}`;

  protected onInput(event: Event): void {
    this.value.set((event.target as HTMLInputElement).value);
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const text = this.value().trim();
    if (text) this.submitted.emit(text);
  }
}
