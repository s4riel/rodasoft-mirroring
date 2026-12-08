import { inject } from '@angular/core';
import { CanActivateFn, RedirectFunction, Router } from '@angular/router';
import { ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';
import { SETTINGS_TABS, canSeeSettingsTab, type SettingsTab } from './settings-tabs';

/**
 * Guard of a Settings tab. Once the context is loaded, a user without any of the tab's permissions goes back home with a message.
 * Before the context loads the guard lets the route through: the API checks the permission on every request, so this is only a shortcut.
 */
export function requiresSettingsTab(tab: SettingsTab): CanActivateFn {
  return () => {
    const context = inject(ContextStore);
    if (!context.context()) return true;
    if (canSeeSettingsTab(tab, (p) => context.permissions().has(p))) return true;
    inject(ToastService).warning('No tienes permiso para acceder a esta sección de Configuración.');
    return inject(Router).createUrlTree(['/']);
  };
}

/** `/settings` opens the first tab the user may see, or home when there is none. */
export const settingsHomeRedirect: RedirectFunction = () => {
  const context = inject(ContextStore);
  if (!context.context()) return `/settings/${SETTINGS_TABS[0].path}`;
  const first = SETTINGS_TABS.find((tab) => canSeeSettingsTab(tab, (p) => context.permissions().has(p)));
  return first ? `/settings/${first.path}` : '/';
};
