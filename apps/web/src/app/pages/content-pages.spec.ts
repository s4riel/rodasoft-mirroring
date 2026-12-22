import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { RESPONSE_INIT, type Type } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { PublicBranch } from '@rodasoft/domain';
import { AboutPage } from './about/about.page';
import { branchJsonLd, directionsUrl } from './contact/branch-seo';
import { ContactPage } from './contact/contact.page';
import { NewsArticlePage } from './news/news-article.page';
import { NewsPage } from './news/news.page';
import { PoliciesPage } from './policies/policies.page';

const branch = (over: Partial<PublicBranch> = {}): PublicBranch => ({
  id: 'b0',
  code: 0,
  name: 'Huayna Kapac',
  city: 'Cochabamba',
  address: null,
  phone: null,
  whatsapp: null,
  openingHours: null,
  latitude: null,
  longitude: null,
  ...over,
});
const LOCATED = branch({
  address: 'Av. Prueba 1',
  latitude: -17.4,
  longitude: -66.15,
  whatsapp: '59171111111',
});

const response: ResponseInit = {};
beforeEach(() => {
  delete response.status;
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      { provide: RESPONSE_INIT, useValue: response },
    ],
  });
});
afterEach(() =>
  document.head.querySelectorAll('script[type="application/ld+json"]').forEach((s) => s.remove()),
);

const http = () => TestBed.inject(HttpTestingController);
const request = (path: string) => http().expectOne((r) => r.url.endsWith(`/api/v1/store/${path}`));

async function create<T>(component: Type<T>, inputs: Record<string, unknown> = {}) {
  const fixture = TestBed.createComponent(component);
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  return fixture;
}
async function settle(fixture: ComponentFixture<unknown>) {
  await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
  return (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ') ?? '';
}

describe('branch data', () => {
  it('leaves what is unknown out of the JSON-LD and offers no directions', () => {
    const data = branchJsonLd(branch(), 'Rodalaser', 'https://x.test');
    expect(data).toMatchObject({
      '@type': 'LocalBusiness',
      address: { addressLocality: 'Cochabamba', addressCountry: 'BO' },
    });
    expect(data).not.toHaveProperty('geo');
    expect(data).not.toHaveProperty('telephone');
    expect(directionsUrl(branch())).toBeNull();
  });

  it('points directions at the coordinates, or at the address without them', () => {
    expect(directionsUrl(LOCATED)).toContain('destination=-17.4%2C-66.15');
    expect(directionsUrl(branch({ address: 'Av. Prueba 1' }))).toContain(
      encodeURIComponent('Av. Prueba 1, Cochabamba, Bolivia'),
    );
  });
});

describe('ContactPage (HU-WEB-14, HU-WEB-15)', () => {
  it('lists the branches, adds their JSON-LD and uses the branch WhatsApp', async () => {
    const fixture = await create(ContactPage);
    request('content/branches').flush([LOCATED, branch({ id: 'b1', code: 1, name: 'Sacaba' })]);
    const content = await settle(fixture);
    expect(content).toContain('Huayna Kapac');
    expect(content).toContain('Por confirmar');
    expect(document.head.querySelectorAll('script[data-rs^="branch-"]')).toHaveLength(2);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('a.whatsapp')?.getAttribute('href')).toContain('wa.me/59171111111');
    expect(el.querySelectorAll('a[aria-label^="Cómo llegar"]')).toHaveLength(1);
    expect(el.querySelectorAll('button[aria-label$="en el croquis"]')).toHaveLength(1);
    fixture.destroy();
    expect(document.head.querySelectorAll('script[data-rs^="branch-"]')).toHaveLength(0);
  });

  it('validates the form, then sends it and confirms', async () => {
    const fixture = await create(ContactPage);
    request('content/branches').flush([]);
    const el = fixture.nativeElement as HTMLElement;
    const fill = (id: string, value: string) => {
      const input = el.querySelector(`#${id}`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    const send = () => (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();

    send();
    expect(await settle(fixture)).toContain('Deja un correo o un teléfono para responderte.');
    http().expectNone((r) => r.method === 'POST');

    fill('contact-name', ' Ana ');
    fill('contact-phone', '+591 70000000');
    fill('contact-message', 'Busco un rodamiento 6205.');
    send();
    const post = request('contact');
    expect(post.request.body).toEqual({
      name: 'Ana',
      phone: '+591 70000000',
      message: 'Busco un rodamiento 6205.',
    });
    post.flush({ status: 'received' });
    expect(await settle(fixture)).toContain('Recibimos tu mensaje');
  });

  it('says to wait when the API throttles', async () => {
    const fixture = await create(ContactPage);
    request('content/branches').flush([]);
    const el = fixture.nativeElement as HTMLElement;
    for (const [id, value] of [
      ['contact-name', 'Ana'],
      ['contact-email', 'ana@demo.test'],
      ['contact-message', 'Busco un rodamiento.'],
    ]) {
      const input = el.querySelector(`#${id}`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    (el.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    request('contact').flush({}, { status: 429, statusText: 'Too Many Requests' });
    expect(await settle(fixture)).toContain('Demasiados envíos seguidos');
  });
});

describe('NewsPage and article (HU-WEB-16)', () => {
  const summary = {
    slug: 'llego',
    title: 'Llegó stock',
    summary: 'Resumen',
    imageFile: null,
    hasVideo: true,
    publishedAt: '2026-12-22T15:00:00.000Z',
  };

  it('lists the published posts', async () => {
    const fixture = await create(NewsPage);
    http()
      .expectOne((r) => r.url.endsWith('content/banners'))
      .flush([]);
    request('content/news').flush([summary]);
    const content = await settle(fixture);
    expect(content).toContain('Llegó stock');
    expect(content).toContain('22 de diciembre de 2026');
    expect((fixture.nativeElement as HTMLElement).querySelector('h2 a')?.getAttribute('href')).toBe(
      '/novedades/llego',
    );
  });

  it('shows the article and loads the video only on request', async () => {
    const fixture = await create(NewsArticlePage, { slug: 'llego' });
    request('content/news/llego').flush({
      ...summary,
      body: '## Detalle\nTexto',
      videoUrl: 'https://youtu.be/dQw4w9WgXcQ',
    });
    expect(await settle(fixture)).toContain('Detalle');
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('iframe')).toBeNull();
    (el.querySelector('button.play') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('iframe')?.getAttribute('src')).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1',
    );
  });

  it('answers 404 for a post that does not exist', async () => {
    const fixture = await create(NewsArticlePage, { slug: 'no' });
    request('content/news/no').flush({ code: 'NOT_FOUND' }, { status: 404, statusText: 'Not Found' });
    expect(await settle(fixture)).toContain('No encontramos esta novedad');
    expect(response.status).toBe(404);
  });
});

describe('About and policies (HU-WEB-13, HU-WEB-17)', () => {
  it('tells the story without a video and marks what is not confirmed', async () => {
    const fixture = await create(AboutPage);
    http()
      .expectOne((r) => r.url.endsWith('content/banners'))
      .flush([]);
    request('content/branches').flush([branch()]);
    const content = await settle(fixture);
    expect(content).toContain('Misión');
    expect(content).toContain('Borrador por confirmar');
    expect((fixture.nativeElement as HTMLElement).querySelector('video')).toBeNull();
  });

  it('shows the three policies with their anchors', async () => {
    const fixture = await create(PoliciesPage);
    const el = fixture.nativeElement as HTMLElement;
    expect(Array.from(el.querySelectorAll('section[id]'), (s) => s.id)).toEqual([
      'compras',
      'envios',
      'privacidad',
    ]);
    expect(el.textContent).toContain('Borrador en revisión');
  });
});
