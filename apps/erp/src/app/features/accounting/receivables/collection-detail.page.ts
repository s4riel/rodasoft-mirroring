import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { CollectionDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { FormsModule } from '@angular/forms';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay, formatInstant } from '../accounting-format';
import { ReceivablesApi } from './receivables-api.service';
import { collectionPill, money, TENDER_LABELS } from './receivables-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const TENDER_COLUMNS: DocTableColumn[] = [
  { key: 'method', label: 'Forma de pago' },
  { key: 'account', label: 'Cuenta' },
  { key: 'reference', label: 'Referencia' },
  { key: 'amount', label: 'Importe (Bs)', type: 'number', width: 'var(--size-filter)' },
];
const ALLOCATION_COLUMNS: DocTableColumn[] = [
  { key: 'document', label: 'Documento' },
  { key: 'amount', label: 'Cobrado (Bs)', type: 'number', width: 'var(--size-filter)' },
];

/** One collection (HU-CON-03): how it was paid, what it paid, where the cash went and its entry. It can be printed as a receipt or cancelled with a reason. */
@Component({
  selector: 'rs-collection-detail-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './collection-detail.page.html',
  styleUrls: ['../accounting-list.scss', './receivables.scss'],
})
export class CollectionDetailPage {
  private readonly api = inject(ReceivablesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  protected readonly tenderColumns = TENDER_COLUMNS;
  protected readonly allocationColumns = ALLOCATION_COLUMNS;
  protected readonly money = money;
  protected readonly formatDay = formatDay;
  protected readonly formatInstant = formatInstant;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly collection = signal<CollectionDetail | null>(null);
  protected readonly cancelOpen = signal(false);
  protected readonly reason = signal('');
  protected readonly cancelling = signal(false);
  protected readonly cancelError = signal<string | null>(null);

  protected readonly pill = computed(() => {
    const collection = this.collection();
    return collection ? collectionPill(collection.status) : null;
  });
  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Contabilidad', link: '/accounting' },
    { label: 'Cobranzas', link: '/accounting/receivables' },
    { label: 'Cobros registrados', link: '/accounting/collections' },
    { label: this.collection()?.number ?? 'Cobro' },
  ]);
  protected readonly tenderRows = computed<DocTableRow[]>(() =>
    (this.collection()?.tenders ?? []).map((tender, i) => ({
      id: String(i),
      cells: { method: TENDER_LABELS[tender.method], account: tender.account ? `${tender.account.bankName} · ${tender.account.name}` : '—', reference: tender.reference ?? '—', amount: money(tender.amount) },
    })),
  );
  protected readonly allocationRows = computed<DocTableRow[]>(() =>
    (this.collection()?.allocations ?? []).map((allocation, i) => ({
      id: String(i),
      cells: { document: `${allocation.kind === 'SALE' ? 'Venta' : 'Saldo inicial'} ${allocation.documentNumber}`, amount: money(allocation.amount) },
    })),
  );
  protected readonly reasonValid = computed(() => this.reason().trim().length >= 10 && this.reason().trim().length <= 500);

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .collection(this.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (collection) => {
          this.collection.set(collection);
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorMessage.set(accountingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected openCancel() {
    this.reason.set('');
    this.cancelError.set(null);
    this.cancelOpen.set(true);
  }

  protected confirmCancel() {
    const collection = this.collection();
    if (!collection || !this.reasonValid() || this.cancelling()) return;
    this.cancelling.set(true);
    this.cancelError.set(null);
    this.api.cancelCollection(collection.id, { reason: this.reason().trim(), expectedUpdatedAt: collection.updatedAt }).subscribe({
      next: (updated) => {
        this.cancelling.set(false);
        this.collection.set(updated);
        this.cancelOpen.set(false);
        this.toast.success(`El cobro ${updated.number} se anuló.`);
      },
      error: (err: unknown) => {
        this.cancelling.set(false);
        this.cancelError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
