import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BANK_CANCEL_REASON_MIN, type BankAccountRow, type BankMovementRow, type BankMovementType } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  PaginationComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay } from '../accounting-format';
import { BankMovementDialogComponent } from './bank-movement-dialog.component';
import { BanksApi } from './banks-api.service';
import { MOVEMENT_TYPE_OPTIONS, money, movementLabel, movementPill } from './banks-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'number', label: 'N.°', type: 'custom', width: 'var(--size-filter)' },
  { key: 'type', label: 'Tipo', width: 'var(--size-filter)' },
  { key: 'account', label: 'Cuenta' },
  { key: 'gloss', label: 'Glosa' },
  { key: 'status', label: 'Estado', type: 'status', width: 'var(--size-filter)' },
  { key: 'amount', label: 'Importe', type: 'number', width: 'var(--size-filter)' },
  { key: 'actions', label: '', type: 'custom', action: true, width: 'var(--size-filter)' },
];

/** The bank movements registered (HU-CON-16), newest first, with the filters of account, type and dates, and the cancellation of one. */
@Component({
  selector: 'rs-bank-movements-page',
  imports: [
    BankMovementDialogComponent,
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    PaginationComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './bank-movements.page.html',
  styleUrl: './banks.scss',
})
export class BankMovementsPage {
  private readonly api = inject(BanksApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Bancos', link: '/accounting/banks' }, { label: 'Movimientos' }];
  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);
  protected readonly pageSize = 25;
  protected readonly typeOptions: SelectOption<BankMovementType | ''>[] = [{ value: '', label: 'Todos los tipos' }, ...MOVEMENT_TYPE_OPTIONS];
  protected readonly cancelMin = BANK_CANCEL_REASON_MIN;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly BankMovementRow[]>([]);
  protected readonly accounts = signal<readonly BankAccountRow[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly bankAccountId = signal('');
  protected readonly type = signal<BankMovementType | ''>('');
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly movementOpen = signal(false);

  // the cancellation
  protected readonly cancelOpen = signal(false);
  protected readonly cancelTarget = signal<BankMovementRow | null>(null);
  protected readonly cancelReason = signal('');
  protected readonly cancelling = signal(false);
  protected readonly cancelError = signal<string | null>(null);

  protected readonly accountOptions = computed<SelectOption<string>[]>(() => [{ value: '', label: 'Todas las cuentas' }, ...this.accounts().map((a) => ({ value: a.id, label: a.name }))]);
  protected readonly hasFilters = computed(() => !!(this.bankAccountId() || this.type() || this.from() || this.to()));
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize)));
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((row) => ({
      id: row.id,
      label: row.number,
      cells: {
        date: formatDay(row.date),
        number: row.number,
        type: movementLabel(row.type),
        account: row.counterBankAccount ? `${row.bankAccount.name} → ${row.counterBankAccount.name}` : row.bankAccount.name,
        gloss: row.gloss,
        status: movementPill(row.status),
        amount: `${row.currency} ${money(row.amount)}`,
      },
    })),
  );
  /** Movements whose entry is booked: only those can be cancelled. */
  protected readonly bookedIds = computed(() => new Set(this.items().filter((row) => row.booked).map((row) => row.id)));
  protected readonly canCancel = computed(() => this.cancelReason().trim().length >= this.cancelMin);

  constructor() {
    this.api.accounts(true).subscribe({ next: (r) => this.accounts.set(r.items), error: () => undefined });
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.movements({ bankAccountId: this.bankAccountId() || undefined, type: this.type() || undefined, from: this.from() || undefined, to: this.to() || undefined, page: this.page(), pageSize: this.pageSize }).subscribe({
      next: (response) => {
        this.items.set(response.rows);
        this.total.set(response.total);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected filter() {
    this.page.set(1);
    this.load();
  }

  protected setPage(page: number) {
    this.page.set(page);
    this.load();
  }

  protected clearFilters() {
    this.bankAccountId.set('');
    this.type.set('');
    this.from.set('');
    this.to.set('');
    this.filter();
  }

  protected askCancel(id: string) {
    this.cancelTarget.set(this.items().find((row) => row.id === id) ?? null);
    this.cancelReason.set('');
    this.cancelError.set(null);
    this.cancelOpen.set(true);
  }

  protected confirmCancel() {
    const target = this.cancelTarget();
    if (!target || !this.canCancel() || this.cancelling()) return;
    this.cancelling.set(true);
    this.cancelError.set(null);
    // the detail carries the `updatedAt` the cancellation checks
    this.api.movement(target.id).subscribe({
      next: (detail) =>
        this.api.cancelMovement(target.id, { reason: this.cancelReason().trim(), expectedUpdatedAt: detail.updatedAt }).subscribe({
          next: () => {
            this.cancelling.set(false);
            this.cancelOpen.set(false);
            this.toast.success(`Se anuló el movimiento ${target.number}.`);
            this.load();
          },
          error: (err: unknown) => this.failCancel(err),
        }),
      error: (err: unknown) => this.failCancel(err),
    });
  }

  private failCancel(err: unknown) {
    this.cancelling.set(false);
    this.cancelError.set(accountingMessage(problemOf(err)));
  }
}
