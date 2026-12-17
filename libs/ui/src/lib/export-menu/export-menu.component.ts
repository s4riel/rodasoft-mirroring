import { booleanAttribute, ChangeDetectionStrategy, Component, computed, ElementRef, HostListener, inject, input, output, signal } from '@angular/core';
import { ButtonComponent } from '../button/button.component';
import { IconComponent } from '../icon/icon.component';
import { RowMenuComponent, type RowMenuItem } from '../row-menu/row-menu.component';

export type ExportChoice = 'xlsx' | 'pdf' | 'print';

/**
 * The "Exportar" button of a report with its menu (Excel, PDF and, when the report has a printable page, Imprimir), built on `rs-row-menu`.
 * It only emits the chosen format; the screen asks the API for the file. While `loading` the button is busy and the menu stays closed.
 *
 *   <rs-export-menu [loading]="exporting()" [print]="true" (chosen)="export($event)" />
 */
@Component({
  selector: 'rs-export-menu',
  imports: [ButtonComponent, IconComponent, RowMenuComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './export-menu.component.html',
  styleUrl: './export-menu.component.scss',
})
export class ExportMenuComponent {
  /** Visible texts, Spanish by default. */
  readonly label = input('Exportar');
  readonly excelLabel = input('Excel');
  readonly pdfLabel = input('PDF');
  readonly printLabel = input('Imprimir');
  /** Offers "Imprimir" (a report with a printable page). */
  readonly print = input(false, { transform: booleanAttribute });
  readonly loading = input(false, { transform: booleanAttribute });
  readonly disabled = input(false, { transform: booleanAttribute });
  /** The format the user chose. */
  readonly chosen = output<ExportChoice>();

  protected readonly open = signal(false);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly items = computed<RowMenuItem[]>(() => [
    { key: 'xlsx', label: this.excelLabel(), icon: 'export' },
    { key: 'pdf', label: this.pdfLabel(), icon: 'document' },
    ...(this.print() ? [{ key: 'print', label: this.printLabel(), icon: 'document' } as RowMenuItem] : []),
  ]);

  protected toggle(): void {
    if (this.disabled() || this.loading()) return;
    this.open.update((value) => !value);
  }

  protected choose(key: string): void {
    this.close();
    this.chosen.emit(key as ExportChoice);
  }

  private close(): void {
    this.open.set(false);
    this.host.nativeElement.querySelector<HTMLElement>('button')?.focus();
  }

  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.open.set(false);
  }

  @HostListener('keydown.escape')
  protected onEscape(): void {
    if (this.open()) this.close();
  }
}
