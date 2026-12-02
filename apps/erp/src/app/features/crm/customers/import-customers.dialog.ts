import { ChangeDetectionStrategy, Component, computed, effect, inject, model, output, signal } from '@angular/core';
import { CUSTOMER_IMPORT_MAX_BYTES, describeCustomerImportIssue, type CustomerImportCommitResponse, type CustomerImportPreviewResponse } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  FileDropzoneComponent,
  FileItemComponent,
  FilterChipComponent,
  IconComponent,
  KpiCardComponent,
  ModalComponent,
  NoteComponent,
  PaginationComponent,
  ToastService,
} from '@rodasoft/ui';
import type { Observable } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { CrmApi } from '../crm-api.service';
import { crmMessage } from '../crm-format';

type Step = 'upload' | 'preview';
type RowFilter = 'all' | 'error';

/** Rows per page of the preview table. */
export const CUSTOMER_IMPORT_PAGE_SIZE = 10;

const COLUMNS: readonly DocTableColumn[] = [
  { key: 'row', label: 'Fila', type: 'number', width: '4.5rem' },
  { key: 'name', label: 'Razón social' },
  { key: 'nit', label: 'NIT', width: '9rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '9rem' },
  { key: 'messages', label: 'Observaciones' },
];

const plural = (n: number) => (n === 1 ? 'cliente' : 'clientes');

/**
 * Import customers from Excel (HU-CRM-12). Step 1 takes the file; step 2 shows every row as valid or with its errors before anything is
 * written. Only the valid rows are imported; the error report lists the rest. The file is sent again on each call.
 */
@Component({
  selector: 'rs-import-customers-dialog',
  imports: [
    ButtonComponent,
    DocTableComponent,
    FileDropzoneComponent,
    FileItemComponent,
    FilterChipComponent,
    IconComponent,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    PaginationComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import-customers.dialog.html',
  styleUrl: './import-customers.dialog.scss',
})
export class ImportCustomersDialog {
  private readonly api = inject(CrmApi);
  private readonly toast = inject(ToastService);

  readonly open = model(false);
  /** Emits after a successful import, so the list reloads. */
  readonly imported = output<CustomerImportCommitResponse>();

  protected readonly columns = COLUMNS;
  protected readonly filters: readonly { key: RowFilter; label: string }[] = [
    { key: 'all', label: 'Todas' },
    { key: 'error', label: 'Con error' },
  ];

  protected readonly step = signal<Step>('upload');
  protected readonly file = signal<File | null>(null);
  protected readonly fileError = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly committing = signal(false);
  protected readonly downloading = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly preview = signal<CustomerImportPreviewResponse | null>(null);
  protected readonly filter = signal<RowFilter>('all');
  protected readonly page = signal(1);

  protected readonly busy = computed(() => this.loading() || this.committing());
  protected readonly summary = computed(() => this.preview()?.summary ?? null);

  private readonly filteredRows = computed(() => {
    const rows = this.preview()?.rows ?? [];
    return this.filter() === 'error' ? rows.filter((row) => row.status === 'error') : [...rows];
  });
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filteredRows().length / CUSTOMER_IMPORT_PAGE_SIZE)));
  protected readonly tableRows = computed<DocTableRow[]>(() => {
    const start = (this.page() - 1) * CUSTOMER_IMPORT_PAGE_SIZE;
    return this.filteredRows()
      .slice(start, start + CUSTOMER_IMPORT_PAGE_SIZE)
      .map((row) => ({
        id: String(row.rowNumber),
        cells: {
          row: row.rowNumber,
          name: row.name || '—',
          nit: row.nit || '—',
          status: row.status === 'error' ? { label: 'Error', status: 'danger' as const, icon: 'alert' as const } : { label: 'Válida', status: 'success' as const },
          messages: row.errors.map(describeCustomerImportIssue).join(' · '),
        },
      }));
  });
  protected readonly rangeLabel = computed(() => {
    const total = this.filteredRows().length;
    if (!total) return '';
    const from = (this.page() - 1) * CUSTOMER_IMPORT_PAGE_SIZE + 1;
    return `Mostrando ${from}–${Math.min(total, from + CUSTOMER_IMPORT_PAGE_SIZE - 1)} de ${total}`;
  });
  protected readonly confirmLabel = computed(() => {
    const valid = this.summary()?.valid ?? 0;
    return `Importar ${valid} ${plural(valid)}`;
  });
  protected readonly unknownColumns = computed(() => this.preview()?.unknownColumns.join(', ') ?? '');

  constructor() {
    // opening starts again from step 1
    effect(() => {
      if (!this.open()) return;
      this.step.set('upload');
      this.file.set(null);
      this.fileError.set(null);
      this.submitError.set(null);
      this.preview.set(null);
      this.filter.set('all');
      this.page.set(1);
      this.loading.set(false);
      this.committing.set(false);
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
    if (picked.size > CUSTOMER_IMPORT_MAX_BYTES) {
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

  protected setFilter(filter: RowFilter) {
    this.filter.set(filter);
    this.page.set(1);
  }

  protected downloadTemplate() {
    this.download(this.api.importTemplate(), 'plantilla-clientes.xlsx', 'No pudimos descargar la plantilla.');
  }

  protected downloadErrors() {
    const file = this.file();
    if (file) this.download(this.api.importErrorReport(file), 'errores-importacion-clientes.xlsx', 'No pudimos generar el reporte de errores.');
  }

  protected review() {
    const file = this.file();
    if (!file || this.busy()) return;
    this.loading.set(true);
    this.submitError.set(null);
    this.api.importPreview(file).subscribe({
      next: (preview) => {
        this.loading.set(false);
        this.preview.set(preview);
        this.filter.set('all');
        this.page.set(1);
        this.step.set('preview');
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.submitError.set(this.messageOf(err));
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
    if (!file || this.busy() || !(this.summary()?.valid ?? 0)) return;
    this.committing.set(true);
    this.submitError.set(null);
    this.api.importCommit(file).subscribe({
      next: (result) => {
        this.committing.set(false);
        const failed = result.failed.length;
        this.toast.success(
          `${result.created} ${plural(result.created)} ${result.created === 1 ? 'importado' : 'importados'}${result.skipped + failed > 0 ? ` (${result.skipped + failed} ${result.skipped + failed === 1 ? 'omitido' : 'omitidos'})` : ''}`,
        );
        this.open.set(false);
        this.imported.emit(result);
      },
      error: (err: unknown) => {
        this.committing.set(false);
        this.submitError.set(this.messageOf(err));
      },
    });
  }

  protected cancel() {
    if (!this.busy()) this.open.set(false);
  }

  private messageOf(err: unknown): string {
    const problem = problemOf(err);
    if (problem.code === 'IMPORT_INVALID_TEMPLATE') {
      const missing = (problem.details as { missing?: string[] } | undefined)?.missing;
      if (missing?.length) return `Faltan columnas obligatorias: ${missing.join(', ')}. Descarga la plantilla y vuelve a intentar.`;
    }
    if (problem.code === 'IMPORT_TOO_MANY_ROWS') {
      const max = (problem.details as { max?: number } | undefined)?.max;
      if (max) return `El archivo tiene más de ${max} filas. Divídelo en partes más pequeñas.`;
    }
    return crmMessage(problem);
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
