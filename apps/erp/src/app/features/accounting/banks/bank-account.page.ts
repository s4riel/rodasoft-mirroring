import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { BankLedgerResponse } from '@rodasoft/domain';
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
  KpiCardComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay } from '../accounting-format';
import { BankMovementDialogComponent } from './bank-movement-dialog.component';
import { BanksApi } from './banks-api.service';
import { money, moneyIn } from './banks-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'entry', label: 'Comprobante', type: 'custom', width: 'var(--size-filter)' },
  { key: 'gloss', label: 'Glosa' },
  { key: 'debit', label: 'Entra', type: 'number', width: 'var(--size-filter)' },
  { key: 'credit', label: 'Sale', type: 'number', width: 'var(--size-filter)' },
  { key: 'balance', label: 'Saldo', type: 'number', width: 'var(--size-filter)' },
];

/** The book of one bank account (HU-CON-16): the journal lines tagged with it, with the running balance in the account's currency. */
@Component({
  selector: 'rs-bank-account-page',
  imports: [
    BankMovementDialogComponent,
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    KpiCardComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './bank-account.page.html',
  styleUrl: './banks.scss',
})
export class BankAccountPage {
  private readonly api = inject(BanksApi);
  private readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') as string;

  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly ledger = signal<BankLedgerResponse | null>(null);
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly movementOpen = signal(false);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Contabilidad', link: '/accounting' },
    { label: 'Bancos', link: '/accounting/banks' },
    { label: this.ledger()?.account.name ?? 'Cuenta' },
  ]);
  protected readonly rows = computed<DocTableRow[]>(() => {
    const ledger = this.ledger();
    if (!ledger) return [];
    return ledger.rows.map((row) => ({
      id: row.lineId,
      label: row.entryNumber,
      cells: { date: formatDay(row.date), entry: row.entryNumber, entryId: row.entryId, gloss: row.gloss, debit: money(row.debit), credit: money(row.credit), balance: money(row.balance) },
    }));
  });
  protected readonly money = money;
  protected readonly moneyIn = moneyIn;

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.ledger(this.id, { from: this.from() || undefined, to: this.to() || undefined }).subscribe({
      next: (ledger) => {
        this.ledger.set(ledger);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }
}
