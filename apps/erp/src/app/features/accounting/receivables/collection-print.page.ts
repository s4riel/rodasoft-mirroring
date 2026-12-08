import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import type { CollectionDetail } from '@rodasoft/domain';
import { ButtonComponent, EmptyStateIllustratedComponent, ReceiptComponent, type ReceiptItem, type ReceiptRow, SkeletonComponent } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay } from '../accounting-format';
import { ReceivablesApi } from './receivables-api.service';
import { money, TENDER_LABELS } from './receivables-format';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

/** The printed receipt of a collection ("Imprimir recibo"), opened in its own tab outside the shell: it draws `rs-receipt` and opens the print dialog. */
@Component({
  selector: 'rs-collection-print-page',
  imports: [ButtonComponent, EmptyStateIllustratedComponent, ReceiptComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './collection-print.page.html',
  styleUrl: './collection-print.page.scss',
})
export class CollectionPrintPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ReceivablesApi);
  private readonly doc = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state = signal<LoadState>('loading');
  protected readonly collection = signal<CollectionDetail | null>(null);
  protected readonly errorText = signal('');

  protected readonly document = computed(() => {
    const c = this.collection();
    if (!c) return null;
    const headerLines = [`${c.customer.code} · ${c.customer.name}`];
    const metaRows: ReceiptRow[] = [
      { label: 'Recibo', value: c.number },
      { label: 'Fecha', value: formatDay(c.date) },
      { label: 'Registrado por', value: c.createdBy ?? '—' },
    ];
    if (c.status === 'CANCELLED') metaRows.push({ label: 'Estado', value: 'ANULADO' });
    const items: ReceiptItem[] = c.allocations.map((allocation) => ({
      description: `${allocation.kind === 'SALE' ? 'Venta' : 'Saldo inicial'} ${allocation.documentNumber}`,
      detail: 'Cobro aplicado',
      total: money(allocation.amount),
    }));
    const totalRows: ReceiptRow[] = [
      ...c.tenders.map((tender) => ({ label: TENDER_LABELS[tender.method], value: money(tender.amount) })),
      { label: 'Total cobrado (Bs)', value: money(c.total), strong: true },
    ];
    return { headerLines, metaRows, items, totalRows, footerLines: ['Gracias por su pago'] };
  });

  ngOnInit() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .collection(this.route.snapshot.paramMap.get('id') ?? '')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (collection) => {
          this.collection.set(collection);
          this.state.set('ready');
          // the receipt is drawn before the print dialog opens
          setTimeout(() => this.print());
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorText.set(accountingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected print() {
    this.doc.defaultView?.print();
  }
}
