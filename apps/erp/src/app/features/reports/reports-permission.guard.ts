import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { canSeeReportsArea, REPORTS_AREAS, type ReportsArea } from './reports-tabs';

/**
 * Guard of a reports area. Once the context is loaded, a user without the area's permission goes back home with a message. Before the
 * context loads the guard lets the route through: the API checks the permission on every request, so this is only a shortcut.
 */
export function requiresReportsArea(area: ReportsArea): CanActivateFn {
  return () => {
    const context = inject(ContextStore);
    if (!context.context()) return true;
    if (canSeeReportsArea(area, (p) => context.permissions().has(p))) return true;
    inject(ToastService).warning('No tienes permiso para acceder a esta sección de Reportes.');
    return inject(Router).createUrlTree(['/']);
  };
}

/**
 * `/reports` opens the first area the user may see, or home when there is none. A guard and not a `redirectTo`: Angular resolves redirects
 * before the guards of the parent route, so on a full page load (F5, a bookmark) the context is not there yet and a redirect would always
 * pick Ventas, which someone with only Finanzas is then refused. A child guard runs after the shell's, with the context loaded.
 */
export const reportsHomeGuard: CanActivateFn = () => {
  const context = inject(ContextStore);
  if (!context.context()) return inject(Router).createUrlTree([`/reports/${REPORTS_AREAS[0].path}`]);
  const first = REPORTS_AREAS.find((area) => canSeeReportsArea(area, (p) => context.permissions().has(p)));
  return inject(Router).createUrlTree([first ? `/reports/${first.path}` : '/']);
};
