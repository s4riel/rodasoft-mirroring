import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { WITHHOLDING_KIND_LABELS, type WithholdingRow, type WithholdingsResponse } from '@rodasoft/domain';
import { ButtonComponent, DocTableCellDirective, DocTableComponent, EmptyStateIllustratedComponent, FieldComponent, InputDirective, NoteComponent, SkeletonComponent, ToastService, type DocTableColumn, type DocTableRow } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { accountingMessage, formatDay, today } from '../accounting-format';
import { TaxesApi } from './taxes-api.service';
import { bs, money } from './taxes-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'Comprobante', width: 'var(--size-filter)' },
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'supplier', label: 'Proveedor' },
  { key: 'document', label: 'Recibo / factura' },
  { key: 'kind', label: 'Tipo', width: 'var(--size-filter)' },
  { key: 'base', label: 'Base (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'iue', label: 'IUE (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'it', label: 'IT (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'total', label: 'Retenido (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'actions', label: '', type: 'custom', width: 'var(--size-filter)' },
];

/** CN-42 · The withholdings of the month (HU-CON-27): the vouchers of the purchases without invoice that were paid, with the totals of the F-570 and F-410. */
@Component({
  selector: 'rs-withholdings-section',
  imports: [ButtonComponent, DocTableCellDirective, DocTableComponent, EmptyStateIllustratedComponent, FieldComponent, InputDirective, NoteComponent, RouterLink, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './withholdings.section.html',
  styleUrl: './taxes.scss',
})
export class WithholdingsSection {
  private readonly api = inject(TaxesApi);
  private readonly toast = inject(ToastService);

  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);
  protected readonly bs = bs;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly data = signal<WithholdingsResponse | null>(null);
  protected readonly month = signal(today().slice(0, 7));
  protected readonly exporting = signal(false);
  protected readonly actionError = signal<string | null>(null);

  protected readonly rows = computed<DocTableRow[]>(() =>
    (this.data()?.rows ?? []).map((row) => ({
      id: row.id,
      label: row.number,
      cells: {
        number: row.number,
        date: formatDay(row.date),
        supplier: row.supplierName,
        document: row.invoiceNumber,
        kind: `${WITHHOLDING_KIND_LABELS[row.kind]}${row.grossedUp ? ' · asumida' : ''}`,
        base: money(row.base),
        iue: money(row.iueAmount),
        it: money(row.itAmount),
        total: money(row.total),
      },
    })),
  );
  protected readonly rowById = computed(() => new Map((this.data()?.rows ?? []).map((row) => [row.id, row])));

  constructor() {
    this.load();
  }

  protected load() {
    if (!/^\d{4}-\d{2}$/.test(this.month())) return;
    this.state.set('loading');
    this.api.withholdings(this.month()).subscribe({
      next: (response) => {
        this.data.set(response);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected setMonth(value: string) {
    this.month.set(value);
    this.load();
  }

  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.actionError.set(null);
    this.api.exportWithholdings(this.month()).subscribe({
      next: (blob) => {
        this.exporting.set(false);
        saveBlob(blob, `retenciones-${this.month()}.xlsx`);
        this.toast.success('El reporte de retenciones se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.actionError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected voucher(row: WithholdingRow) {
    this.actionError.set(null);
    this.api.withholdingVoucher(row.id).subscribe({
      next: (blob) => saveBlob(blob, `comprobante-${row.number}.pdf`),
      error: (err: unknown) => this.actionError.set(accountingMessage(problemOf(err))),
    });
  }

  protected voucherOf(id: string): WithholdingRow | null {
    return this.rowById().get(id) ?? null;
  }
}
