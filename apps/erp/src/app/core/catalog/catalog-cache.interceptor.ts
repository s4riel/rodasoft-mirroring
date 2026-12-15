import { HttpErrorResponse, HttpEventType, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, shareReplay, tap, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { TenantService } from '../tenant.service';
import { CatalogCache } from './catalog-cache';

/**
 * Serves repeated catalog GETs from memory (see `CatalogCache`). Runs before the auth interceptor: the key carries the
 * company and the user, so another company or session never sees the answer. Writes invalidate what depends on them.
 */
export const catalogCacheInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);
  const cache = inject(CatalogCache);
  const path = req.url.split('?')[0];

  if (req.method !== 'GET') {
    return next(req).pipe(
      tap((event) => {
        if (event.type === HttpEventType.Response) cache.invalidateForWrite(path);
      }),
    );
  }

  const rule = cache.ruleFor(path);
  if (!rule) return next(req);
  const key = `${inject(TenantService).slug}|${inject(AuthService).user()?.id ?? ''}|${req.urlWithParams}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const response$ = next(req).pipe(
    catchError((error: unknown) => {
      if (error instanceof HttpErrorResponse) cache.drop(key);
      return throwError(() => error);
    }),
    shareReplay({ bufferSize: 1, refCount: false }),
  );
  cache.set(key, rule, response$);
  return response$;
};
