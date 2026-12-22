import { HTTP_TRANSFER_CACHE_ORIGIN_MAP } from '@angular/common/http';
import { ApplicationConfig, inject, mergeApplicationConfig, REQUEST } from '@angular/core';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { appConfig } from './app.config';
import { serverRoutes } from './app.routes.server';
import { SITE_URL } from './core/seo.service';
import { STORE_API_URL } from './data-access/store-api.client';

/** Where the server-side render reaches the API (not the browser's address). */
const API_URL = process.env['API_URL'] ?? 'http://localhost:3000/api/v1';

const serverConfig: ApplicationConfig = {
  providers: [
    provideServerRendering(withRoutes(serverRoutes)),
    { provide: STORE_API_URL, useValue: API_URL },
    { provide: SITE_URL, useValue: process.env['SITE_URL'] ?? 'https://rodalaser.com' },
    {
      // the browser asks its own origin for the same path, so the cached response is found under the browser's URL
      provide: HTTP_TRANSFER_CACHE_ORIGIN_MAP,
      useFactory: () => {
        const request = inject(REQUEST, { optional: true });
        return request ? { [new URL(API_URL).origin]: new URL(request.url).origin } : {};
      },
    },
  ],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);
