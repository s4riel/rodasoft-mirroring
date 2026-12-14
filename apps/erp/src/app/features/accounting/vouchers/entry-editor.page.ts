import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  ENTRY_GLOSS_MAX,
  type AccountItem,
  type CostCenterItem,
  type EntryAttachmentItem,
  type EntryDetail,
  type EntryLineError,
  type EntryLineInput,
  type EntryType,
  type PartyOption,
  type PartyType,
  type SaveEntryInput,
} from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  EntryGridAccount,
  EntryGridBankAccount,
  EntryGridComponent,
  EntryGridLine,
  FieldComponent,
  IconComponent,
  InputDirective,
  newEntryGridLine,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  ToastService,
  toCents,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { BanksApi } from '../banks/banks-api.service';
import { accountingMessage, today } from '../accounting-format';
import { fileSize, MANUAL_TYPE_OPTIONS } from './voucher-format';

type LoadState = 'loading' | 'ready' | 'error';

const ATTACHMENT_ACCEPT = 'application/pdf,image/jpeg,image/png';

/**
 * CN-09 · Voucher editor (HU-CON-10, 11). A manual Ingreso, Egreso or Traspaso: head (type, date, gloss), the lines in `rs-entry-grid` with the Debe, Haber
 * and Diferencia always in sight, and the supporting files. "Guardar borrador" keeps it unnumbered and editable; "Contabilizar" saves and posts it, and only
 * then it gets its number. A draft is the only thing that can be edited here: a posted voucher is reversed from its detail.
 */
@Component({
  selector: 'rs-entry-editor-page',
  imports: [ButtonComponent, CanDirective, EntryGridComponent, FieldComponent, IconComponent, InputDirective, NoteComponent, PageHeaderComponent, RouterLink, SelectComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './entry-editor.page.html',
  styleUrls: ['../accounting-list.scss', './vouchers.scss'],
})
export class EntryEditorPage {
  private readonly api = inject(AccountingApi);
  private readonly banks = inject(BanksApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly typeOptions = MANUAL_TYPE_OPTIONS;
  protected readonly glossMax = ENTRY_GLOSS_MAX;
  protected readonly accept = ATTACHMENT_ACCEPT;
  protected readonly fileSize = fileSize;

  protected readonly id = signal<string | null>(this.route.snapshot.paramMap.get('id'));
  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');

  protected readonly type = signal<EntryType>('EXPENSE');
  protected readonly date = signal(today());
  protected readonly gloss = signal('');
  protected readonly lines = signal<readonly EntryGridLine[]>([newEntryGridLine(), newEntryGridLine()]);
  protected readonly expectedUpdatedAt = signal<string | undefined>(undefined);
  protected readonly entryNumber = signal<string | null>(null);

  protected readonly accounts = signal<readonly EntryGridAccount[]>([]);
  protected readonly parties = signal<readonly SelectOption<string>[]>([]);
  protected readonly costCenters = signal<readonly SelectOption<string>[]>([]);
  protected readonly bankAccounts = signal<readonly EntryGridBankAccount[]>([]);
  protected readonly attachments = signal<readonly EntryAttachmentItem[]>([]);

  protected readonly saving = signal(false);
  protected readonly posting = signal(false);
  protected readonly uploading = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly attachmentError = signal<string | null>(null);
  protected readonly invalidLines = signal<readonly number[]>([]);
  protected readonly glossError = signal<string | null>(null);

  protected readonly editing = computed(() => this.id() !== null);
  protected readonly heading = computed(() => (this.editing() ? `Comprobante ${this.entryNumber() ?? '(borrador)'}` : 'Nuevo comprobante'));
  protected readonly breadcrumbs = computed(() => [
    { label: 'Inicio', link: '/' },
    { label: 'Contabilidad', link: '/accounting' },
    { label: 'Libro diario', link: '/accounting/entries' },
    { label: this.editing() ? 'Editar' : 'Nuevo comprobante' },
  ]);
  protected readonly busy = computed(() => this.saving() || this.posting());

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.accounts({ postable: true, status: 'ACTIVE' }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (list: AccountItem[]) => {
        this.accounts.set(
          list.map((account) => ({ id: account.id, code: account.code, name: account.name, postable: account.isPostable, inactive: account.status !== 'ACTIVE', requiresParty: account.requiresParty, requiresCostCenter: account.requiresCostCenter })),
        );
        this.loadLookups();
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  private loadLookups() {
    this.api.costCenters().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (list: CostCenterItem[]) => this.costCenters.set(list.filter((center) => center.status === 'ACTIVE').map((center) => ({ value: center.id, label: `${center.code} · ${center.name}` }))),
      error: () => undefined,
    });
    // the bank accounts a line on a bank ledger account can carry; whoever cannot see the banks simply gets no column
    this.banks.accounts().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => this.bankAccounts.set(response.items.filter((bank) => bank.status === 'ACTIVE' && bank.ledgerAccount).map((bank) => ({ value: bank.id, label: bank.name, ledgerAccountId: bank.ledgerAccount?.id ?? null }))),
      error: () => undefined,
    });
    this.api.parties().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (list: PartyOption[]) => this.parties.set(list.map((party) => ({ value: `${party.type}:${party.id}`, label: `${party.type === 'CUSTOMER' ? 'Cliente' : 'Proveedor'} · ${party.name}${party.document ? ` (${party.document})` : ''}` }))),
      error: () => undefined,
    });
    const id = this.id();
    if (!id) {
      this.state.set('ready');
      return;
    }
    this.api.entry(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (entry) => {
        if (entry.status !== 'DRAFT') {
          // a posted voucher is not edited: it is reversed
          this.toast.warning('Solo un borrador se puede editar. Para corregir un comprobante contabilizado, revíertelo.');
          void this.router.navigate(['/accounting/entries', entry.id]);
          return;
        }
        this.fill(entry);
        this.state.set('ready');
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  private fail(err: unknown) {
    this.errorMessage.set(accountingMessage(problemOf(err)));
    this.state.set('error');
  }

  private fill(entry: EntryDetail) {
    this.entryNumber.set(entry.number);
    this.type.set(entry.type);
    this.date.set(entry.date.slice(0, 10));
    this.gloss.set(entry.gloss);
    this.expectedUpdatedAt.set(entry.updatedAt);
    this.attachments.set(entry.attachments);
    const lines = entry.lines.map(
      (line): EntryGridLine => ({
        ...newEntryGridLine(),
        accountId: line.accountId,
        debit: toCents(line.debit) > 0n ? line.debit : null,
        credit: toCents(line.credit) > 0n ? line.credit : null,
        partyKey: line.partyType && line.partyId ? `${line.partyType}:${line.partyId}` : null,
        costCenterId: line.costCenterId,
        bankAccountId: line.bankAccountId,
        gloss: line.gloss ?? '',
      }),
    );
    this.lines.set(lines.length >= 2 ? lines : [...lines, newEntryGridLine()]);
  }

  /** The lines that carry something, in the shape the API takes. */
  private payload(): { body: SaveEntryInput; keys: number[] } {
    const used = this.lines().filter((line) => line.accountId || toCents(line.debit) > 0n || toCents(line.credit) > 0n);
    const lines = used.map((line): EntryLineInput => {
      const [partyType, partyId] = (line.partyKey ?? '').split(':');
      return {
        accountId: line.accountId ?? '',
        debit: line.debit ?? '0.00',
        credit: line.credit ?? '0.00',
        partyType: partyType && partyId ? (partyType as PartyType) : null,
        partyId: partyType && partyId ? partyId : null,
        costCenterId: line.costCenterId,
        bankAccountId: line.bankAccountId,
        gloss: line.gloss.trim() || null,
      };
    });
    return { body: { type: this.type(), date: this.date(), gloss: this.gloss().trim(), lines, expectedUpdatedAt: this.expectedUpdatedAt() }, keys: used.map((line) => line.key) };
  }

  private validate(): boolean {
    this.glossError.set(this.gloss().trim() ? null : 'Escribe la glosa del comprobante.');
    return !this.glossError();
  }

  /** Saves the draft; `then` runs with the saved entry (posting it, or going to its detail). */
  protected save(then: (entry: EntryDetail) => void = (entry) => this.afterSave(entry)) {
    if (this.busy() || !this.validate()) return;
    this.submitError.set(null);
    this.invalidLines.set([]);
    this.saving.set(true);
    const { body, keys } = this.payload();
    const id = this.id();
    const request = id ? this.api.updateEntry(id, body) : this.api.createEntry(body);
    request.subscribe({
      next: (entry) => {
        this.saving.set(false);
        this.id.set(entry.id);
        this.entryNumber.set(entry.number);
        this.expectedUpdatedAt.set(entry.updatedAt);
        then(entry);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.showError(err, keys);
      },
    });
  }

  private afterSave(entry: EntryDetail) {
    this.toast.success('Borrador guardado.');
    if (this.route.snapshot.paramMap.get('id') !== entry.id) void this.router.navigate(['/accounting/entries', entry.id, 'edit'], { replaceUrl: true });
  }

  /** "Contabilizar": saves the draft and posts it; it gets its number and the page goes to the detail. */
  protected post() {
    this.save((entry) => {
      this.posting.set(true);
      this.api.postEntry(entry.id).subscribe({
        next: (posted) => {
          this.posting.set(false);
          this.toast.success(`Comprobante ${posted.number} contabilizado.`);
          void this.router.navigate(['/accounting/entries', posted.id], { replaceUrl: true });
        },
        error: (err: unknown) => {
          this.posting.set(false);
          // it stays a saved draft: the person fixes what the message says and tries again
          this.showError(err, []);
          if (this.route.snapshot.paramMap.get('id') !== entry.id) void this.router.navigate(['/accounting/entries', entry.id, 'edit'], { replaceUrl: true });
        },
      });
    });
  }

  private showError(err: unknown, keys: readonly number[]) {
    const problem = problemOf(err);
    this.submitError.set(accountingMessage(problem));
    const errors = (problem.details as { errors?: EntryLineError[] } | undefined)?.errors;
    if (errors) this.invalidLines.set(errors.map((error) => keys[error.line - 1]).filter((key): key is number => key !== undefined));
  }

  // ── Attachments (only once the draft exists) ──

  protected upload(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    const id = this.id();
    input.value = '';
    if (!file || !id) return;
    this.uploading.set(true);
    this.attachmentError.set(null);
    this.api.uploadAttachment(id, file).subscribe({
      next: (item) => {
        this.uploading.set(false);
        this.attachments.update((list) => [...list, item]);
      },
      error: (err: unknown) => {
        this.uploading.set(false);
        this.attachmentError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected download(item: EntryAttachmentItem) {
    const id = this.id();
    if (!id) return;
    this.api.downloadAttachment(id, item.id).subscribe({
      next: (blob) => saveBlob(blob, item.name),
      error: (err: unknown) => this.attachmentError.set(accountingMessage(problemOf(err))),
    });
  }

  protected removeAttachment(item: EntryAttachmentItem) {
    const id = this.id();
    if (!id) return;
    this.api.deleteAttachment(id, item.id).subscribe({
      next: () => this.attachments.update((list) => list.filter((entry) => entry.id !== item.id)),
      error: (err: unknown) => this.attachmentError.set(accountingMessage(problemOf(err))),
    });
  }
}
