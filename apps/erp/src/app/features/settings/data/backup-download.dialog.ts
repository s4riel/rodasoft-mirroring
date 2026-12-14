import { ChangeDetectionStrategy, Component, effect, inject, input, model, signal, untracked } from '@angular/core';
import type { BackupView } from '@rodasoft/domain';
import { ButtonComponent, ModalComponent, NoteComponent } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { SettingsApi } from '../settings-api.service';
import { formatInstant, settingsMessage } from '../settings-format';
import { backupFileName, formatBytes } from './backups-format';

/**
 * HU-CFG-07 · Download of a backup. The file holds the data of every company (and the password hashes), so the dialog says so before it asks
 * the API for the link; the API audits the request. A bucket link is opened as it is; the local driver (development) is fetched with the session.
 */
@Component({
  selector: 'rs-backup-download-dialog',
  imports: [ButtonComponent, ModalComponent, NoteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './backup-download.dialog.html',
  styleUrl: './backup-download.dialog.scss',
})
export class BackupDownloadDialog {
  private readonly api = inject(SettingsApi);

  readonly open = model(false);
  readonly backup = input.required<BackupView | null>();

  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly started = signal(false);

  protected readonly formatInstant = formatInstant;
  protected readonly formatBytes = formatBytes;

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.busy.set(false);
        this.error.set('');
        this.started.set(false);
      });
    });
  }

  protected download() {
    const backup = this.backup();
    if (!backup || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.backupDownload(backup.id).subscribe({
      next: ({ url }) => {
        if (/^https?:\/\//.test(url)) {
          this.finish(() => window.open(url, '_blank', 'noopener'));
          return;
        }
        this.api.backupFile(url).subscribe({
          next: (blob) => this.finish(() => saveBlob(blob, backupFileName(backup.startedAt))),
          error: (err: unknown) => this.fail(err),
        });
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  private finish(save: () => void) {
    save();
    this.busy.set(false);
    this.started.set(true);
  }

  private fail(err: unknown) {
    this.busy.set(false);
    this.error.set(settingsMessage(problemOf(err)));
  }
}
