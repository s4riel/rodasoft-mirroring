import { provideHttpClient, withFetch } from '@angular/common/http';
import { ApplicationConfig, LOCALE_ID, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeEsBo from '@angular/common/locales/es-BO';
import { provideClientHydration, withEventReplay, withHttpTransferCacheOptions, withIncrementalHydration } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling } from '@angular/router';
import { routes } from './app.routes';
import { provideRouteSeo } from './core/seo.routes';

registerLocaleData(localeEsBo);

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(routes, withComponentInputBinding(), withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' })),
    provideClientHydration(
      withEventReplay(),
      withIncrementalHydration(),
      // public GETs made during SSR are replayed in the browser; the store sends no credentials
      withHttpTransferCacheOptions({ includePostRequests: false, includeRequestsWithAuthHeaders: false }),
    ),
    provideHttpClient(withFetch()),
    provideRouteSeo(),
    { provide: LOCALE_ID, useValue: 'es-BO' },
  ],
};
