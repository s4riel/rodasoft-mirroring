import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { BankAccountRow, StatementRow } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatInstant, periodLabel } from '../accounting-format';
import { BanksApi } from './banks-api.service';
import { money } from './banks-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'period', label: 'Mes', width: 'var(--size-filter)' },
  { key: 'account', label: 'Cuenta' },
  { key: 'file', label: 'Archivo' },
  { key: 'opening', label: 'Saldo inicial', type: 'number', width: 'var(--size-filter)' },
  { key: 'closing', label: 'Saldo final', type: 'number', width: 'var(--size-filter)' },
  { key: 'lines', label: 'Líneas', type: 'number', width: 'var(--size-filter)' },
  { key: 'matched', label: 'Conciliadas', type: 'number', width: 'var(--size-filter)' },
  { key: 'imported', label: 'Importado', width: 'var(--size-filter)' },
  { key: 'actions', label: '', type: 'custom', action: true, width: 'var(--size-filter)' },
];

/** The statements imported (HU-CON-17), with the account filter and the removal of one that has no matched line. */
@Component({
  selector: 'rs-statements-page',
  imports: [ButtonComponent, CanDirective, DocTableCellDirective, DocTableComponent, EmptyStateIllustratedComponent, FieldComponent, IconComponent, ModalComponent, NoteComponent, PageHeaderComponent, RouterLink, SelectComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './statements.page.html',
  styleUrl: './banks.scss',
})
export class StatementsPage {
  private readonly api = inject(BanksApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Bancos', link: '/accounting/banks' }, { label: 'Extractos' }];
  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly items = signal<readonly StatementRow[]>([]);
  protected readonly accounts = signal<readonly BankAccountRow[]>([]);
  protected readonly bankAccountId = signal(inject(ActivatedRoute).snapshot.queryParamMap.get('bankAccountId') ?? '');

  protected readonly removeOpen = signal(false);
  protected readonly removeTarget = signal<StatementRow | null>(null);
  protected readonly removing = signal(false);
  protected readonly removeError = signal<string | null>(null);

  protected readonly accountOptions = computed<SelectOption<string>[]>(() => [{ value: '', label: 'Todas las cuentas' }, ...this.accounts().map((a) => ({ value: a.id, label: a.name }))]);
  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((row) => ({
      id: row.id,
      label: `${row.bankAccount.name} ${periodLabel(row.period)}`,
      cells: {
        period: periodLabel(row.period),
        account: row.bankAccount.name,
        file: row.fileName,
        opening: money(row.openingBalance),
        closing: money(row.closingBalance),
        lines: `${row.lineCount}`,
        matched: `${row.matchedCount}`,
        imported: formatInstant(row.importedAt),
        removable: row.matchedCount === 0 ? 'yes' : '',
      },
    })),
  );

  constructor() {
    this.api.accounts(true).subscribe({ next: (r) => this.accounts.set(r.items), error: () => undefined });
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.statements(this.bankAccountId() || undefined).subscribe({
      next: (response) => {
        this.items.set(response.rows);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected askRemove(id: string) {
    this.removeTarget.set(this.items().find((row) => row.id === id) ?? null);
    this.removeError.set(null);
    this.removeOpen.set(true);
  }

  protected confirmRemove() {
    const target = this.removeTarget();
    if (!target || this.removing()) return;
    this.removing.set(true);
    this.api.removeStatement(target.id).subscribe({
      next: () => {
        this.removing.set(false);
        this.removeOpen.set(false);
        this.toast.success(`Se eliminó el extracto de ${periodLabel(target.period)}.`);
        this.load();
      },
      error: (err: unknown) => {
        this.removing.set(false);
        this.removeError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
