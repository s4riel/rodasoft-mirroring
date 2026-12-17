import type { CanDeactivateFn } from '@angular/router';

/** A page that knows whether leaving would lose changes, and asks the user when it would. */
export interface ConfirmsLeave {
  confirmLeave(): boolean | Promise<boolean>;
}

/** Asks the page before leaving it with changes that were not saved. */
export const unsavedChangesGuard: CanDeactivateFn<ConfirmsLeave> = (page) => page.confirmLeave();
