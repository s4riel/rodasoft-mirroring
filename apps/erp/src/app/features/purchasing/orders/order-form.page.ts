import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  Decimal,
  laPazToday,
  orderTotalInBob,
  PURCHASE_ORDER_MAX_QUANTITY,
  purchaseOrderTotals,
  requiresApproval,
  type Currency,
  type PurchaseOrderDetail,
  type PurchaseOrderEditorContext,
  type PurchaseOrderProductResult,
  type PurchaseOrderWriteRequest,
  type SupplierListItem,
} from '@rodasoft/domain';
import {
  ButtonComponent,
  EmptyStateComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  NoteComponent,
  PageHeaderComponent,
  RadioCardComponent,
  RadioCardGroupComponent,
  SelectComponent,
  SkeletonComponent,
  TextareaDirective,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import { catchError, forkJoin, of, type Observable } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { formatMoney, purchasingMessage } from '../purchasing-format';
import { SuppliersApi } from '../suppliers/suppliers-api.service';
import { PurchaseOrdersApi } from './orders-api.service';

const SEARCH_DELAY_MS = 300;
const COST_PATTERN = /^\d{1,10}(\.\d{1,4})?$/;

/** A line of the editor: quantity and cost are what the user typed, so a half-typed number never breaks the screen. */
interface EditorLine {
  productId: string;
  code: string;
  name: string;
  brandName: string;
  stock: number;
  quantity: string;
  unitCost: string;
}

/** The decimal text of what was typed ("12,5" → "12.5"), or `null` when it is not an amount with up to four decimals. */
const costOf = (text: string): string | null => {
  const value = text.trim().replace(',', '.');
  return COST_PATTERN.test(value) && !Decimal.of(value, 4).isZero() ? value : null;
};
const quantityOf = (text: string): number | null => {
  const value = Number(text.trim());
  return text.trim() !== '' && Number.isInteger(value) && value >= 1 && value <= PURCHASE_ORDER_MAX_QUANTITY ? value : null;
};

/**
 * CO-05 · New purchase order (and the edit of a draft): supplier, currency, expected delivery and receiving branch, then the lines
 * with their stock, quantity and unit cost; the total is computed as it is typed with the same `purchaseOrderTotals` the server
 * uses. "Guardar borrador" takes the number `OC-xxxx`; "Enviar a aprobación" saves and sends it to Management (or approves it by
 * itself when the company set an approval threshold and the total in Bs is below it).
 */
@Component({
  selector: 'rs-purchase-order-form-page',
  imports: [
    ButtonComponent,
    EmptyStateComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    InputDirective,
    NoteComponent,
    PageHeaderComponent,
    RadioCardComponent,
    RadioCardGroupComponent,
    SelectComponent,
    SkeletonComponent,
    TextareaDirective,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './order-form.page.html',
  styleUrl: './order-form.page.scss',
})
export class PurchaseOrderFormPage {
  private readonly api = inject(PurchaseOrdersApi);
  private readonly suppliersApi = inject(SuppliersApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  /** Set when the route is `/:id/edit`. */
  protected readonly orderId = this.route.snapshot.paramMap.get('id');
  protected readonly editing = this.orderId !== null;

  protected readonly context = signal<PurchaseOrderEditorContext | null>(null);
  protected readonly suppliers = signal<SupplierListItem[]>([]);
  protected readonly loadFailed = signal('');
  protected readonly forbidden = signal(false);
  /** The order being edited: its number and the `updatedAt` the save is checked against. */
  protected readonly existing = signal<PurchaseOrderDetail | null>(null);

  protected readonly supplierId = signal<string | null>(null);
  protected readonly currency = signal<Currency>('BOB');
  protected readonly expectedAt = signal('');
  protected readonly branchId = signal<string | null>(null);
  protected readonly notes = signal('');
  protected readonly lines = signal<EditorLine[]>([]);

  protected readonly productText = signal('');
  protected readonly productResults = signal<PurchaseOrderProductResult[]>([]);
  protected readonly searching = signal(false);
  /** The result the arrow keys are on; Enter adds it. */
  protected readonly activeIndex = signal(0);

  protected readonly saving = signal(false);
  protected readonly submitted = signal(false);

  protected readonly today = laPazToday(new Date());
  protected readonly formatMoney = formatMoney;

  protected readonly title = computed(() => (this.existing() ? `Editar ${this.existing()!.number}` : 'Nueva orden de compra'));
  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Compras', link: '/purchasing' },
    { label: 'Órdenes de compra', link: '/purchasing/orders' },
    { label: this.existing()?.number ?? 'Nueva orden' },
  ]);

  protected readonly supplierOptions = computed(() => this.suppliers().map((supplier) => ({ value: supplier.id, label: `${supplier.code} · ${supplier.name}` })));
  protected readonly branchOptions = computed(() => (this.context()?.branches ?? []).map((branch) => ({ value: branch.id, label: branch.name })));
  protected readonly supplier = computed(() => this.suppliers().find((supplier) => supplier.id === this.supplierId()) ?? null);
  protected readonly warehouseId = computed(() => this.context()?.branches.find((branch) => branch.id === this.branchId())?.warehouseId ?? null);
  protected readonly warehouseName = computed(() => this.context()?.branches.find((branch) => branch.id === this.branchId())?.warehouseName ?? '');
  protected readonly termText = computed(() => (this.supplier() ? `${this.supplier()!.termLabel} (del proveedor)` : 'Se toma del proveedor'));
  protected readonly isUsd = computed(() => this.currency() === 'USD');
  protected readonly rate = computed(() => this.existing()?.exchangeRate ?? this.context()?.usdExchangeRate ?? '6.9600');
  protected readonly rateText = computed(() => (this.isUsd() ? `Bs ${Decimal.of(this.rate(), 4).toString().replace('.', ',')} por USD` : 'No aplica en bolivianos'));

  /** The subtotal of each valid line and the total; a line that is half typed counts as zero until it is right. */
  protected readonly totals = computed(() => {
    const valid = this.lines().map((line) => ({ quantity: quantityOf(line.quantity), unitCost: costOf(line.unitCost) }));
    return purchaseOrderTotals(valid.map((line) => ({ quantity: line.quantity ?? 0, unitCost: line.unitCost ?? '0' })));
  });
  protected readonly totalInBob = computed(() => orderTotalInBob(this.totals().total, this.isUsd() ? this.rate() : '1.0000'));
  protected readonly totalText = computed(() => formatMoney(this.totals().total, this.currency()));
  /** Whether the order would be approved by itself, said before sending it. */
  protected readonly autoApproves = computed(() => {
    const threshold = this.context()?.approvalThreshold ?? null;
    return threshold !== null && this.lines().length > 0 && !requiresApproval(this.totalInBob(), threshold);
  });

  protected readonly errors = computed<Record<string, string | undefined>>(() => {
    if (!this.submitted()) return {};
    const result: Record<string, string> = {};
    if (!this.supplierId()) result['supplier'] = 'Elige el proveedor.';
    if (!this.branchId()) result['branch'] = 'Elige la sucursal que recibe.';
    if (!this.expectedAt()) result['expectedAt'] = 'Indica la entrega estimada.';
    else if (this.expectedAt() < this.today) result['expectedAt'] = 'La entrega no puede ser una fecha pasada.';
    return result;
  });
  protected readonly linesError = computed(() => this.submitted() && this.lines().length === 0);
  protected readonly lineErrors = computed(() => this.submitted() && this.lines().some((line) => quantityOf(line.quantity) === null || costOf(line.unitCost) === null));

  private productTimer: ReturnType<typeof setTimeout> | undefined;
  /** Number of the latest product search: only its answer is shown. */
  private searchTicket = 0;

  constructor() {
    this.destroyRef.onDestroy(() => clearTimeout(this.productTimer));
    this.load();
  }

  protected load() {
    this.loadFailed.set('');
    this.forbidden.set(false);
    const orderCall: Observable<PurchaseOrderDetail | null> = this.orderId ? this.api.detail(this.orderId) : of(null);
    forkJoin({
      context: this.api.context(),
      suppliers: this.suppliersApi.list({ status: 'ACTIVE', pageSize: 100 }),
      order: orderCall,
    }).subscribe({
      next: ({ context, suppliers, order }) => {
        this.context.set(context);
        this.suppliers.set(suppliers.items);
        if (order) this.fill(order);
        else this.prefill(context, suppliers.items);
      },
      error: (err) => {
        const problem = problemOf(err);
        if (problem.status === 403) this.forbidden.set(true);
        else this.loadFailed.set(purchasingMessage(problem));
      },
    });
  }

  /** A new order: the first branch and the supplier that the link or the file sent us with. */
  private prefill(context: PurchaseOrderEditorContext, suppliers: SupplierListItem[]) {
    this.branchId.set(context.branches[0]?.id ?? null);
    const wanted = this.route.snapshot.queryParamMap.get('supplierId');
    const supplier = suppliers.find((item) => item.id === wanted);
    if (supplier) this.pickSupplier(supplier.id);
  }

  /** An order being edited: what it has now. A supplier deactivated since is kept in the list so the draft still shows it. */
  private fill(order: PurchaseOrderDetail) {
    if (!this.suppliers().some((supplier) => supplier.id === order.supplier.id)) {
      this.suppliers.update((all) => [
        ...all,
        {
          id: order.supplier.id,
          code: order.supplier.code,
          name: order.supplier.name,
          origin: order.supplier.origin,
          currency: order.currency,
          nit: order.supplier.nit,
          nitStatus: 'VERIFIED',
          status: 'INACTIVE',
          purchasesCount: 0,
          balance: '0.00',
          termLabel: order.termLabel,
        },
      ]);
    }
    this.existing.set(order);
    this.supplierId.set(order.supplier.id);
    this.currency.set(order.currency);
    this.expectedAt.set(order.expectedAt);
    this.branchId.set(order.branch.id);
    this.notes.set(order.notes ?? '');
    this.lines.set(
      order.lines.map((line) => ({
        productId: line.productId,
        code: line.code,
        name: line.name,
        brandName: '',
        stock: line.stock,
        quantity: String(line.quantity),
        unitCost: line.unitCost,
      })),
    );
  }

  protected pickSupplier(value: unknown) {
    const id = value ? String(value) : null;
    this.supplierId.set(id);
    // the order is in the currency of its supplier unless the user changes it
    const supplier = this.suppliers().find((item) => item.id === id);
    if (supplier) this.currency.set(supplier.currency);
  }

  protected setCurrency(value: unknown) {
    if (value === 'BOB' || value === 'USD') this.currency.set(value);
  }

  protected setBranch(value: unknown) {
    this.branchId.set(value ? String(value) : null);
    this.scheduleProductSearch();
    this.refreshStock();
  }

  // --- products ---

  protected onProductText(text: string) {
    this.productText.set(text);
    this.scheduleProductSearch();
  }

  private scheduleProductSearch() {
    clearTimeout(this.productTimer);
    const warehouseId = this.warehouseId();
    const text = this.productText().trim();
    if (!text || !warehouseId) {
      this.productResults.set([]);
      return;
    }
    this.searching.set(true);
    const ticket = ++this.searchTicket;
    this.productTimer = setTimeout(() => {
      this.api.searchProducts(text, warehouseId).subscribe({
        next: (result) => {
          // a slower answer to an older search never overwrites the newer one
          if (ticket !== this.searchTicket) return;
          this.productResults.set(result.items);
          this.activeIndex.set(0);
          this.searching.set(false);
        },
        error: (err) => {
          if (ticket !== this.searchTicket) return;
          this.productResults.set([]);
          this.searching.set(false);
          this.toast.danger(purchasingMessage(problemOf(err)));
        },
      });
    }, SEARCH_DELAY_MS);
  }

  /** Enter adds the highlighted result (the first one until the arrows move). */
  protected addActive() {
    const active = this.productResults()[this.activeIndex()];
    if (active) this.addProduct(active);
  }

  /** ArrowUp and ArrowDown move through the results, Escape closes them. */
  protected moveActive(step: 1 | -1, event: Event) {
    const count = this.productResults().length;
    if (count === 0) return;
    event.preventDefault();
    this.activeIndex.update((index) => (index + step + count) % count);
  }

  protected addProduct(product: PurchaseOrderProductResult) {
    this.lines.update((lines) => {
      if (lines.some((line) => line.productId === product.id)) return lines.map((line) => (line.productId === product.id ? { ...line, quantity: String((quantityOf(line.quantity) ?? 0) + 1) } : line));
      return [...lines, { productId: product.id, code: product.code, name: product.name, brandName: product.brandName, stock: product.stock, quantity: '1', unitCost: '' }];
    });
    this.productText.set('');
    this.productResults.set([]);
  }

  /** The stock of the lines follows the branch chosen. */
  private refreshStock() {
    const warehouseId = this.warehouseId();
    if (!warehouseId) return;
    for (const line of this.lines()) {
      this.api
        .searchProducts(line.code, warehouseId)
        .pipe(catchError(() => of({ items: [] })))
        .subscribe((result) => {
          const found = result.items.find((product) => product.id === line.productId);
          if (found) this.lines.update((all) => all.map((item) => (item.productId === line.productId ? { ...item, stock: found.stock } : item)));
        });
    }
  }

  protected setLine(productId: string, key: 'quantity' | 'unitCost', value: string) {
    this.lines.update((lines) => lines.map((line) => (line.productId === productId ? { ...line, [key]: value } : line)));
  }

  protected remove(productId: string) {
    this.lines.update((lines) => lines.filter((line) => line.productId !== productId));
  }

  protected subtotalOf(index: number): string {
    return formatMoney(this.totals().subtotals[index] ?? '0.00', this.currency());
  }

  protected lineInvalid(line: EditorLine, key: 'quantity' | 'unitCost'): boolean {
    return this.submitted() && (key === 'quantity' ? quantityOf(line.quantity) === null : costOf(line.unitCost) === null);
  }

  // --- save ---

  /** "Guardar borrador": saves and opens the order. */
  protected saveDraft() {
    this.save(false);
  }

  /** "Enviar a aprobación": saves, then sends the draft to approval. */
  protected sendForApproval() {
    this.save(true);
  }

  private request(): PurchaseOrderWriteRequest | null {
    const lines = this.lines().map((line) => ({ productId: line.productId, quantity: quantityOf(line.quantity), unitCost: costOf(line.unitCost) }));
    if (!this.supplierId() || !this.branchId() || !this.expectedAt() || this.expectedAt() < this.today) return null;
    if (lines.some((line) => line.quantity === null || line.unitCost === null)) return null;
    return {
      supplierId: this.supplierId() as string,
      currency: this.currency(),
      branchId: this.branchId() as string,
      expectedAt: this.expectedAt(),
      notes: this.notes().trim() || null,
      lines: lines.map((line) => ({ productId: line.productId, quantity: line.quantity as number, unitCost: Decimal.of(line.unitCost as string, 4).toString() })),
      ...(this.existing() ? { expectedUpdatedAt: this.existing()!.updatedAt } : {}),
    };
  }

  private save(thenSubmit: boolean) {
    this.submitted.set(true);
    if (this.saving()) return;
    const request = this.request();
    if (!request || (thenSubmit && request.lines.length === 0)) return;
    this.saving.set(true);
    const call = this.orderId ? this.api.update(this.orderId, request) : this.api.create(request);
    call.subscribe({
      next: (order) => {
        if (!thenSubmit) return this.done(order, `Orden ${order.number} guardada como borrador`);
        this.api.submit(order.id, order.updatedAt).subscribe({
          next: (submitted) => this.done(submitted, submitted.status === 'APPROVED' ? `Orden ${submitted.number} aprobada` : `Orden ${submitted.number} enviada a aprobación`),
          error: (err) => {
            // the draft is saved: only sending failed, so the user lands on it and can try again
            this.toast.danger(purchasingMessage(problemOf(err)));
            this.done(order, null);
          },
        });
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.danger(purchasingMessage(problemOf(err)));
      },
    });
  }

  private done(order: PurchaseOrderDetail, message: string | null) {
    if (message) this.toast.success(message);
    this.saving.set(false);
    void this.router.navigate(['/purchasing/orders', order.id]);
  }

  protected cancel() {
    void this.router.navigate(this.orderId ? ['/purchasing/orders', this.orderId] : ['/purchasing/orders']);
  }
}
