import { inject, Injectable, signal } from '@angular/core';
import { AccountingApi } from '../accounting-api.service';

/** How many automatic entries are waiting ("En espera"): the badge of the tab. The inbox page keeps it up to date after a retry or a dismissal. */
@Injectable({ providedIn: 'root' })
export class PendingCountStore {
  private readonly api = inject(AccountingApi);
  readonly waiting = signal(0);

  refresh(): void {
    this.api.pendingPostings('WAITING').subscribe({
      next: (response) => this.waiting.set(response.waiting),
      // the badge is a courtesy: without it the tab is still there
      error: () => undefined,
    });
  }
}
