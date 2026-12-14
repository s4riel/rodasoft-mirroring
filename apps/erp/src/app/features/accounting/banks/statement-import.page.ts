import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { BANK_STATEMENT_FILE_MAX_BYTES, DEFAULT_STATEMENT_TEMPLATE, STATEMENT_DATE_FORMAT_LABELS, type BankAccountRow, type StatementAmountMode, type StatementDateFormat, type StatementPreview, type StatementTemplate } from '@rodasoft/domain';
import {
  ButtonComponent,
  CheckboxComponent,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  FileDropzoneComponent,
  FileItemComponent,
  IconComponent,
  InputDirective,
  KpiCardComponent,
  MoneyInputComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, formatDay, periodLabel } from '../accounting-format';
import { BanksApi } from './banks-api.service';
import { money } from './banks-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const ROW_ERRORS: Record<string, string> = {
  DATE_INVALID: 'La fecha no se entiende con el formato elegido.',
  AMOUNT_INVALID: 'El importe no es un número válido.',
  DESCRIPTION_REQUIRED: 'Falta la descripción.',
  BALANCE_INVALID: 'El saldo no es un número válido.',
};

const LINE_COLUMNS: DocTableColumn[] = [
  { key: 'row', label: 'Fila', type: 'number', width: 'var(--size-filter)' },
  { key: 'date', label: 'Fecha', width: 'var(--size-filter)' },
  { key: 'description', label: 'Descripción' },
  { key: 'reference', label: 'Referencia', width: 'var(--size-filter)' },
  { key: 'amount', label: 'Importe', type: 'number', width: 'var(--size-filter)' },
  { key: 'note', label: 'Estado', width: 'var(--size-filter)' },
];

const ERROR_COLUMNS: DocTableColumn[] = [
  { key: 'row', label: 'Fila', type: 'number', width: 'var(--size-filter)' },
  { key: 'problem', label: 'Problema' },
];

const ACCEPTED = ['.csv', '.xlsx'];

/**
 * CN-18 · Importar extracto (HU-CON-17): the user picks the account and the file (CSV or Excel), maps the columns once (the mapping is remembered per account),
 * reviews every line (lines already imported are skipped, rows with errors are listed) and checks opening + lines against the closing balance before importing.
 */
@Component({
  selector: 'rs-statement-import-page',
  imports: [
    ButtonComponent,
    CheckboxComponent,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FileDropzoneComponent,
    FileItemComponent,
    FormsModule,
    IconComponent,
    InputDirective,
    KpiCardComponent,
    MoneyInputComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './statement-import.page.html',
  styleUrl: './banks.scss',
})
export class StatementImportPage {
  private readonly api = inject(BanksApi);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Bancos', link: '/accounting/banks' }, { label: 'Importar extracto' }];
  protected readonly lineColumns = LINE_COLUMNS;
  protected readonly errorColumns = ERROR_COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);
  protected readonly dateFormats: SelectOption<StatementDateFormat>[] = (Object.keys(STATEMENT_DATE_FORMAT_LABELS) as StatementDateFormat[]).map((value) => ({ value, label: STATEMENT_DATE_FORMAT_LABELS[value] }));
  protected readonly amountModes: SelectOption<StatementAmountMode>[] = [
    { value: 'SIGNED', label: 'Una columna con signo' },
    { value: 'DEBIT_CREDIT', label: 'Columnas de débito y crédito' },
  ];
  protected readonly accept = ACCEPTED.join(',');
  protected readonly money = money;
  protected readonly periodLabel = periodLabel;

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly accounts = signal<readonly BankAccountRow[]>([]);
  protected readonly accountId = signal<string | null>(null);
  protected readonly file = signal<File | null>(null);
  protected readonly fileError = signal<string | null>(null);
  protected readonly template = signal<StatementTemplate>({ ...DEFAULT_STATEMENT_TEMPLATE });
  protected readonly remember = signal(true);
  protected readonly preview = signal<StatementPreview | null>(null);
  protected readonly opening = signal<string | null>(null);
  protected readonly closing = signal<string | null>(null);
  protected readonly confirmUnbalanced = signal(false);
  protected readonly reviewing = signal(false);
  protected readonly importing = signal(false);
  protected readonly importError = signal<string | null>(null);

  protected readonly accountOptions = computed<SelectOption<string>[]>(() => this.accounts().filter((a) => a.status === 'ACTIVE').map((a) => ({ value: a.id, label: `${a.name} · ${a.bankName} (${a.currency})` })));
  protected readonly sampleRows = computed(() => (this.preview()?.sample ?? []).slice(0, 6));
  protected readonly lineRows = computed<DocTableRow[]>(() =>
    (this.preview()?.lines ?? []).slice(0, 200).map((line) => ({
      id: `${line.row}`,
      label: `Fila ${line.row}`,
      cells: { row: `${line.row}`, date: formatDay(line.date), description: line.description, reference: line.reference ?? '', amount: money(line.amount), note: line.duplicate ? 'Ya importada' : 'Nueva' },
    })),
  );
  protected readonly errorRows = computed<DocTableRow[]>(() =>
    (this.preview()?.errors ?? []).slice(0, 100).map((error) => ({ id: `${error.row}-${error.code}`, label: `Fila ${error.row}`, cells: { row: `${error.row}`, problem: ROW_ERRORS[error.code] ?? error.code } })),
  );
  protected readonly hiddenLines = computed(() => Math.max(0, (this.preview()?.lines.length ?? 0) - 200));
  protected readonly unbalanced = computed(() => {
    const check = this.preview()?.balanceCheck;
    return !!check && !check.ok;
  });
  protected readonly canImport = computed(() => {
    const preview = this.preview();
    if (!preview || !this.file() || !this.accountId()) return false;
    if (preview.newCount === 0 || preview.errors.length > 0) return false;
    if (!this.opening() || !this.closing()) return false;
    return !this.unbalanced() || this.confirmUnbalanced();
  });

  constructor() {
    this.api.accounts().subscribe({
      next: (response) => {
        this.accounts.set(response.items);
        this.state.set('ready');
        if (response.items.length === 1) this.pickAccount(response.items[0].id);
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected pickAccount(id: string | null) {
    this.accountId.set(id);
    this.preview.set(null);
    if (!id) return;
    this.api.template(id).subscribe({
      next: (response) => this.template.set(response.template ? { ...response.template } : { ...DEFAULT_STATEMENT_TEMPLATE }),
      error: () => this.template.set({ ...DEFAULT_STATEMENT_TEMPLATE }),
    });
  }

  protected onFiles(files: File[]) {
    const picked = files[0];
    this.importError.set(null);
    this.preview.set(null);
    if (!picked) return;
    const name = picked.name.toLowerCase();
    if (!ACCEPTED.some((ext) => name.endsWith(ext))) {
      this.fileError.set('Solo se aceptan archivos Excel (.xlsx) o CSV.');
      return;
    }
    if (picked.size > BANK_STATEMENT_FILE_MAX_BYTES) {
      this.fileError.set('El archivo supera los 5 MB.');
      return;
    }
    this.fileError.set(null);
    this.file.set(picked);
  }

  protected removeFile() {
    this.file.set(null);
    this.preview.set(null);
  }

  protected patchTemplate(patch: Partial<StatementTemplate>) {
    this.template.update((t) => ({ ...t, ...patch }));
  }

  /** A column number typed in the mapping (1-based); empty means "no column". */
  protected column(value: string): number | null {
    const n = Number.parseInt(value, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  private recheckPending = false;

  protected review() {
    const file = this.file();
    const accountId = this.accountId();
    if (!file || !accountId) return;
    if (this.reviewing()) {
      this.recheckPending = true;
      return;
    }
    this.reviewing.set(true);
    this.importError.set(null);
    this.api.previewStatement(file, { bankAccountId: accountId, template: this.template(), openingBalance: this.preview()?.openingLocked ? null : this.opening(), closingBalance: this.closing() }).subscribe({
      next: (preview) => {
        this.reviewing.set(false);
        this.preview.set(preview);
        // a balance typed while this review ran was not sent with it: review again with what is on screen now
        if (this.recheckPending) {
          this.recheckPending = false;
          this.review();
          return;
        }
        this.opening.set(preview.openingBalance);
        if (!this.closing()) this.closing.set(preview.closingBalance);
        this.confirmUnbalanced.set(false);
      },
      error: (err: unknown) => {
        this.recheckPending = false;
        this.reviewing.set(false);
        this.importError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  /** Re-checks the balances after the user types the opening or the closing. */
  protected recheck() {
    if (this.preview()) this.review();
  }

  protected importStatement() {
    const file = this.file();
    const accountId = this.accountId();
    if (!file || !accountId || !this.canImport() || this.importing()) return;
    this.importing.set(true);
    this.importError.set(null);
    this.api.importStatement(file, { bankAccountId: accountId, template: this.template(), openingBalance: this.opening(), closingBalance: this.closing(), confirmUnbalanced: this.confirmUnbalanced() }).subscribe({
      next: (statement) => {
        if (this.remember()) this.api.saveTemplate(accountId, this.template()).subscribe({ error: () => undefined });
        this.importing.set(false);
        this.toast.success(`Se importó el extracto de ${periodLabel(statement.period)} con ${statement.lineCount} líneas.`);
        void this.router.navigate(['/accounting/bank-statements'], { queryParams: { bankAccountId: accountId } });
      },
      error: (err: unknown) => {
        this.importing.set(false);
        this.importError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
