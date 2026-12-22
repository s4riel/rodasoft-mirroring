import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  BannerItem,
  BranchWebItem,
  ContactMessageItem,
  NewsItem,
  SaveBannerInput,
  SaveBranchWebInput,
  SaveNewsInput,
} from '@rodasoft/domain';
import type { Observable } from 'rxjs';

const BASE = '/api/v1/web-content';

/** Public address of an uploaded image; the API picks the company from the host, so it works in an `<img>`. */
export const contentImageUrl = (file: string): string => `/api/v1/store/content/images/${file}`;

/** Calls of the website content editor (HU-TIE-04). The API checks `store.content.manage` on each one. */
@Injectable({ providedIn: 'root' })
export class WebContentApi {
  private readonly http = inject(HttpClient);

  upload(file: File): Observable<{ file: string }> {
    const form = new FormData();
    form.append('file', file);
    return this.http.post<{ file: string }>(`${BASE}/images`, form);
  }

  banners(): Observable<BannerItem[]> {
    return this.http.get<BannerItem[]>(`${BASE}/banners`);
  }
  saveBanner(id: string | null, body: SaveBannerInput): Observable<BannerItem> {
    return id
      ? this.http.patch<BannerItem>(`${BASE}/banners/${id}`, body)
      : this.http.post<BannerItem>(`${BASE}/banners`, body);
  }
  deleteBanner(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/banners/${id}`);
  }

  news(): Observable<NewsItem[]> {
    return this.http.get<NewsItem[]>(`${BASE}/news`);
  }
  saveNews(id: string | null, body: SaveNewsInput): Observable<NewsItem> {
    return id
      ? this.http.patch<NewsItem>(`${BASE}/news/${id}`, body)
      : this.http.post<NewsItem>(`${BASE}/news`, body);
  }
  deleteNews(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/news/${id}`);
  }

  branches(): Observable<BranchWebItem[]> {
    return this.http.get<BranchWebItem[]>(`${BASE}/branches`);
  }
  saveBranch(id: string, body: SaveBranchWebInput): Observable<BranchWebItem> {
    return this.http.put<BranchWebItem>(`${BASE}/branches/${id}`, body);
  }

  messages(): Observable<ContactMessageItem[]> {
    return this.http.get<ContactMessageItem[]>(`${BASE}/messages`);
  }
}
