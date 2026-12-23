import { DOCUMENT } from '@angular/common';
import { inject, Injectable, InjectionToken } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

/** Public origin of the site, used for canonical and Open Graph URLs. The server config overrides it from `SITE_URL`. */
export const SITE_URL = new InjectionToken<string>('SITE_URL', { factory: () => 'https://rodalaser.com' });

export interface SeoData {
  title: string;
  description: string;
  /** path of the page, e.g. `/productos`; becomes the canonical URL */
  path: string;
  image?: string;
  type?: 'website' | 'product' | 'article';
  /** keeps the page out of search engines (search results) */
  noindex?: boolean;
}

/** Serializes JSON-LD for a `<script>`: `<` is escaped so a value can never close the tag. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** Title, description, canonical, Open Graph and JSON-LD. Works on the server (the tags end up in the rendered HTML) and in the browser. */
@Injectable({ providedIn: 'root' })
export class SeoService {
  private readonly title = inject(Title);
  private readonly meta = inject(Meta);
  private readonly document = inject(DOCUMENT);
  private readonly siteUrl = inject(SITE_URL).replace(/\/+$/, '');

  set(data: SeoData): void {
    const url = data.path === '/' ? `${this.siteUrl}/` : this.siteUrl + data.path;
    this.title.setTitle(data.title);
    this.meta.updateTag({ name: 'description', content: data.description });
    this.canonical(url);
    if (data.noindex) this.meta.updateTag({ name: 'robots', content: 'noindex' });
    else this.meta.removeTag("name='robots'");
    const og: Record<string, string> = {
      'og:title': data.title,
      'og:description': data.description,
      'og:url': url,
      'og:type': data.type ?? 'website',
      'og:site_name': 'Rodalaser',
      'og:locale': 'es_BO',
    };
    for (const [property, content] of Object.entries(og)) this.meta.updateTag({ property, content });
    if (data.image) {
      this.meta.updateTag({ property: 'og:image', content: data.image });
    } else {
      this.meta.removeTag("property='og:image'");
    }
    this.meta.updateTag({ name: 'twitter:card', content: data.image ? 'summary_large_image' : 'summary' });
  }

  /** Adds or replaces the JSON-LD block `id` in `<head>`. */
  setJsonLd(id: string, data: unknown): void {
    let script = this.document.head.querySelector<HTMLScriptElement>(`script[type="application/ld+json"][data-rs="${id}"]`);
    if (!script) {
      script = this.document.createElement('script');
      script.type = 'application/ld+json';
      script.setAttribute('data-rs', id);
      this.document.head.appendChild(script);
    }
    script.textContent = serializeJsonLd(data);
  }

  clearJsonLd(id: string): void {
    this.document.head.querySelector(`script[type="application/ld+json"][data-rs="${id}"]`)?.remove();
  }

  private canonical(url: string): void {
    let link = this.document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = this.document.createElement('link');
      link.setAttribute('rel', 'canonical');
      this.document.head.appendChild(link);
    }
    link.setAttribute('href', url);
  }
}
