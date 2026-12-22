import { TestBed } from '@angular/core/testing';
import { SeoService, serializeJsonLd, SITE_URL } from './seo.service';

describe('SeoService', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [{ provide: SITE_URL, useValue: 'https://example.test/' }] }));

  it('sets title, description, canonical and Open Graph', () => {
    TestBed.inject(SeoService).set({ title: 'Productos · Rodalaser', description: 'Catálogo', path: '/productos' });
    expect(document.title).toBe('Productos · Rodalaser');
    expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('Catálogo');
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://example.test/productos');
    expect(document.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe('https://example.test/productos');
    expect(document.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe('Productos · Rodalaser');
  });

  it('uses the origin as canonical of the home and keeps a single canonical link', () => {
    const seo = TestBed.inject(SeoService);
    seo.set({ title: 'A', description: 'a', path: '/x' });
    seo.set({ title: 'B', description: 'b', path: '/' });
    expect(document.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://example.test/');
  });

  it('replaces and clears a JSON-LD block', () => {
    const seo = TestBed.inject(SeoService);
    seo.setJsonLd('org', { '@type': 'Organization', name: 'A' });
    seo.setJsonLd('org', { '@type': 'Organization', name: 'B' });
    const scripts = document.querySelectorAll('script[data-rs="org"]');
    expect(scripts).toHaveLength(1);
    expect(JSON.parse(scripts[0].textContent ?? '').name).toBe('B');
    seo.clearJsonLd('org');
    expect(document.querySelectorAll('script[data-rs="org"]')).toHaveLength(0);
  });

  it('escapes < so a value cannot close the script tag', () => {
    expect(serializeJsonLd({ name: '</script><b>' })).not.toContain('<');
  });
});
