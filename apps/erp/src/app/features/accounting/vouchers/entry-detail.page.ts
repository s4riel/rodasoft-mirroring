import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { Subscription } from 'rxjs';
import { ENTRY_ORIGIN_LABELS, ENTRY_SOURCE_LABELS, REVERSAL_REASON_MAX, REVERSAL_REASON_MIN, type EntryAttachmentItem, type EntryDetail } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  EmptyStateIllustratedComponent,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  FieldComponent,
  IconComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusPillComponent,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatDay, formatInstant, today } from '../accounting-format';
import { fileSize, money, statusPill, typeLabel } from './voucher-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const COLUMNS: DocTableColumn[] = [
  { key: 'no', label: 'N.°', type: 'number', width: 'var(--size-control-md)' },
  { key: 'account', label: 'Cuenta' },
  { key: 'party', label: 'Cliente o proveedor', width: 'var(--size-card-md)' },
  { key: 'center', label: 'Centro de costo', width: 'var(--size-card-md)' },
  { key: 'gloss', label: 'Glosa' },
  { key: 'debit', label: 'Debe', type: 'number', width: 'var(--size-filter)' },
  { key: 'credit', label: 'Haber', type: 'number', width: 'var(--size-filter)' },
];

/**
 * CN-10 · Voucher detail (HU-CON-02, 11, 12). Shows the head, the lines with their totals, the origin of an automatic entry as a link to its source document
 * and the supporting files. A posted voucher is never edited: "Revertir" (with a reason) posts its mirror; a draft can be edited, copied or voided.
 */
@Component({
  selector: 'rs-entry-detail-page',
  imports: [
    ButtonComponent,
    CanDirective,
    EmptyStateIllustratedComponent,
    DocTableComponent,
    FieldComponent,
    IconComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StatusPillComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './entry-detail.page.html',
  styleUrls: ['../accounting-list.scss', './vouchers.scss'],
})
export class EntryDetailPage {
  private readonly api = inject(AccountingApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly columns = COLUMNS;
  protected readonly fileSize = fileSize;
  protected readonly reasonMin = REVERSAL_REASON_MIN;
  protected readonly reasonMax = REVERSAL_REASON_MAX;
  protected readonly originLabels = ENTRY_ORIGIN_LABELS;
  protected readonly sourceLabels = ENTRY_SOURCE_LABELS;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly entry = signal<EntryDetail | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected readonly reverseOpen = signal(false);
  protected readonly reverseDate = signal(today());
  protected readonly reverseReason = signal('');
  protected readonly reverseError = signal<string | null>(null);
  protected readonly voidOpen = signal(false);
  protected readonly voidReason = signal('');

  protected readonly title = computed(() => {
    const entry = this.entry();
    return entry ? `${typeLabel(entry.type)} ${entry.number ?? '(borrador)'}` : 'Comprobante';
  });
  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Contabilidad', link: '/accounting' },
    { label: 'Libro diario', link: '/accounting/entries' },
    { label: this.entry()?.number ?? 'Comprobante' },
  ]);
  protected readonly pill = computed(() => {
    const entry = this.entry();
    return entry ? statusPill(entry.status) : null;
  });
  protected readonly rows = computed<DocTableRow[]>(() =>
    (this.entry()?.lines ?? []).map((line) => ({
      id: String(line.lineNo),
      cells: {
        no: line.lineNo,
        account: `${line.accountCode} · ${line.accountName}`,
        party: line.partyName ?? '—',
        center: line.costCenterName ?? '—',
        gloss: line.gloss ?? '',
        debit: money(line.debit),
        credit: money(line.credit),
      },
    })),
  );
  protected readonly totalsRow = computed(() => {
    const totals = this.entry()?.totals;
    return totals ? { account: 'Totales', debit: money(totals.debit), credit: money(totals.credit) } : null;
  });
  protected readonly reasonOk = computed(() => {
    const length = this.reverseReason().trim().length;
    return length >= REVERSAL_REASON_MIN && length <= REVERSAL_REASON_MAX;
  });

  protected formatDay = formatDay;
  protected formatInstant = formatInstant;
  protected typeLabel = typeLabel;

  private currentId = '';
  private request: Subscription | null = null;

  constructor() {
    // the same page is reused when the id changes (a reversal opens its mirror entry): load again, never keep showing the previous one
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.currentId = params.get('id') ?? '';
      this.load();
    });
  }

  protected load() {
    this.request?.unsubscribe();
    this.state.set('loading');
    this.request = this.api.entry(this.currentId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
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

  protected openReverse() {
    this.reverseDate.set(today());
    this.reverseReason.set('');
    this.reverseError.set(null);
    this.reverseOpen.set(true);
  }

  protected reverse() {
    const entry = this.entry();
    if (!entry || this.busy()) return;
    if (!this.reasonOk()) {
      this.reverseError.set(`Escribe el motivo: entre ${REVERSAL_REASON_MIN} y ${REVERSAL_REASON_MAX} caracteres.`);
      return;
    }
    this.busy.set(true);
    this.reverseError.set(null);
    this.api.reverseEntry(entry.id, { date: this.reverseDate(), reason: this.reverseReason().trim() }).subscribe({
      next: (mirror) => {
        this.busy.set(false);
        this.reverseOpen.set(false);
        this.toast.success(`Se contabilizó la reversión ${mirror.number}.`);
        void this.router.navigate(['/accounting/entries', mirror.id]);
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.reverseError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected copy() {
    const entry = this.entry();
    if (!entry || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    this.api.copyEntry(entry.id).subscribe({
      next: (draft) => {
        this.busy.set(false);
        this.toast.success('Se creó un borrador con las mismas líneas.');
        void this.router.navigate(['/accounting/entries', draft.id, 'edit']);
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.actionError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected voidDraft() {
    const entry = this.entry();
    if (!entry || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    this.api.voidEntry(entry.id, this.voidReason().trim() ? { reason: this.voidReason().trim() } : {}).subscribe({
      next: (voided) => {
        this.busy.set(false);
        this.voidOpen.set(false);
        this.entry.set(voided);
        this.toast.success('El borrador se anuló.');
      },
      error: (err: unknown) => {
        this.busy.set(false);
        this.voidOpen.set(false);
        this.actionError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected download(item: EntryAttachmentItem) {
    const entry = this.entry();
    if (!entry) return;
    this.api.downloadAttachment(entry.id, item.id).subscribe({
      next: (blob) => saveBlob(blob, item.name),
      error: (err: unknown) => this.actionError.set(accountingMessage(problemOf(err))),
    });
  }

  protected print() {
    window.print();
  }
}
