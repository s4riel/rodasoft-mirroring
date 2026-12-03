import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ENTRY_ORIGIN_LABELS, ENTRY_TYPE_LABELS, type AccountItem, type EntryListItem, type EntryListQuery, type EntryOrigin, type EntryStatus, type EntryType } from '@rodasoft/domain';
import {
  AccountPickerComponent,
  AccountPickerOption,
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  PaginationComponent,
  SelectComponent,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatDay } from '../accounting-format';
import { money, ORIGIN_OPTIONS, STATUS_OPTIONS, statusPill, TYPE_OPTIONS } from './voucher-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'number', label: 'N.°', type: 'custom', width: 'var(--size-filter)' },
  { key: 'type', label: 'Tipo', width: 'var(--size-filter)' },
  { key: 'gloss', label: 'Glosa' },
  { key: 'origin', label: 'Origen', width: 'var(--size-filter)' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'total', label: 'Total (Bs)', type: 'number', width: 'var(--size-filter)' },
];

const EXPORT_FORMATS = [
  { value: 'xlsx', label: 'Excel (.xlsx)' },
  { value: 'pdf', label: 'PDF (libro diario con folio)' },
];

/**
 * CN-08 · The journal book (HU-CON-12): every entry, newest first, with filters by date, type, state, origin and account, the total Debe and Haber of
 * everything that matches, and the legal export to Excel or PDF. A row opens the entry; "Nuevo comprobante" opens the editor.
 */
@Component({
  selector: 'rs-journal-page',
  imports: [
    AccountPickerComponent,
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    IconComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    PaginationComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './journal.page.html',
  styleUrls: ['../accounting-list.scss', './vouchers.scss'],
})
export class JournalPage {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Libro diario' }];
  protected readonly columns = COLUMNS;
  protected readonly money = money;
  protected readonly typeOptions = TYPE_OPTIONS;
  protected readonly statusOptions = STATUS_OPTIONS;
  protected readonly originOptions = ORIGIN_OPTIONS;
  protected readonly exportFormats = EXPORT_FORMATS;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);
  protected readonly pageSize = 50;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly EntryListItem[]>([]);
  protected readonly total = signal(0);
  protected readonly totals = signal({ debit: '0.00', credit: '0.00' });
  protected readonly page = signal(1);

  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly type = signal<EntryType | null>(null);
  protected readonly status = signal<EntryStatus | null>(null);
  protected readonly origin = signal<EntryOrigin | null>(null);
  protected readonly accountId = signal<string | null>(null);
  protected readonly accounts = signal<readonly AccountPickerOption[]>([]);

  protected readonly exportOpen = signal(false);
  protected readonly exportFormat = signal<'xlsx' | 'pdf'>('xlsx');
  protected readonly exporting = signal(false);
  protected readonly exportError = signal<string | null>(null);

  protected readonly hasFilters = computed(() => !!(this.from() || this.to() || this.type() || this.status() || this.origin() || this.accountId()));
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((entry) => ({
      id: entry.id,
      label: entry.number ?? 'Borrador',
      cells: {
        date: formatDay(entry.date),
        number: entry.number ?? 'Borrador',
        type: ENTRY_TYPE_LABELS[entry.type],
        gloss: entry.gloss,
        origin: ENTRY_ORIGIN_LABELS[entry.origin],
        status: statusPill(entry.status),
        total: money(entry.total),
      },
    })),
  );

  constructor() {
    this.load();
    this.api.accounts({ postable: true }).subscribe({
      next: (list: AccountItem[]) => this.accounts.set(list.map((account) => ({ id: account.id, code: account.code, name: account.name, postable: account.isPostable, inactive: account.status !== 'ACTIVE' }))),
      // the account filter is optional: without the chart the book still lists
      error: () => undefined,
    });
  }

  protected query(): EntryListQuery {
    return {
      from: this.from() || undefined,
      to: this.to() || undefined,
      type: this.type() ?? undefined,
      status: this.status() ?? undefined,
      origin: this.origin() ?? undefined,
      accountId: this.accountId() ?? undefined,
    };
  }

  protected load() {
    this.state.set('loading');
    this.api.entries({ ...this.query(), page: this.page(), pageSize: this.pageSize }).subscribe({
      next: (response) => {
        this.items.set(response.items);
        this.total.set(response.total);
        this.totals.set(response.totals);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  /** A filter changed: back to the first page. */
  protected filter() {
    this.page.set(1);
    this.load();
  }

  protected setPage(page: number) {
    this.page.set(page);
    this.load();
  }

  protected clearFilters() {
    this.from.set('');
    this.to.set('');
    this.type.set(null);
    this.status.set(null);
    this.origin.set(null);
    this.accountId.set(null);
    this.filter();
  }

  protected openExport() {
    this.exportError.set(null);
    this.exportOpen.set(true);
  }

  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.exportError.set(null);
    const format = this.exportFormat();
    this.api.exportEntries(this.query(), format).subscribe({
      next: (blob) => {
        this.exporting.set(false);
        this.exportOpen.set(false);
        saveBlob(blob, `libro-diario.${format}`);
        this.toast.success('El libro diario se descargó.');
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.exportError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
