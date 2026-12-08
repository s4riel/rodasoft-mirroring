import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Decimal, type ReceivableAccountOption, type StatementResponse, type StoreCreditRefundMethod } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  KpiCardComponent,
  ModalComponent,
  MoneyInputComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { accountingMessage, formatDay, today } from '../accounting-format';
import { ReceivablesApi } from './receivables-api.service';
import { money, REFUND_OPTIONS, STATEMENT_KIND_LABELS } from './receivables-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'document', label: 'Documento' },
  { key: 'charge', label: 'Cargo (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'payment', label: 'Abono (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'balance', label: 'Saldo (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'credit', label: 'Saldo a favor (Bs)', type: 'number', width: 'var(--size-filter)' },
];

/**
 * CN-16 · Estado de cuenta (HU-CON-14, HU-CON-15): the documents of one customer in date order with the running balance and store credit, a PDF, the
 * e-mail of that PDF and the refund of the store credit as money.
 */
@Component({
  selector: 'rs-statement-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    IconComponent,
    InputDirective,
    KpiCardComponent,
    ModalComponent,
    MoneyInputComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './statement.page.html',
  styleUrls: ['../accounting-list.scss', './receivables.scss'],
})
export class StatementPage {
  private readonly api = inject(ReceivablesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly customerId = this.route.snapshot.paramMap.get('customerId') ?? '';
  protected readonly columns = COLUMNS;
  protected readonly refundMethods = REFUND_OPTIONS;
  protected readonly money = money;
  protected readonly skeletonRows = Array.from({ length: 6 }, (_, i) => i);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly report = signal<StatementResponse | null>(null);
  protected readonly from = signal('');
  protected readonly to = signal(today());
  protected readonly downloading = signal(false);
  protected readonly actionError = signal<string | null>(null);

  protected readonly emailOpen = signal(false);
  protected readonly emailTo = signal('');
  protected readonly sending = signal(false);
  protected readonly emailError = signal<string | null>(null);

  protected readonly refundOpen = signal(false);
  protected readonly refundAmount = signal<string | null>(null);
  protected readonly refundMethod = signal<StoreCreditRefundMethod>('CASH');
  protected readonly refundAccountId = signal<string | null>(null);
  protected readonly refundAccounts = signal<readonly ReceivableAccountOption[]>([]);
  protected readonly refunding = signal(false);
  protected readonly refundError = signal<string | null>(null);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Contabilidad', link: '/accounting' },
    { label: 'Cobranzas', link: '/accounting/receivables' },
    { label: this.report()?.customer.name ?? 'Estado de cuenta' },
  ]);
  protected readonly accountOptions = computed<SelectOption<string>[]>(() => this.refundAccounts().map((account) => ({ value: account.id, label: `${account.bankName} · ${account.name}` })));
  protected readonly hasCredit = computed(() => Decimal.of(this.report()?.storeCredit ?? '0').cmp(Decimal.zero()) > 0);
  protected readonly hasBalance = computed(() => Decimal.of(this.report()?.balance ?? '0').cmp(Decimal.zero()) > 0);
  protected readonly refundBank = computed(() => this.refundMethod() !== 'CASH');
  protected readonly refundValid = computed(() => {
    const amount = this.refundAmount();
    const credit = this.report()?.storeCredit ?? '0';
    if (!amount || Decimal.of(amount).cmp(Decimal.zero()) <= 0 || Decimal.of(amount).cmp(Decimal.of(credit)) > 0) return false;
    return !this.refundBank() || !!this.refundAccountId();
  });
  protected readonly rows = computed<DocTableRow[]>(() =>
    (this.report()?.statement.lines ?? []).map((line) => ({
      id: `${line.kind}-${line.id}`,
      cells: {
        date: formatDay(line.date),
        document: `${STATEMENT_KIND_LABELS[line.kind]} ${line.number}${line.detail ? ` · ${line.detail}` : ''}`,
        charge: money(line.charge),
        payment: money(line.payment),
        balance: money(line.balance),
        credit: money(line.storeCreditBalance),
      },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .statement(this.customerId, this.range())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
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

  protected downloadPdf() {
    if (this.downloading()) return;
    this.downloading.set(true);
    this.actionError.set(null);
    this.api.statementPdf(this.customerId, this.range()).subscribe({
      next: (blob) => {
        this.downloading.set(false);
        saveBlob(blob, `estado-de-cuenta-${this.report()?.customer.code ?? 'cliente'}.pdf`);
      },
      error: (err: unknown) => {
        this.downloading.set(false);
        this.actionError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected openEmail() {
    this.emailTo.set(this.report()?.customer.email ?? '');
    this.emailError.set(null);
    this.emailOpen.set(true);
  }

  protected sendEmail() {
    if (this.sending()) return;
    this.sending.set(true);
    this.emailError.set(null);
    const range = this.range();
    this.api.emailStatement(this.customerId, { ...(this.emailTo().trim() ? { email: this.emailTo().trim() } : {}), ...range }).subscribe({
      next: (result) => {
        this.sending.set(false);
        this.emailOpen.set(false);
        this.toast.success(`El estado de cuenta se enviará a ${result.to}.`);
      },
      error: (err: unknown) => {
        this.sending.set(false);
        this.emailError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected openRefund() {
    this.refundAmount.set(this.report()?.storeCredit ?? null);
    this.refundMethod.set('CASH');
    this.refundAccountId.set(null);
    this.refundError.set(null);
    this.refundOpen.set(true);
    this.api
      .formContext(this.customerId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (context) => this.refundAccounts.set(context.accounts), error: () => this.refundAccounts.set([]) });
  }

  protected setRefundMethod(method: unknown) {
    if (typeof method !== 'string') return;
    this.refundMethod.set(method as StoreCreditRefundMethod);
    this.refundAccountId.set(method === 'CASH' ? null : (this.refundAccounts()[0]?.id ?? null));
  }

  protected confirmRefund() {
    if (!this.refundValid() || this.refunding()) return;
    this.refunding.set(true);
    this.refundError.set(null);
    this.api
      .refundStoreCredit({
        customerId: this.customerId,
        date: today(),
        amount: this.refundAmount() as string,
        method: this.refundMethod(),
        ...(this.refundBank() && this.refundAccountId() ? { paymentAccountId: this.refundAccountId() as string } : {}),
      })
      .subscribe({
        next: (refund) => {
          this.refunding.set(false);
          this.refundOpen.set(false);
          this.toast.success(`Devolución ${refund.number} registrada.`);
          this.load();
        },
        error: (err: unknown) => {
          this.refunding.set(false);
          this.refundError.set(accountingMessage(problemOf(err)));
        },
      });
  }

  private range(): { from?: string; to?: string } {
    return { ...(this.from() ? { from: this.from() } : {}), ...(this.to() ? { to: this.to() } : {}) };
  }
}
