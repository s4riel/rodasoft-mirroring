import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  autoAllocate,
  Decimal,
  isBankTender,
  validateCollection,
  type CollectionErrorCode,
  type CollectionFormContext,
  type CollectionTenderMethod,
} from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  MoneyInputComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay, today } from '../accounting-format';
import { ReceivablesApi } from './receivables-api.service';
import { money, TENDER_OPTIONS } from './receivables-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

interface TenderLine {
  key: number;
  method: CollectionTenderMethod;
  amount: string | null;
  paymentAccountId: string | null;
  reference: string;
}

const ITEM_COLUMNS: DocTableColumn[] = [
  { key: 'document', label: 'Documento' },
  { key: 'due', label: 'Vence', width: 'var(--size-filter)' },
  { key: 'owed', label: 'Debe (Bs)', type: 'number', width: 'var(--size-filter)' },
  { key: 'collect', label: 'Cobrar (Bs)', type: 'custom', width: 'var(--size-card-md)' },
  { key: 'all', label: 'Todo', type: 'custom', width: 'var(--size-filter)' },
];

const CODE_TEXT: Record<CollectionErrorCode, string> = {
  NO_ALLOCATIONS: 'Indica a qué documentos se aplica el cobro.',
  NO_TENDERS: 'Agrega al menos una forma de pago.',
  AMOUNT_INVALID: 'Cada importe debe ser mayor que cero, con hasta dos decimales.',
  DUPLICATE_ITEM: 'Un documento está repetido.',
  ITEM_NOT_OPEN: 'Un documento ya no tiene saldo. Actualiza la pantalla.',
  TOTALS_MISMATCH: 'Lo que se paga debe ser igual a lo que se aplica a los documentos.',
  EXCEEDS_BALANCE: 'No puedes cobrar más de lo que debe un documento.',
  STORE_CREDIT_INSUFFICIENT: 'El saldo a favor del cliente no alcanza.',
  PARTIAL_NOT_ALLOWED: 'Tu empresa no permite cobros parciales: cobra cada documento completo.',
};

/**
 * CN-14 · Registrar cobro (HU-CON-03, HU-CON-15): the open documents of one customer, the amount applied to each, and how it is paid (cash, bank
 * methods, store credit). Cash goes into the open shift of the collector, or into "Caja general" when there is none; the form says which one.
 */
@Component({
  selector: 'rs-collection-form-page',
  imports: [
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    InputDirective,
    MoneyInputComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './collection-form.page.html',
  styleUrls: ['../accounting-list.scss', './receivables.scss'],
})
export class CollectionFormPage {
  private readonly api = inject(ReceivablesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly customerId = this.route.snapshot.paramMap.get('customerId') ?? '';
  protected readonly money = money;
  protected readonly maxDate = today();
  protected readonly itemColumns = ITEM_COLUMNS;
  protected readonly formatDay = formatDay;
  protected readonly methodOptions = TENDER_OPTIONS;
  protected readonly isBank = isBankTender;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly context = signal<CollectionFormContext | null>(null);
  protected readonly date = signal(today());
  protected readonly allocations = signal<Record<string, string | null>>({});
  protected readonly tenders = signal<TenderLine[]>([]);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);
  private nextKey = 1;

  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Contabilidad', link: '/accounting' },
    { label: 'Cobranzas', link: '/accounting/receivables' },
    { label: this.context()?.customer.name ?? 'Registrar cobro' },
  ]);

  protected readonly accountOptions = computed<SelectOption<string>[]>(() => (this.context()?.accounts ?? []).map((account) => ({ value: account.id, label: `${account.bankName} · ${account.name}` })));
  protected readonly allocatedTotal = computed(() => this.sum(Object.values(this.allocations())));
  protected readonly tenderedTotal = computed(() => this.sum(this.tenders().map((tender) => tender.amount)));
  protected readonly difference = computed(() => Decimal.of(this.tenderedTotal()).sub(Decimal.of(this.allocatedTotal())).toString());
  protected readonly owedTotal = computed(() => (this.context()?.openItems ?? []).reduce((acc, item) => acc.add(Decimal.of(item.owed)), Decimal.zero()).toString());
  protected readonly cashNote = computed(() => {
    const shift = this.context()?.shift;
    return shift ? `El efectivo entra a tu turno abierto ${shift.number} (${shift.registerName}).` : 'No tienes un turno de caja abierto: el efectivo entra a «Caja general».';
  });

  /** The first thing the domain rules find wrong, in words; null when the collection can be saved. */
  protected readonly problem = computed<string | null>(() => {
    const context = this.context();
    if (!context) return null;
    const code = validateCollection(this.draft(), context.openItems, context.storeCredit, context.allowPartial);
    if (code) return CODE_TEXT[code];
    const missing = this.tenders().some((tender) => isBankTender(tender.method) && !tender.paymentAccountId);
    return missing ? 'Elige la cuenta donde entró cada pago por banco.' : null;
  });
  protected readonly canSave = computed(() => this.problem() === null && !!this.date() && !this.saving());

  constructor() {
    this.api
      .formContext(this.customerId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (context) => {
          this.context.set(context);
          this.tenders.set([this.newTender('CASH')]);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(accountingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected readonly itemRows = computed<DocTableRow[]>(() =>
    (this.context()?.openItems ?? []).map((item) => ({
      id: item.id,
      label: `${item.kind === 'SALE' ? 'venta' : 'saldo inicial'} ${item.documentNumber}`,
      cells: { document: `${item.kind === 'SALE' ? 'Venta' : 'Saldo inicial'} ${item.documentNumber}`, due: formatDay(item.dueDate), owed: money(item.owed), collect: '', all: '' },
    })),
  );

  protected setAllocation(itemId: string, value: string | null) {
    this.allocations.update((current) => ({ ...current, [itemId]: value }));
  }

  /** Puts the whole balance of the document in its allocation. */
  protected fill(itemId: string) {
    const owed = this.context()?.openItems.find((item) => item.id === itemId)?.owed ?? null;
    this.setAllocation(itemId, owed);
  }

  /** "Aplicar a los más antiguos": spreads what is being paid over the documents, oldest due date first. */
  protected applyOldest() {
    const context = this.context();
    if (!context) return;
    const { allocations } = autoAllocate(this.tenderedTotal(), context.openItems);
    this.allocations.set(Object.fromEntries(allocations.map((allocation) => [allocation.itemId, allocation.amount])));
  }

  protected addTender() {
    this.tenders.update((lines) => [...lines, this.newTender('TRANSFER')]);
  }

  /** "Usar saldo a favor": adds a store credit line with what the customer has, up to what is still to be paid. */
  protected useStoreCredit() {
    const context = this.context();
    if (!context || this.tenders().some((tender) => tender.method === 'STORE_CREDIT')) return;
    const credit = Decimal.of(context.storeCredit);
    const target = Decimal.of(this.owedTotal());
    const amount = credit.cmp(target) < 0 ? credit : target;
    this.tenders.update((lines) => [...lines, { ...this.newTender('STORE_CREDIT'), amount: amount.toString() }]);
  }

  protected hasStoreCredit(): boolean {
    return Decimal.of(this.context()?.storeCredit ?? '0').cmp(Decimal.zero()) > 0 && !this.tenders().some((tender) => tender.method === 'STORE_CREDIT');
  }

  protected removeTender(key: number) {
    this.tenders.update((lines) => lines.filter((line) => line.key !== key));
  }

  protected patchTender(key: number, patch: Partial<TenderLine>) {
    this.tenders.update((lines) => lines.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  protected setMethod(key: number, method: unknown) {
    if (typeof method !== 'string') return;
    const next = method as CollectionTenderMethod;
    this.patchTender(key, { method: next, paymentAccountId: isBankTender(next) ? (this.context()?.accounts[0]?.id ?? null) : null });
  }

  protected save() {
    const context = this.context();
    if (!context || !this.canSave()) return;
    this.saving.set(true);
    this.submitError.set(null);
    this.api
      .createCollection({
        customerId: this.customerId,
        date: this.date(),
        tenders: this.tenders().map((tender) => ({
          method: tender.method,
          amount: tender.amount ?? '0',
          ...(isBankTender(tender.method) && tender.paymentAccountId ? { paymentAccountId: tender.paymentAccountId } : {}),
          ...(tender.reference.trim() ? { reference: tender.reference.trim() } : {}),
        })),
        allocations: this.draft().allocations,
      })
      .subscribe({
        next: (collection) => {
          this.saving.set(false);
          this.toast.success(`Cobro ${collection.number} registrado.`);
          void this.router.navigate(['/accounting/collections', collection.id]);
        },
        error: (err: unknown) => {
          this.saving.set(false);
          this.submitError.set(accountingMessage(problemOf(err)));
        },
      });
  }

  private draft() {
    return {
      tenders: this.tenders().map((tender) => ({ method: tender.method, amount: tender.amount ?? '' })),
      allocations: Object.entries(this.allocations())
        .filter(([, amount]) => !!amount)
        .map(([itemId, amount]) => ({ itemId, amount: amount as string })),
    };
  }

  private newTender(method: CollectionTenderMethod): TenderLine {
    return { key: this.nextKey++, method, amount: null, paymentAccountId: null, reference: '' };
  }

  private sum(values: readonly (string | null)[]): string {
    return values.reduce<Decimal>((acc, value) => (value ? acc.add(Decimal.of(value)) : acc), Decimal.zero()).toString();
  }
}
