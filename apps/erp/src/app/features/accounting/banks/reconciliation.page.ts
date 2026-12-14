import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BANK_REOPEN_REASON_MIN, Decimal, POS_BANK_METHOD_LABELS, previousPeriod, type BankReconciliationDetail, type BankVoucherType, type MatchSuggestion, type ReconcileBlocker, type ReconStatementLine } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  CheckboxComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  KpiCardComponent,
  ModalComponent,
  MoneyInputComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  SplitPaneComponent,
  StatusPillComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay, periodLabel, today } from '../accounting-format';
import { BanksApi } from './banks-api.service';
import { money, moneyIn } from './banks-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const BLOCKER_TEXT: Record<ReconcileBlocker, string> = {
  NOT_STARTED: 'Indica el saldo que tenían los libros antes de este mes para empezar a conciliar.',
  STATEMENT_MISSING: 'No hay un extracto que llegue hasta este mes. Impórtalo para poder cerrar.',
  DIFFERENCE: 'Los saldos ajustados no coinciden. Revisa el saldo inicial y las líneas sin conciliar.',
  PREVIOUS_OPEN: 'El mes anterior sigue sin cerrar. Ciérralo primero.',
};

const VOUCHER_LABELS: Record<BankVoucherType, string> = { CHARGE: 'Comisión bancaria', ITF: 'ITF', INTEREST: 'Interés ganado' };

/**
 * CN-19 · Conciliación bancaria (HU-CON-04): the statement lines on one side and the book lines tagged with the account on the other. The user accepts the
 * suggestions (same amount, a few days apart, or one line against several that add up), matches by hand what is left, asks for the voucher a line the books
 * lack (a charge, the ITF or interest) and closes the month once the adjusted balances agree. A closed month is read-only until it is reopened with a reason.
 */
@Component({
  selector: 'rs-reconciliation-page',
  imports: [
    ButtonComponent,
    CanDirective,
    CheckboxComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    InputDirective,
    KpiCardComponent,
    ModalComponent,
    MoneyInputComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
    SplitPaneComponent,
    StatusPillComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reconciliation.page.html',
  styleUrl: './banks.scss',
})
export class ReconciliationPage {
  private readonly api = inject(BanksApi);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute).snapshot.paramMap;

  protected readonly accountId = this.route.get('id') as string;
  protected readonly period = signal(this.route.get('period') ?? today().slice(0, 7));
  protected readonly reopenMin = BANK_REOPEN_REASON_MIN;
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly formatDay = formatDay;
  protected readonly money = money;
  protected readonly periodLabel = periodLabel;
  protected readonly maxMonth = today().slice(0, 7);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly detail = signal<BankReconciliationDetail | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly pickedStatement = signal<ReadonlySet<string>>(new Set());
  protected readonly pickedBook = signal<ReadonlySet<string>>(new Set());
  protected readonly opening = signal<string | null>(null);

  // the dialogs
  protected readonly closeOpen = signal(false);
  protected readonly reopenOpen = signal(false);
  protected readonly reopenReason = signal('');
  protected readonly voucherOpen = signal(false);
  protected readonly voucherLine = signal<ReconStatementLine | null>(null);
  protected readonly voucherType = signal<BankVoucherType>('CHARGE');
  protected readonly voucherGloss = signal('');

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Contabilidad', link: '/accounting' },
    { label: 'Bancos', link: '/accounting/banks' },
    { label: this.detail()?.account.name ?? 'Conciliación' },
  ]);
  protected readonly currency = computed(() => this.detail()?.account.currency ?? 'BOB');
  protected readonly isOpen = computed(() => this.detail()?.status === 'OPEN');
  protected readonly canMatch = computed(() => this.isOpen() && (this.detail()?.actions.includes('MATCH') ?? false));
  /** A line whose voucher was created but whose book line is not there yet (the worker has not booked it): it survives a reload because the server links them. */
  protected isBooking(line: ReconStatementLine): boolean {
    return !!line.voucher && !line.groupId && !this.suggestionByLine().has(line.id);
  }
  protected readonly suggestionByLine = computed(() => {
    const map = new Map<string, MatchSuggestion>();
    for (const suggestion of this.detail()?.suggestions ?? []) {
      for (const id of [...suggestion.statementLineIds, ...suggestion.journalLineIds]) map.set(id, suggestion);
    }
    return map;
  });
  protected readonly pickedStatementTotal = computed(() => this.total((this.detail()?.statementLines ?? []).filter((line) => this.pickedStatement().has(line.id)).map((line) => line.amount)));
  protected readonly pickedBookTotal = computed(() => this.total((this.detail()?.bookLines ?? []).filter((line) => this.pickedBook().has(line.lineId)).map((line) => line.amount)));
  protected readonly canMatchPicked = computed(() => this.canMatch() && this.pickedStatement().size > 0 && this.pickedBook().size > 0 && this.pickedStatementTotal() === this.pickedBookTotal());
  protected readonly blockerTexts = computed(() => (this.detail()?.summary.blockers ?? []).map((blocker) => BLOCKER_TEXT[blocker]));
  protected readonly voucherTypeOptions = computed<SelectOption<BankVoucherType>[]>(() => {
    const negative = Decimal.of(this.voucherLine()?.amount ?? '0').isNegative();
    return (negative ? (['CHARGE', 'ITF'] as const) : (['INTEREST'] as const)).map((value) => ({ value, label: VOUCHER_LABELS[value] }));
  });
  protected readonly canReopen = computed(() => this.reopenReason().trim().length >= this.reopenMin);
  protected readonly posLabel = POS_BANK_METHOD_LABELS;

  constructor() {
    this.load();
  }

  /** `silent`: keep what is on screen while it reloads (a stale write refreshes the data under its own message). */
  protected load(silent = false) {
    if (!silent) this.state.set('loading');
    this.api.reconciliation(this.accountId, this.period()).subscribe({
      next: (detail) => this.show(detail),
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  private show(detail: BankReconciliationDetail) {
    this.detail.set(detail);
    this.pickedStatement.set(new Set());
    this.pickedBook.set(new Set());
    this.opening.set(detail.suggestedOpening);
    this.state.set('ready');
  }

  protected setPeriod(value: string) {
    if (!value || value === this.period()) return;
    this.period.set(value);
    this.actionError.set(null);
    this.load();
  }

  protected previous() {
    this.setPeriod(previousPeriod(this.period()));
  }

  private total(amounts: string[]): string {
    return amounts.reduce((sum, amount) => sum.add(Decimal.of(amount)), Decimal.zero()).toString();
  }

  protected toggleStatement(id: string, on: boolean) {
    this.pickedStatement.update((set) => {
      const next = new Set(set);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  protected toggleBook(id: string, on: boolean) {
    this.pickedBook.update((set) => {
      const next = new Set(set);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** Runs a write; the answer is the whole reconciliation again. A stale `updatedAt` reloads it. */
  private run(request: () => ReturnType<BanksApi['match']>, success: string | null) {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    request().subscribe({
      next: (detail) => {
        this.busy.set(false);
        this.show(detail);
        if (success) this.toast.success(success);
      },
      error: (err: unknown) => {
        this.busy.set(false);
        const problem = problemOf(err);
        this.actionError.set(accountingMessage(problem));
        if (problem.code === 'RECONCILIATION_MODIFIED') this.load(true);
      },
    });
  }

  protected start() {
    const opening = this.opening();
    if (!opening) return;
    this.run(() => this.api.startReconciliation(this.accountId, this.period(), { openingBalance: opening }), 'Empezó la conciliación de la cuenta.');
  }

  protected matchPicked() {
    const detail = this.detail();
    if (!detail || !this.canMatchPicked()) return;
    this.run(() => this.api.match(this.accountId, this.period(), { statementLineIds: [...this.pickedStatement()], journalLineIds: [...this.pickedBook()], expectedUpdatedAt: detail.updatedAt }), 'Las líneas quedaron conciliadas.');
  }

  protected acceptAll() {
    const detail = this.detail();
    if (!detail) return;
    this.run(() => this.api.acceptSuggestions(this.accountId, this.period(), { expectedUpdatedAt: detail.updatedAt }), `Se aceptaron ${detail.suggestions.length} sugerencias.`);
  }

  protected acceptOne(suggestion: MatchSuggestion) {
    const detail = this.detail();
    if (!detail) return;
    this.run(
      () => this.api.acceptSuggestions(this.accountId, this.period(), { expectedUpdatedAt: detail.updatedAt, suggestions: [{ statementLineIds: suggestion.statementLineIds, journalLineIds: suggestion.journalLineIds }] }),
      'Las líneas quedaron conciliadas.',
    );
  }

  protected unmatch(groupId: string) {
    const detail = this.detail();
    if (!detail) return;
    this.run(() => this.api.unmatch(this.accountId, this.period(), groupId, detail.updatedAt), 'Se deshizo la conciliación de esas líneas.');
  }

  protected confirmClose() {
    const detail = this.detail();
    if (!detail) return;
    this.closeOpen.set(false);
    this.run(() => this.api.closeReconciliation(this.accountId, this.period(), { expectedUpdatedAt: detail.updatedAt }), `${periodLabel(this.period())} quedó conciliado.`);
  }

  protected confirmReopen() {
    const detail = this.detail();
    if (!detail || !this.canReopen()) return;
    this.reopenOpen.set(false);
    this.run(() => this.api.reopenReconciliation(this.accountId, this.period(), { reason: this.reopenReason().trim(), expectedUpdatedAt: detail.updatedAt }), `${periodLabel(this.period())} se reabrió.`);
  }

  protected askVoucher(line: ReconStatementLine) {
    this.voucherLine.set(line);
    this.voucherType.set(Decimal.of(line.amount).isNegative() ? 'CHARGE' : 'INTEREST');
    this.voucherGloss.set(line.description);
    this.actionError.set(null);
    this.voucherOpen.set(true);
  }

  protected confirmVoucher() {
    const detail = this.detail();
    const line = this.voucherLine();
    if (!detail || !line || this.busy()) return;
    this.busy.set(true);
    this.api.createVoucher(this.accountId, this.period(), line.id, { type: this.voucherType(), gloss: this.voucherGloss().trim() || null, expectedUpdatedAt: detail.updatedAt }).subscribe({
      next: (response) => {
        this.busy.set(false);
        this.voucherOpen.set(false);
        this.toast.success(`Se registró ${response.movement.number}. Su asiento aparece en unos segundos: actualiza para conciliarlo.`);
        this.load(true);
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.actionError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected moneyIn = moneyIn;
}
