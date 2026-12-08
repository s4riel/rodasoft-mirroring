import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, input, model, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ENTRY_ORIGIN_LABELS, ENTRY_SOURCE_LABELS, type EntryDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  DrawerComponent,
  LinkComponent,
  NoteComponent,
  SkeletonComponent,
  StatusPillComponent,
} from '@rodasoft/ui';
import type { Subscription } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatDay } from '../accounting-format';
import { money, statusPill, typeLabel } from '../vouchers/voucher-format';

const COLUMNS: DocTableColumn[] = [
  { key: 'account', label: 'Cuenta' },
  { key: 'party', label: 'Tercero', width: 'var(--size-card-md)' },
  { key: 'debit', label: 'Debe', type: 'number', width: 'var(--size-filter)' },
  { key: 'credit', label: 'Haber', type: 'number', width: 'var(--size-filter)' },
];

/**
 * Quick view of a voucher opened from the ledger (HU-CON-05): its head, the "Origen" chip that opens the source document of an automatic entry, the lines
 * and a link to the full detail. It reads `GET /accounting/entries/:id`, so whoever lacks that permission sees the refusal instead of the voucher.
 */
@Component({
  selector: 'rs-voucher-drawer',
  imports: [ButtonComponent, CanDirective, DocTableComponent, DrawerComponent, LinkComponent, NoteComponent, RouterLink, SkeletonComponent, StatusPillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './voucher-drawer.component.html',
  styleUrl: './books.scss',
})
export class VoucherDrawerComponent {
  private readonly api = inject(AccountingApi);
  private readonly destroyRef = inject(DestroyRef);

  /** The voucher to show; the drawer opens when it is set. */
  readonly entryId = input<string | null>(null);
  readonly open = model(false);

  protected readonly columns = COLUMNS;
  protected readonly originLabels = ENTRY_ORIGIN_LABELS;
  protected readonly sourceLabels = ENTRY_SOURCE_LABELS;
  protected readonly formatDay = formatDay;
  protected readonly typeLabel = typeLabel;

  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly entry = signal<EntryDetail | null>(null);

  protected readonly title = computed(() => {
    const entry = this.entry();
    return entry ? `Comprobante ${entry.number ?? '(borrador)'}` : 'Comprobante';
  });
  protected readonly pill = computed(() => {
    const entry = this.entry();
    return entry ? statusPill(entry.status) : null;
  });
  protected readonly rows = computed<DocTableRow[]>(() =>
    (this.entry()?.lines ?? []).map((line) => ({
      id: String(line.lineNo),
      cells: { account: `${line.accountCode} · ${line.accountName}`, party: line.partyName ?? '—', debit: money(line.debit), credit: money(line.credit) },
    })),
  );
  protected readonly totalsRow = computed(() => {
    const totals = this.entry()?.totals;
    return totals ? { account: 'Totales', debit: money(totals.debit), credit: money(totals.credit) } : null;
  });

  private request: Subscription | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
    effect(() => {
      const id = this.entryId();
      if (this.open() && id) this.load(id);
    });
  }

  protected retry() {
    const id = this.entryId();
    if (id) this.load(id);
  }

  private load(id: string) {
    this.request?.unsubscribe();
    this.state.set('loading');
    this.entry.set(null);
    this.request = this.api.entry(id).subscribe({
      next: (entry) => {
        this.entry.set(entry);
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
