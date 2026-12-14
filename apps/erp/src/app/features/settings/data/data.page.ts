import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import type { BackupView, BackupsSummary } from '@rodasoft/domain';
import { ButtonComponent, CanDirective, DataFieldComponent, DocTableCellDirective, DocTableComponent, EmptyStateIllustratedComponent, NoteComponent, PageHeaderComponent, SkeletonComponent, StatusPillComponent, type DocTableColumn, type DocTableRow } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { SettingsApi } from '../settings-api.service';
import { formatInstant, settingsMessage } from '../settings-format';
import { BackupDownloadDialog } from './backup-download.dialog';
import { BACKUP_HEALTH_REASON, BACKUP_STATUS, BACKUP_TRIGGER, formatBytes, timeAgo } from './backups-format';

/** While a backup runs the page asks again every 3 s, for up to 15 minutes. */
export const BACKUP_POLL_MS = 3_000;
export const BACKUP_POLL_LIMIT_MS = 15 * 60_000;

const COLUMNS: DocTableColumn[] = [
  { key: 'date', label: 'Fecha' },
  { key: 'trigger', label: 'Origen' },
  { key: 'size', label: 'Tamaño', type: 'number' },
  { key: 'status', label: 'Estado', type: 'status' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

/**
 * HU-CFG-07 · "Datos" › Respaldos: the last successful backup highlighted (with a warning when it is stale or the last one failed), the
 * "Respaldar ahora" button for the administrator and the list with the download of each successful one.
 */
@Component({
  selector: 'rs-settings-data-page',
  imports: [
    BackupDownloadDialog,
    ButtonComponent,
    CanDirective,
    DataFieldComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    NoteComponent,
    PageHeaderComponent,
    SkeletonComponent,
    StatusPillComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './data.page.html',
  styleUrls: ['../settings-list.scss', './data.page.scss'],
})
export class DataPage {
  private readonly api = inject(SettingsApi);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pollingSince = 0;

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Configuración', link: '/settings' }, { label: 'Datos' }];
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly summary = signal<BackupsSummary | null>(null);
  protected readonly starting = signal(false);
  protected readonly runError = signal('');
  protected readonly downloading = signal<BackupView | null>(null);
  protected readonly downloadOpen = signal(false);

  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = [1, 2, 3, 4];
  protected readonly statusOf = BACKUP_STATUS;
  protected readonly formatInstant = formatInstant;
  protected readonly formatBytes = formatBytes;
  protected readonly timeAgo = timeAgo;

  protected readonly last = computed(() => this.summary()?.lastSucceeded ?? null);
  protected readonly running = computed(() => this.summary()?.running ?? false);
  protected readonly healthReason = computed(() => {
    const health = this.summary()?.health ?? 'OK';
    return BACKUP_HEALTH_REASON[health];
  });
  protected readonly rows = computed<DocTableRow[]>(() =>
    (this.summary()?.items ?? []).map((item) => ({
      id: item.id,
      label: formatInstant(item.startedAt),
      cells: {
        date: formatInstant(item.startedAt),
        trigger: item.trigger === 'MANUAL' && item.requestedBy ? `${BACKUP_TRIGGER[item.trigger]} · ${item.requestedBy}` : BACKUP_TRIGGER[item.trigger],
        size: formatBytes(item.sizeBytes),
        status: { label: BACKUP_STATUS[item.status].label, status: BACKUP_STATUS[item.status].status, ...(item.status === 'FAILED' ? { tooltip: 'El respaldo falló. El detalle está en los registros del servidor.' } : {}) },
      },
    })),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopPolling());
    this.reload();
  }

  protected reload() {
    this.state.set('loading');
    this.api.backups().subscribe({
      next: (summary) => {
        this.apply(summary);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(settingsMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected runNow() {
    if (this.starting() || this.running()) return;
    this.starting.set(true);
    this.runError.set('');
    this.api.runBackup().subscribe({
      next: () => {
        this.starting.set(false);
        this.pollingSince = Date.now();
        this.refresh();
      },
      error: (err: unknown) => {
        this.starting.set(false);
        this.runError.set(settingsMessage(problemOf(err)));
        // "already running" means the list is out of date
        this.refresh();
      },
    });
  }

  protected backupOf(id: string): BackupView | undefined {
    return this.summary()?.items.find((item) => item.id === id);
  }

  protected askDownload(backup: BackupView) {
    this.downloading.set(backup);
    this.downloadOpen.set(true);
  }

  /** Reloads without the skeleton flash. */
  private refresh() {
    this.api.backups().subscribe({
      next: (summary) => this.apply(summary),
      error: () => this.schedulePoll(), // a lost request: ask again while a backup runs
    });
  }

  private apply(summary: BackupsSummary) {
    this.summary.set(summary);
    this.schedulePoll();
  }

  private schedulePoll() {
    this.stopPolling();
    if (!this.running()) return;
    if (!this.pollingSince) this.pollingSince = Date.now();
    if (Date.now() - this.pollingSince >= BACKUP_POLL_LIMIT_MS) return;
    this.timer = setTimeout(() => this.refresh(), BACKUP_POLL_MS);
  }

  private stopPolling() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
