import { inject, Injectable, signal } from '@angular/core';
import { SettingsApi } from '../settings-api.service';

/** HU-BC-14 · How many people wait for approval: the badge of the Usuarios tab and the Resumen row. */
@Injectable({ providedIn: 'root' })
export class PendingRequestsStore {
  private readonly api = inject(SettingsApi);

  readonly count = signal(0);

  /** Asks the server again; a failure (no permission, offline) just leaves the last count. */
  refresh(): void {
    this.api.pendingUsersCount().subscribe({ next: ({ count }) => this.count.set(count), error: () => undefined });
  }
}
