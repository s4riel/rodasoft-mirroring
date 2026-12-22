import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { ToastService } from '@rodasoft/ui';
import { ContextStore } from '../../core/context.store';

/** `store.content.manage` for the content editor. A shortcut of the UI only: the API checks it on every request. */
export const requiresStoreContent: CanActivateFn = () => {
  const context = inject(ContextStore);
  if (!context.context() || context.permissions().has('store.content.manage')) return true;
  inject(ToastService).warning('No tienes permiso para editar el contenido de la web.');
  return inject(Router).createUrlTree(['/']);
};
