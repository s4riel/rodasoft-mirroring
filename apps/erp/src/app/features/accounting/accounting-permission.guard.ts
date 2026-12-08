import { inject } from '@angular/core';
import { CanActivateFn, RedirectFunction, Router } from '@angular/router';
import { ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { ACCOUNTING_TABS, canSeeAccountingTab, type AccountingTab } from './accounting-tabs';

/**
 * Guard of an accounting tab. Once the context is loaded, a user without any of the tab's permissions goes back home with a message.
 * Before the context loads the guard lets the route through: the API checks the permission on every request, so this is only a shortcut.
 */
export function requiresAccountingTab(tab: AccountingTab): CanActivateFn {
  return () => {
    const context = inject(ContextStore);
    if (!context.context()) return true;
    if (canSeeAccountingTab(tab, (p) => context.permissions().has(p))) return true;
    inject(ToastService).warning('No tienes permiso para acceder a esta sección de Contabilidad.');
    return inject(Router).createUrlTree(['/']);
  };
}

/** `/accounting` opens the first tab the user may see, or home when there is none. */
export const accountingHomeRedirect: RedirectFunction = () => {
  const context = inject(ContextStore);
  if (!context.context()) return `/accounting/${ACCOUNTING_TABS[0].path}`;
  const first = ACCOUNTING_TABS.find((tab) => canSeeAccountingTab(tab, (p) => context.permissions().has(p)));
  return first ? `/accounting/${first.path}` : '/';
};
