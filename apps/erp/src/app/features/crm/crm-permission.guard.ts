import { inject } from '@angular/core';
import { CanActivateFn, RedirectFunction, Router } from '@angular/router';
import type { Permission } from '@rodasoft/domain';
import { ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { canSeeCrmTab, CRM_TABS, type CrmTab } from './crm-tabs';

/**
 * Guard of a CRM tab. Once the context is loaded, a user without any of the tab's permissions goes back home with a message that says why.
 * Before the context loads the guard lets the route through: the screens call the API, which checks the permission on every request
 * (@RequirePermissions), so the UI guard is only a shortcut.
 */
export function requiresCrmTab(tab: CrmTab): CanActivateFn {
  return () => {
    const context = inject(ContextStore);
    if (!context.context()) return true;
    if (canSeeCrmTab(tab, (p) => context.permissions().has(p))) return true;
    inject(ToastService).warning('No tienes permiso para acceder a esta sección del CRM.');
    return inject(Router).createUrlTree(['/']);
  };
}

/** Guard of a screen inside a tab that needs one more permission (the forms that create or edit). Same shortcut as the tab guard. */
export function requiresCrmPermission(permission: Permission, message: string, fallback: string): CanActivateFn {
  return () => {
    const context = inject(ContextStore);
    if (!context.context()) return true;
    if (context.permissions().has(permission)) return true;
    inject(ToastService).warning(message);
    return inject(Router).createUrlTree([fallback]);
  };
}

/** `/crm` opens the first tab the user may see, or home when there is none. */
export const crmHomeRedirect: RedirectFunction = () => {
  const context = inject(ContextStore);
  if (!context.context()) return `/crm/${CRM_TABS[0].path}`;
  const first = CRM_TABS.find((tab) => canSeeCrmTab(tab, (p) => context.permissions().has(p)));
  return first ? `/crm/${first.path}` : '/';
};
