import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  ContactInput,
  PublicBanner,
  PublicBranch,
  PublicNewsPost,
  PublicNewsSummary,
} from '@rodasoft/domain';
import { StoreApiClient, STORE_API_URL } from './store-api.client';

/** Address of an image of the site's content. Same origin as the page, so it works in the server-rendered HTML too. */
export const siteImageUrl = (file: string): string => `/api/v1/store/content/images/${file}`;

/** The public content of the website (HU-WEB-13…17). */
@Injectable({ providedIn: 'root' })
export class SiteContentApi {
  private readonly store = inject(StoreApiClient);
  private readonly http = inject(HttpClient);
  private readonly base = inject(STORE_API_URL).replace(/\/+$/, '');

  branches() {
    return this.store.get<PublicBranch[]>('content/branches');
  }

  banners(placement: 'NEWS' | 'ABOUT') {
    return this.store.get<PublicBanner[]>('content/banners', { placement });
  }

  news() {
    return this.store.get<PublicNewsSummary[]>('content/news');
  }

  post(slug: string) {
    return this.store.get<PublicNewsPost>(`content/news/${encodeURIComponent(slug)}`);
  }

  contact(input: ContactInput) {
    return this.http.post<{ status: 'received' }>(`${this.base}/store/contact`, input);
  }
}
