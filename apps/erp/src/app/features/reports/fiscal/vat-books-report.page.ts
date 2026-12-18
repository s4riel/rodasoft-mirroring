import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { currentVatBookPeriod, VAT_BOOKS, type VatBook } from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, NoteComponent, SelectComponent, ToastService, type SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { periodOptions } from '../../invoicing/credit-note-format';
import { ReportsApi } from '../reports-api.service';

const BOOK_OPTIONS: readonly SelectOption<VatBook>[] = [
  { value: 'SALES', label: 'Libro de ventas' },
  { value: 'PURCHASES', label: 'Libro de compras' },
];
const FORMAT_OPTIONS: readonly SelectOption<string>[] = [
  { value: 'XLSX', label: 'Excel' },
  { value: 'CSV', label: 'CSV' },
];

/**
 * HU-REP-05 · the VAT books of a month. The books are Invoicing's: this screen only asks for the file and never recalculates a figure,
 * so the file is the one Invoicing builds for the same month. A month that has not ended is a draft and the file says so.
 */
@Component({
  selector: 'rs-vat-books-report-page',
  imports: [ButtonComponent, FieldComponent, NoteComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './vat-books-report.page.html',
  styleUrl: './vat-books-report.page.scss',
})
export class VatBooksReportPage {
  private readonly api = inject(ReportsApi);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly current = currentVatBookPeriod(new Date());
  protected readonly periods = periodOptions(this.current, 12);
  protected readonly books = BOOK_OPTIONS;
  protected readonly formats = FORMAT_OPTIONS;

  protected readonly period = signal(this.current);
  protected readonly book = signal<VatBook>(VAT_BOOKS[0]);
  protected readonly format = signal('XLSX');
  protected readonly downloading = signal(false);
  protected readonly draft = signal(false);
  protected readonly errorText = signal<string | null>(null);

  // `rs-select` emits `unknown`: only a known option changes the choice
  protected setBook(value: unknown): void {
    if (VAT_BOOKS.includes(value as VatBook)) this.book.set(value as VatBook);
  }

  protected setPeriod(value: unknown): void {
    if (this.periods.some((option) => option.value === value)) this.period.set(value as string);
  }

  protected setFormat(value: unknown): void {
    if (FORMAT_OPTIONS.some((option) => option.value === value)) this.format.set(value as string);
  }

  protected download(): void {
    if (this.downloading()) return;
    this.downloading.set(true);
    this.errorText.set(null);
    this.api
      .rawFile('fiscal/vat-books/export', { book: this.book(), period: this.period(), format: this.format() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.downloading.set(false);
          this.draft.set(response.headers.get('X-Vat-Book-Draft') === 'true');
          const name = this.book() === 'SALES' ? 'libro-ventas' : 'libro-compras';
          if (response.body) saveBlob(response.body, `${name}-${this.period()}.${this.format().toLowerCase()}`);
          this.toast.success('El libro se descargó.');
        },
        error: (err: unknown) => {
          this.downloading.set(false);
          this.errorText.set(problemOf(err).message);
        },
      });
  }
}
