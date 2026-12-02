import { ChangeDetectionStrategy, Component, computed, effect, inject, model, output, signal, untracked } from '@angular/core';
import { ACCOUNT_MAPPING_ROLES, type ChartImportSummary } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  FileDropzoneComponent,
  FileItemComponent,
  IconComponent,
  KpiCardComponent,
  ModalComponent,
  NoteComponent,
  ToastService,
} from '@rodasoft/ui';
import type { Observable } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, importErrorText, importFieldLabel } from '../accounting-format';

type Step = 'upload' | 'review';

const MAX_BYTES = 5 * 1024 * 1024;
/** Errors listed on screen; the file has them all, the screen is not a report. */
const MAX_ERROR_ROWS = 50;

const COLUMNS: readonly DocTableColumn[] = [
  { key: 'row', label: 'Fila', type: 'number', width: 'var(--space-16)' },
  { key: 'field', label: 'Columna', width: 'var(--size-card-sm)' },
  { key: 'message', label: 'Observación' },
];

const ROLE_LABELS = new Map(ACCOUNT_MAPPING_ROLES.map((role) => [role.role, role.label]));

/**
 * CN-04 · Import the chart of accounts from Excel (HU-CON-07). Step 1 takes the file (and offers the template); step 2 shows the dry-run
 * summary before anything is written; confirming replaces the whole chart in one transaction. Mappings whose account is not in the new
 * chart are cleared and listed. The import is closed once an entry has been posted.
 */
@Component({
  selector: 'rs-import-accounts-dialog',
  imports: [ButtonComponent, DocTableComponent, FileDropzoneComponent, FileItemComponent, IconComponent, KpiCardComponent, ModalComponent, NoteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import-accounts.dialog.html',
  styleUrl: './import-accounts.dialog.scss',
})
export class ImportAccountsDialog {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);

  readonly open = model(false);
  /** Emits after a successful import, so the tree reloads. */
  readonly imported = output<ChartImportSummary>();

  protected readonly columns = COLUMNS;
  protected readonly step = signal<Step>('upload');
  protected readonly file = signal<File | null>(null);
  protected readonly fileError = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly committing = signal(false);
  protected readonly downloading = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly summary = signal<ChartImportSummary | null>(null);

  protected readonly busy = computed(() => this.loading() || this.committing());
  protected readonly canConfirm = computed(() => {
    const summary = this.summary();
    return !!summary && !summary.locked && summary.errors.length === 0 && summary.valid > 0;
  });
  protected readonly errorRows = computed<DocTableRow[]>(() =>
    (this.summary()?.errors ?? []).slice(0, MAX_ERROR_ROWS).map((error, index) => ({
      id: `${error.row}-${error.field}-${index}`,
      cells: { row: error.row, field: importFieldLabel(error.field), message: importErrorText(error.code) },
    })),
  );
  protected readonly hiddenErrors = computed(() => Math.max(0, (this.summary()?.errors.length ?? 0) - MAX_ERROR_ROWS));
  protected readonly clearedRoles = computed(() => (this.summary()?.clearedMappings ?? []).map((role) => ROLE_LABELS.get(role) ?? role).join(', '));

  constructor() {
    // opening starts again from step 1
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.step.set('upload');
        this.file.set(null);
        this.fileError.set(null);
        this.submitError.set(null);
        this.summary.set(null);
        this.loading.set(false);
        this.committing.set(false);
      });
    });
  }

  protected fileDetail(file: File): string {
    return `${(file.size / 1024).toFixed(file.size < 10 * 1024 ? 1 : 0)} KB`;
  }

  protected onFiles(files: File[]) {
    const picked = files[0];
    this.submitError.set(null);
    if (!picked) return;
    if (!picked.name.toLowerCase().endsWith('.xlsx')) {
      this.fileError.set('Solo se aceptan archivos Excel (.xlsx).');
      return;
    }
    if (picked.size > MAX_BYTES) {
      this.fileError.set('El archivo supera el límite de 5 MB.');
      return;
    }
    this.fileError.set(null);
    this.file.set(picked);
  }

  protected removeFile() {
    this.file.set(null);
    this.fileError.set(null);
  }

  protected downloadTemplate() {
    this.download(this.api.importTemplate(), 'plantilla-plan-de-cuentas.xlsx', 'No pudimos descargar la plantilla.');
  }

  protected review() {
    const file = this.file();
    if (!file || this.busy()) return;
    this.loading.set(true);
    this.submitError.set(null);
    this.api.importAccounts(file, true).subscribe({
      next: (summary) => {
        this.loading.set(false);
        this.summary.set(summary);
        this.step.set('review');
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.submitError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected back() {
    if (this.committing()) return;
    this.step.set('upload');
    this.submitError.set(null);
  }

  protected confirm() {
    const file = this.file();
    if (!file || this.busy() || !this.canConfirm()) return;
    this.committing.set(true);
    this.submitError.set(null);
    this.api.importAccounts(file, false).subscribe({
      next: (result) => {
        this.committing.set(false);
        this.toast.success(`Plan de cuentas importado: ${result.created} ${result.created === 1 ? 'cuenta' : 'cuentas'}.`);
        this.open.set(false);
        this.imported.emit(result);
      },
      error: (err: unknown) => {
        this.committing.set(false);
        this.submitError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected cancel() {
    if (!this.busy()) this.open.set(false);
  }

  private download(source: Observable<Blob>, name: string, failure: string) {
    if (this.downloading()) return;
    this.downloading.set(true);
    source.subscribe({
      next: (blob) => {
        this.downloading.set(false);
        saveBlob(blob, name);
      },
      error: () => {
        this.downloading.set(false);
        this.toast.danger(failure);
      },
    });
  }
}
