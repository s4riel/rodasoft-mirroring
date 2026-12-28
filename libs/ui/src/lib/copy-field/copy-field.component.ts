import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { IconComponent } from '../icon/icon.component';

/** how long "Copiado" stays on the button */
export const COPIED_MS = 2500;

/**
 * A datum the reader has to type somewhere else (account number, amount), with a button that copies it. Where the browser does not
 * let the page copy, the value is selected so it can be copied by hand. Every text comes from the app.
 *   <rs-copy-field label="Número de cuenta" value="123" copyLabel="Copiar" copiedLabel="Copiado" />
 */
@Component({
  selector: 'rs-copy-field',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './copy-field.component.html',
  styleUrl: './copy-field.component.scss',
})
export class CopyFieldComponent {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  /** what goes to the clipboard when it differs from what is shown (an amount without its currency) */
  readonly copyValue = input<string>('');
  readonly copyLabel = input.required<string>();
  readonly copiedLabel = input.required<string>();
  /** said when the page is not allowed to copy */
  readonly failedLabel = input('');

  protected readonly copied = signal(false);
  protected readonly failed = signal(false);
  private readonly document = inject(DOCUMENT);
  private readonly shown = viewChild.required<ElementRef<HTMLElement>>('shown');
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected async copy(): Promise<void> {
    try {
      const clipboard = this.document.defaultView?.navigator.clipboard;
      if (!clipboard) throw new Error('no clipboard');
      await clipboard.writeText(this.copyValue() || this.value());
      this.failed.set(false);
      this.copied.set(true);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.copied.set(false), COPIED_MS);
    } catch {
      this.failed.set(true);
      this.document.defaultView?.getSelection()?.selectAllChildren(this.shown().nativeElement);
    }
  }
}
