import { provideZonelessChangeDetection, RESPONSE_INIT } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { StoreProductCard, StoreProductPage } from '@rodasoft/domain';
import { of, throwError } from 'rxjs';
import { CartActions } from '../../core/cart-actions.service';
import { SeoService, SITE_URL } from '../../core/seo.service';
import { SiteContentApi } from '../../data-access/site-content.api';
import { StoreApiClient } from '../../data-access/store-api.client';
import { breadcrumbJsonLd, productJsonLd, productSeo } from './product-seo';
import { ProductPage } from './product.page';

const card = (code: string, quantity = 4): StoreProductCard => ({
  id: code,
  slug: code.toLowerCase(),
  code,
  name: `Rodamiento ${code}`,
  brand: { slug: 'skf', name: 'SKF' },
  category: { slug: 'rigidos', name: 'Rígidos' },
  country: { code: 'SE', name: 'Suecia' },
  price: '85.00',
  photo: null,
  stock: { quantity, level: quantity ? 'low' : 'out' },
  featured: false,
  dimensions: { d: 25, D: 52, B: 15 },
});

const product = (changes: Partial<StoreProductPage> = {}): StoreProductPage => ({
  ...card('6205-2RS'),
  sku: 'RL-000001',
  seoTitle: null,
  seoDescription: null,
  sectors: [],
  unit: 'UN',
  photos: [],
  categoryPath: [{ slug: 'rodamientos', name: 'Rodamientos' }, { slug: 'rigidos', name: 'Rígidos' }],
  specs: [{ label: 'Protección / sello', value: '2RS' }],
  weight: '0.13',
  branches: [{ branchId: 'b1', name: 'Casa matriz', city: 'Cochabamba', quantity: 4, level: 'low' }],
  datasheet: null,
  equivalents: [{ product: card('6205-NSK'), kind: 'substitute', differences: [{ label: 'Marca', source: 'SKF', other: 'NSK' }] }],
  related: [],
  ...changes,
});

describe('ProductPage', () => {
  const api = { product: jest.fn(), photoUrl: (f: string) => `/photo/${f}`, datasheetUrl: (f: string) => `/sheet/${f}` };
  const content = { branches: () => of([{ whatsapp: '59170000000' }]) };
  const seo = { set: jest.fn(), setJsonLd: jest.fn(), clearJsonLd: jest.fn() };
  const cart = { add: jest.fn() };
  const response: { status?: number } = {};

  async function render(): Promise<{ fixture: ComponentFixture<ProductPage>; el: HTMLElement; text: () => string }> {
    TestBed.configureTestingModule({
      imports: [ProductPage],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: StoreApiClient, useValue: api },
        { provide: SiteContentApi, useValue: content },
        { provide: SeoService, useValue: seo },
        { provide: CartActions, useValue: cart },
        { provide: SITE_URL, useValue: 'https://shop.test' },
        { provide: RESPONSE_INIT, useValue: response },
      ],
    });
    const fixture = TestBed.createComponent(ProductPage);
    fixture.componentRef.setInput('slug', '6205-2rs');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, text: () => el.textContent ?? '' };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    delete response.status;
    api.product.mockReturnValue(of(product()));
  });

  const button = (el: HTMLElement, text: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(text));

  it('shows the product data, the breadcrumb, the placeholder and the alternatives', async () => {
    const { el, text } = await render();
    for (const expected of ['Rodamiento 6205-2RS', 'RL-000001', 'SKF', 'Suecia', 'Bs 85,00', 'Foto próximamente', 'Casa matriz', 'Sustituto', 'SKF → NSK', '0,13 kg']) {
      expect(text()).toContain(expected);
    }
    expect(el.querySelector('rs-bearing-diagram')?.textContent).toContain('B 15');
    expect(el.querySelector('rs-breadcrumb')?.textContent).toContain('Rodamientos');
    expect(el.querySelector('a[href^="/sheet/"]')).toBeNull();
  });

  it('adds the chosen quantity, never above the visible stock', async () => {
    const { fixture, el } = await render();
    const input = el.querySelector<HTMLInputElement>('rs-qty-stepper input') as HTMLInputElement;
    input.value = '9';
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    button(el, 'Agregar al carrito')?.click();
    expect(cart.add).toHaveBeenCalledWith(expect.objectContaining({ code: '6205-2RS' }), 4);
  });

  it('writes to the branch number with the product prefilled', async () => {
    const { el } = await render();
    const link = el.querySelector<HTMLAnchorElement>('a[href^="https://wa.me/"]') as HTMLAnchorElement;
    expect(link.href).toContain('59170000000');
    expect(decodeURIComponent(link.href)).toContain('Rodamiento 6205-2RS (código 6205-2RS)');
    expect(decodeURIComponent(link.href)).toContain('https://shop.test/p/6205-2rs');
  });

  it('cannot add a sold out product: offers WhatsApp and the equivalents', async () => {
    api.product.mockReturnValue(of(product({ stock: { quantity: 0, level: 'out' } })));
    const { el, text } = await render();
    expect(button(el, 'Agregar al carrito')).toBeUndefined();
    expect(el.querySelector('rs-qty-stepper')).toBeNull();
    expect(button(el, 'Ver equivalentes')).toBeDefined();
    expect(text()).toContain('Consultar por WhatsApp');
  });

  it('offers the datasheet only when there is one', async () => {
    api.product.mockReturnValue(of(product({ datasheet: '6205_v1.pdf' })));
    const { el } = await render();
    expect(el.querySelector('a[href="/sheet/6205_v1.pdf"]')?.textContent).toContain('Descargar ficha técnica');
  });

  it('sets the SEO and both JSON-LD blocks', async () => {
    await render();
    expect(seo.set).toHaveBeenLastCalledWith(expect.objectContaining({ path: '/p/6205-2rs', type: 'product' }));
    expect(seo.setJsonLd).toHaveBeenCalledWith('product', expect.objectContaining({ '@type': 'Product' }));
    expect(seo.setJsonLd).toHaveBeenCalledWith('breadcrumb', expect.objectContaining({ '@type': 'BreadcrumbList' }));
  });

  it('answers a real 404 for an unknown slug', async () => {
    api.product.mockReturnValue(throwError(() => ({ status: 404 })));
    const { el, text } = await render();
    expect(response.status).toBe(404);
    expect(el.querySelector('rs-store-state')).not.toBeNull();
    expect(text()).toContain('No encontramos este producto');
    expect(seo.setJsonLd).not.toHaveBeenCalled();
  });

  it('shows a retry, not a 404, when the store does not answer', async () => {
    api.product.mockReturnValue(throwError(() => ({ status: 500 })));
    const { text } = await render();
    expect(response.status).toBeUndefined();
    expect(text()).toContain('Reintentar');
  });
});

describe('product SEO', () => {
  it('prefers the product SEO fields and falls back to its data', () => {
    expect(productSeo(product(), null)).toMatchObject({
      title: 'Rodamiento 6205-2RS · SKF · Rodalaser',
      description: 'Rodamiento 6205-2RS (6205-2RS) de SKF. Medidas 25 × 52 × 15 mm. Bs 85,00, con stock en Cochabamba.',
    });
    expect(productSeo(product({ seoTitle: 'Título', seoDescription: 'Texto' }), 'https://x/a.jpg')).toMatchObject({ title: 'Título', description: 'Texto', image: 'https://x/a.jpg' });
  });

  it('states price in BOB and availability', () => {
    expect(productJsonLd(product(), 'https://shop.test', [])).toMatchObject({
      sku: 'RL-000001',
      mpn: '6205-2RS',
      offers: { price: '85.00', priceCurrency: 'BOB', availability: 'https://schema.org/InStock' },
    });
    const out = productJsonLd(product({ stock: { quantity: 0, level: 'out' } }), 'https://shop.test', []);
    expect(out.offers.availability).toBe('https://schema.org/OutOfStock');
  });

  it('numbers the breadcrumb from the home to the product', () => {
    const list = breadcrumbJsonLd(product(), 'https://shop.test').itemListElement;
    expect(list.map((i) => i.position)).toEqual([1, 2, 3, 4, 5]);
    expect(list.at(-1)).toMatchObject({ name: 'Rodamiento 6205-2RS', item: 'https://shop.test/p/6205-2rs' });
  });
});
