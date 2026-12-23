import { inject, provideAppInitializer } from '@angular/core';
import { ActivatedRouteSnapshot, NavigationEnd, Router, TitleStrategy } from '@angular/router';
import { filter } from 'rxjs';
import { SeoService } from './seo.service';

export interface RouteSeo {
  description: string;
  noindex?: boolean;
}

export const DEFAULT_DESCRIPTION =
  'Importación y distribución de rodamientos en Bolivia. Catálogo por marca, sector y medida, con stock por sucursal.';

function deepest(route: ActivatedRouteSnapshot): ActivatedRouteSnapshot {
  let current = route;
  while (current.firstChild) current = current.firstChild;
  return current;
}

/** Sends every navigation through `SeoService`: title from the route, description from `data.seo`, canonical from the URL. */
export function provideRouteSeo() {
  return provideAppInitializer(() => {
    const router = inject(Router);
    const seo = inject(SeoService);
    const titles = inject(TitleStrategy);
    router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe((e) => {
      const snapshot = router.routerState.snapshot;
      const data = deepest(snapshot.root).data['seo'] as RouteSeo | undefined;
      seo.set({
        title: titles.buildTitle(snapshot) ?? 'Rodalaser',
        description: data?.description ?? DEFAULT_DESCRIPTION,
        path: e.urlAfterRedirects.split(/[?#]/)[0] || '/',
        noindex: data?.noindex,
      });
    });
  });
}
