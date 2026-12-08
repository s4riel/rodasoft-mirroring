import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AGING_BUCKETS, type AgingResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { accountingMessage, today } from '../accounting-format';
import { ReceivablesApi } from './receivables-api.service';
import { AGING_LABELS, money } from './receivables-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'name', label: 'Cliente', type: 'custom' },
  ...AGING_BUCKETS.map((bucket) => ({ key: bucket, label: `${AGING_LABELS[bucket]} (Bs)`, type: 'number' as const, width: 'var(--size-filter)' })),
  { key: 'total', label: 'Total (Bs)', type: 'number', width: 'var(--size-filter)' },
];

/** CN-15 · Antigüedad de saldos (HU-CON-14): what each customer owes by how late it is, as of a day, with an Excel file. */
@Component({
  selector: 'rs-aging-page',
  imports: [ButtonComponent, DocTableCellDirective, DocTableComponent, EmptyStateIllustratedComponent, FieldComponent, IconComponent, InputDirective, NoteComponent, PageHeaderComponent, RouterLink, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './aging.page.html',
  styleUrls: ['../accounting-list.scss', './receivables.scss'],
})
export class AgingPage {
  private readonly api = inject(ReceivablesApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Cobranzas', link: '/accounting/receivables' }, { label: 'Antigüedad de saldos' }];
  protected readonly columns = COLUMNS;
  protected readonly buckets = AGING_BUCKETS;
  protected readonly bucketLabels = AGING_LABELS;
  protected readonly money = money;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly report = signal<AgingResponse | null>(null);
  protected readonly asOf = signal(today());
  protected readonly exporting = signal(false);
  protected readonly exportError = signal<string | null>(null);

  protected readonly rows = computed<DocTableRow[]>(() =>
    (this.report()?.rows ?? []).map((row) => ({
      id: row.customerId,
      label: row.name,
      cells: { name: row.name, ...Object.fromEntries(AGING_BUCKETS.map((bucket) => [bucket, money(row.buckets[bucket])])), total: money(row.total) },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.aging({ asOf: this.asOf() || undefined }).subscribe({
      next: (report) => {
        this.report.set(report);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected setAsOf(value: string) {
    this.asOf.set(value);
    this.load();
  }

  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.exportError.set(null);
    this.api.exportAging({ asOf: this.asOf() || undefined }).subscribe({
      next: (blob) => {
        this.exporting.set(false);
        saveBlob(blob, `antiguedad-de-saldos-${this.report()?.asOf ?? this.asOf()}.xlsx`);
        this.toast.success('La antigüedad de saldos se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.exportError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
