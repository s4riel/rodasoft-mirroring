import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { SupplierStatement } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  EmptyStateIllustratedComponent,
  IconComponent,
  KpiCardComponent,
  PageHeaderComponent,
  SkeletonComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { formatDay, formatMoney, purchasingMessage, toStatementInvoiceRow, toStatementPaymentRow } from '../purchasing-format';
import { PayablesApi } from './payables-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

const INVOICE_COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'Factura', type: 'custom', width: '10rem' },
  { key: 'date', label: 'Fecha', type: 'number', width: '9rem' },
  { key: 'due', label: 'Vence', type: 'number', width: '9rem' },
  { key: 'total', label: 'Total', type: 'number', width: '12rem' },
  { key: 'balance', label: 'Saldo', type: 'number', width: '12rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '10rem' },
];

const PAYMENT_COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'Pago', type: 'custom', width: '10rem' },
  { key: 'date', label: 'Fecha', type: 'number', width: '9rem' },
  { key: 'method', label: 'Método', type: 'text' },
  { key: 'total', label: 'Monto', type: 'number', width: '12rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '10rem' },
];

/**
 * CO-24 · Supplier statement: what is owed (and when the next document falls due), the invoices with "Vigente" or "Pagada" and the
 * payments with "Aplicado" (or "Programado"). From here: export and "Registrar pago" for the supplier.
 */
@Component({
  selector: 'rs-supplier-statement-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    IconComponent,
    KpiCardComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './supplier-statement.page.html',
  styleUrl: './supplier-statement.page.scss',
})
export class SupplierStatementPage {
  private readonly api = inject(PayablesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';

  protected readonly invoiceColumns = INVOICE_COLUMNS;
  protected readonly paymentColumns = PAYMENT_COLUMNS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly statement = signal<SupplierStatement | null>(null);
  protected readonly exporting = signal(false);

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Cuentas por pagar', link: '/purchasing/payables' },
    { label: this.statement()?.supplier.name ?? 'Estado de cuenta' },
  ]);
  protected readonly balanceText = computed(() => (this.statement() ? formatMoney(this.statement()!.balance, this.statement()!.supplier.currency) : ''));
  protected readonly nextDueText = computed(() => (this.statement()?.nextDueDate ? formatDay(this.statement()!.nextDueDate!) : 'Sin vencimientos'));
  protected readonly invoiceRows = computed(() => (this.statement()?.invoices ?? []).map(toStatementInvoiceRow));
  protected readonly paymentRows = computed(() => (this.statement()?.payments ?? []).map(toStatementPaymentRow));

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .statement(this.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (statement) => {
          this.statement.set(statement);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected newPayment() {
    void this.router.navigate(['/purchasing/payables/payments/new'], { queryParams: { supplierId: this.id } });
  }

  /** The XLSX of the documents of this supplier (the same file as the payables, filtered). */
  protected export() {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.api.export({ supplierId: this.id }).subscribe({
      next: (blob) => {
        saveBlob(blob, 'cuentas-por-pagar.xlsx');
        this.exporting.set(false);
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.toast.danger(purchasingMessage(problemOf(err)));
      },
    });
  }
}
