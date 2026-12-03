import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import type { AccountItem, EntryDetail, EntryLineError, OpeningEntryResponse, OpeningImportSummary, OpeningLineInput, PartyOption, PartyType } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EntryGridAccount,
  EntryGridComponent,
  EntryGridLine,
  EmptyStateIllustratedComponent,
  FieldComponent,
  FileDropzoneComponent,
  FileItemComponent,
  IconComponent,
  InputDirective,
  KpiCardComponent,
  ModalComponent,
  newEntryGridLine,
  NoteComponent,
  PageHeaderComponent,
  SelectOption,
  SkeletonComponent,
  StepsComponent,
  ToastService,
  toCents,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatDay, today } from '../accounting-format';
import { money } from './voucher-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const ERROR_TEXT: Record<string, string> = {
  ACCOUNT_NOT_FOUND: 'No existe una cuenta con este código.',
  ACCOUNT_NOT_POSTABLE: 'La cuenta es de agrupación: usa una cuenta de detalle.',
  ACCOUNT_INACTIVE: 'La cuenta está inactiva.',
  PARTY_NOT_FOUND: 'No existe un cliente o proveedor con este NIT o código.',
  PARTY_REQUIRED: 'La cuenta exige cliente o proveedor y la fila no lo trae.',
  LINE_AMOUNT_INVALID: 'La fila debe tener un importe en Debe o en Haber, no en ambos.',
};

const ERROR_COLUMNS: DocTableColumn[] = [
  { key: 'row', label: 'Fila', type: 'number', width: 'var(--size-filter)' },
  { key: 'value', label: 'Valor', type: 'code', width: 'var(--size-card-md)' },
  { key: 'problem', label: 'Problema' },
];

const IMPORT_STEPS = ['Elegir archivo', 'Revisar', 'Cargar'];
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * CN-12 · Opening entry (HU-CON-13): the balance of every account on the day the books start, with the customer and supplier detail of receivables and payables.
 * It is typed in the grid or imported from Excel (a review step reports every row error before anything is written). Posting it gives it `A-AAAA-0001` and fixes
 * the day from which sales, purchases and cash post their own entries; after that it is final and only a reversal changes it.
 */
@Component({
  selector: 'rs-opening-page',
  imports: [
    ButtonComponent,
    CanDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    EntryGridComponent,
    FieldComponent,
    FileDropzoneComponent,
    FileItemComponent,
    IconComponent,
    InputDirective,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SkeletonComponent,
    StepsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './opening.page.html',
  styleUrls: ['../accounting-list.scss', './vouchers.scss'],
})
export class OpeningPage {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Apertura' }];
  protected readonly importSteps = IMPORT_STEPS;
  protected readonly errorColumns = ERROR_COLUMNS;
  protected readonly formatDay = formatDay;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly entry = signal<EntryDetail | null>(null);
  protected readonly startDate = signal<string | null>(null);

  protected readonly date = signal(today());
  protected readonly lines = signal<readonly EntryGridLine[]>([newEntryGridLine(), newEntryGridLine()]);
  protected readonly accounts = signal<readonly EntryGridAccount[]>([]);
  protected readonly parties = signal<readonly SelectOption<string>[]>([]);
  protected readonly invalidLines = signal<readonly number[]>([]);

  protected readonly saving = signal(false);
  protected readonly posting = signal(false);
  protected readonly confirmOpen = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly importOpen = signal(false);
  protected readonly importStep = signal(1);
  protected readonly file = signal<File | null>(null);
  protected readonly fileError = signal<string | null>(null);
  protected readonly summary = signal<OpeningImportSummary | null>(null);
  protected readonly importing = signal(false);
  protected readonly importError = signal<string | null>(null);

  protected readonly posted = computed(() => {
    const entry = this.entry();
    return !!entry && (entry.status === 'POSTED' || entry.status === 'REVERSED');
  });
  protected readonly busy = computed(() => this.saving() || this.posting());
  protected readonly errorRows = computed<DocTableRow[]>(() =>
    (this.summary()?.errors ?? []).slice(0, 50).map((error, index) => ({
      id: `${error.row}-${index}`,
      cells: { row: error.row, value: error.value ?? '', problem: ERROR_TEXT[error.code] ?? error.code },
    })),
  );
  protected readonly hiddenErrors = computed(() => Math.max(0, (this.summary()?.errors.length ?? 0) - 50));

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.openingEntry().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => {
        this.apply(response);
        if (this.posted()) {
          this.state.set('ready');
          return;
        }
        this.loadLookups();
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  private loadLookups() {
    this.api.accounts({ postable: true, status: 'ACTIVE' }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (list: AccountItem[]) => {
        this.accounts.set(
          list.map((account) => ({ id: account.id, code: account.code, name: account.name, postable: account.isPostable, inactive: account.status !== 'ACTIVE', requiresParty: account.requiresParty, requiresCostCenter: false })),
        );
        this.state.set('ready');
      },
      error: (err: unknown) => {
        this.errorMessage.set(accountingMessage(problemOf(err)));
        this.state.set('error');
      },
    });
    this.api.parties().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (list: PartyOption[]) => this.parties.set(list.map((party) => ({ value: `${party.type}:${party.id}`, label: `${party.type === 'CUSTOMER' ? 'Cliente' : 'Proveedor'} · ${party.name}${party.document ? ` (${party.document})` : ''}` }))),
      error: () => undefined,
    });
  }

  private apply(response: OpeningEntryResponse) {
    this.entry.set(response.entry);
    this.startDate.set(response.startDate);
    const entry = response.entry;
    if (!entry) return;
    this.date.set(entry.date.slice(0, 10));
    if (entry.status !== 'DRAFT') return;
    const lines = entry.lines.map(
      (line): EntryGridLine => ({
        ...newEntryGridLine(),
        accountId: line.accountId,
        debit: toCents(line.debit) > 0n ? line.debit : null,
        credit: toCents(line.credit) > 0n ? line.credit : null,
        partyKey: line.partyType && line.partyId ? `${line.partyType}:${line.partyId}` : null,
      }),
    );
    this.lines.set(lines.length >= 2 ? lines : [...lines, newEntryGridLine()]);
  }

  private payload(): { lines: OpeningLineInput[]; keys: number[] } {
    const used = this.lines().filter((line) => line.accountId || toCents(line.debit) > 0n || toCents(line.credit) > 0n);
    return {
      keys: used.map((line) => line.key),
      lines: used.map((line) => {
        const [partyType, partyId] = (line.partyKey ?? '').split(':');
        return {
          accountId: line.accountId ?? '',
          debit: line.debit ?? '0.00',
          credit: line.credit ?? '0.00',
          partyType: partyType && partyId ? (partyType as PartyType) : null,
          partyId: partyType && partyId ? partyId : null,
        };
      }),
    };
  }

  protected save(then?: () => void) {
    if (this.busy()) return;
    this.submitError.set(null);
    this.invalidLines.set([]);
    this.saving.set(true);
    const { lines, keys } = this.payload();
    this.api.saveOpeningEntry({ date: this.date(), lines }).subscribe({
      next: (response) => {
        this.saving.set(false);
        this.entry.set(response.entry);
        this.startDate.set(response.startDate);
        if (then) then();
        else this.toast.success('Borrador del asiento de apertura guardado.');
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.showError(err, keys);
      },
    });
  }

  protected askPost() {
    this.confirmOpen.set(true);
  }

  /** Saves what is on screen and posts it: the books start on the day of the entry. */
  protected post() {
    if (this.busy()) return;
    this.confirmOpen.set(false);
    this.save(() => {
      this.posting.set(true);
      this.api.postOpeningEntry().subscribe({
        next: (response) => {
          this.posting.set(false);
          this.apply(response);
          this.toast.success('Asiento de apertura contabilizado. La contabilidad empieza el ' + formatDay(response.startDate) + '.');
        },
        error: (err: unknown) => {
          this.posting.set(false);
          this.showError(err, []);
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

  // ── Excel import: choose · review · load ──

  protected openImport() {
    this.importStep.set(1);
    this.file.set(null);
    this.summary.set(null);
    this.fileError.set(null);
    this.importError.set(null);
    this.importOpen.set(true);
  }

  protected onFiles(files: File[]) {
    const picked = files[0];
    this.importError.set(null);
    if (!picked) return;
    const name = picked.name.toLowerCase();
    if (!name.endsWith('.xlsx') && !name.endsWith('.csv')) {
      this.fileError.set('Solo se aceptan archivos Excel (.xlsx) o CSV.');
      return;
    }
    if (picked.size > MAX_BYTES) {
      this.fileError.set('El archivo supera los 5 MB.');
      return;
    }
    this.fileError.set(null);
    this.file.set(picked);
  }

  protected removeFile() {
    this.file.set(null);
  }

  protected review() {
    const file = this.file();
    if (!file || this.importing()) return;
    this.importing.set(true);
    this.importError.set(null);
    this.api.importOpeningEntry(file, true).subscribe({
      next: (summary) => {
        this.importing.set(false);
        this.summary.set(summary);
        this.importStep.set(2);
      },
      error: (err: unknown) => {
        this.importing.set(false);
        this.importError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  /** Writes the reviewed file as the draft of the entry (the same file is sent again without `dryRun`). */
  protected loadFile() {
    const file = this.file();
    if (!file || this.importing()) return;
    this.importing.set(true);
    this.importError.set(null);
    this.api.importOpeningEntry(file, false, this.date()).subscribe({
      next: (summary) => {
        this.importing.set(false);
        this.importOpen.set(false);
        if (summary.entry) {
          this.entry.set(summary.entry);
          this.apply({ entry: summary.entry, startDate: this.startDate() });
        }
        this.toast.success(`Se cargaron ${summary.valid} líneas en el borrador. Revísalo y contabilízalo.`);
      },
      error: (err: unknown) => {
        this.importing.set(false);
        this.importError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected back() {
    this.importStep.set(1);
  }

  protected money = money;
}
