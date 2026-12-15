import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ButtonComponent, DocTableComponent, EmptyStateIllustratedComponent, FieldComponent, InputDirective, NoteComponent, SkeletonComponent, ToastService, type DocTableColumn, type DocTableRow } from '@rodasoft/ui';
import type { BankingRiskResponse } from '@rodasoft/domain';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { accountingMessage, formatDay, today } from '../accounting-format';
import { TaxesApi } from './taxes-api.service';
import { bs, money } from './taxes-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'kind', label: 'Origen', width: 'var(--size-filter)' },
  { key: 'description', label: 'Proveedor / concepto' },
  { key: 'reference', label: 'Documento', width: 'var(--size-filter)' },
  { key: 'total', label: 'Total (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'bankPaid', label: 'Pagado por banco (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'unbanked', label: 'Sin banco (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'vatCredit', label: 'Crédito fiscal en riesgo (Bs)', type: 'number', width: 'var(--size-filter)' },
];

/** First day of the current month, to open the report on this month. */
const monthStart = (): string => `${today().slice(0, 7)}-01`;

/** CN-43 · "Crédito fiscal en riesgo" (HU-CON-28): the invoices and the cash expenses at or above the banking threshold that did not go through a bank. */
@Component({
  selector: 'rs-banking-risk-section',
  imports: [ButtonComponent, DocTableComponent, EmptyStateIllustratedComponent, FieldComponent, InputDirective, NoteComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './banking-risk.section.html',
  styleUrl: './taxes.scss',
})
export class BankingRiskSection {
  private readonly api = inject(TaxesApi);
  private readonly toast = inject(ToastService);

  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);
  protected readonly bs = bs;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly data = signal<BankingRiskResponse | null>(null);
  protected readonly from = signal(monthStart());
  protected readonly to = signal(today());
  protected readonly exporting = signal(false);
  protected readonly exportError = signal<string | null>(null);
  protected readonly rangeValid = computed(() => /^\d{4}-\d{2}-\d{2}$/.test(this.from()) && /^\d{4}-\d{2}-\d{2}$/.test(this.to()) && this.from() <= this.to());

  protected readonly rows = computed<DocTableRow[]>(() =>
    (this.data()?.rows ?? []).map((row) => ({
      id: `${row.kind}:${row.id}`,
      label: row.reference,
      cells: {
        date: formatDay(row.date),
        kind: row.kind === 'PURCHASE_INVOICE' ? 'Compra' : 'Gasto de caja',
        description: row.description,
        reference: row.reference,
        total: money(row.total),
        bankPaid: money(row.bankPaid),
        unbanked: money(row.unbanked),
        vatCredit: money(row.vatCredit),
      },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    if (!this.rangeValid()) return;
    this.state.set('loading');
    this.api.bankingRisk(this.from(), this.to()).subscribe({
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

  protected setFrom(value: string) {
    this.from.set(value);
    this.load();
  }

  protected setTo(value: string) {
    this.to.set(value);
    this.load();
  }

  protected export() {
    if (!this.rangeValid() || this.exporting()) return;
    this.exporting.set(true);
    this.exportError.set(null);
    this.api.exportBankingRisk(this.from(), this.to()).subscribe({
      next: (blob) => {
        this.exporting.set(false);
        saveBlob(blob, `credito-fiscal-en-riesgo-${this.from()}-${this.to()}.xlsx`);
        this.toast.success('El reporte se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.exportError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
