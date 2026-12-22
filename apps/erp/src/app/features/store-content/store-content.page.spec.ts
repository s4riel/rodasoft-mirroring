import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { BranchWebItem } from '@rodasoft/domain';
import { BannersSection } from './banners.section';
import { BranchesWebSection } from './branches.section';
import { NewsSection } from './news.section';
import { StoreContentPage } from './store-content.page';

const BRANCH: BranchWebItem = {
  branchId: 'b1',
  code: 0,
  name: 'Huayna Kapac',
  city: 'Cochabamba',
  isVisible: true,
  address: null,
  phone: null,
  latitude: null,
  longitude: null,
  whatsapp: null,
  openingHours: null,
};

describe('StoreContentPage (HU-TIE-04)', () => {
  const http = () => TestBed.inject(HttpTestingController);

  beforeEach(() =>
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }),
  );
  afterEach(() => http().verify());

  const create = <T>(component: new () => T) => {
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    return fixture;
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement;
  const fill = (id: string, value: string) => {
    const input = byId(id) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };

  it('opens on the banners and loads only that tab', () => {
    const fixture = create(StoreContentPage);
    http().expectOne('/api/v1/web-content/banners').flush([]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Aún no hay banners');
  });

  it('creates a banner and refuses an unsafe link', () => {
    const fixture = create(BannersSection);
    http().expectOne('/api/v1/web-content/banners').flush([]);
    fixture.detectChanges();
    byId('banner-new').click();
    fixture.detectChanges();
    fill('banner-title', 'Promo');
    fill('banner-link', 'javascript:alert(1)');
    byId('banner-save').click();
    fixture.detectChanges();
    http().expectNone('/api/v1/web-content/banners');

    fill('banner-link', '/productos');
    byId('banner-save').click();
    const request = http().expectOne('/api/v1/web-content/banners');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({
      placement: 'NEWS',
      title: 'Promo',
      linkUrl: '/productos',
      isPublished: false,
      startsAt: null,
    });
    request.flush({});
    http().expectOne('/api/v1/web-content/banners').flush([]);
  });

  it('asks for the required fields of a post and for a YouTube video', () => {
    const fixture = create(NewsSection);
    http().expectOne('/api/v1/web-content/news').flush([]);
    fixture.detectChanges();
    byId('news-new').click();
    fixture.detectChanges();
    fill('news-video', 'https://vimeo.com/1');
    byId('news-save').click();
    fixture.detectChanges();
    expect(document.body.textContent).toContain('Escribe el título.');
    expect(document.body.textContent).toContain('Pega la dirección https:// de un video de YouTube.');
    http().expectNone('/api/v1/web-content/news');
  });

  it('needs both coordinates and saves the branch', () => {
    const fixture = create(BranchesWebSection);
    http().expectOne('/api/v1/web-content/branches').flush([BRANCH]);
    fixture.detectChanges();
    const section = fixture.componentInstance as unknown as { open(branch: BranchWebItem): void };
    section.open(BRANCH);
    fixture.detectChanges();
    fill('web-branch-latitude', '-17.39');
    byId('web-branch-save').click();
    fixture.detectChanges();
    expect(document.body.textContent).toContain('Falta la longitud.');

    fill('web-branch-longitude', '-66.15');
    fill('web-branch-address', ' Av. Prueba 1 ');
    byId('web-branch-save').click();
    const request = http().expectOne('/api/v1/web-content/branches/b1');
    expect(request.request.body).toMatchObject({
      address: 'Av. Prueba 1',
      latitude: '-17.39',
      longitude: '-66.15',
      whatsapp: null,
      isVisible: true,
    });
    request.flush(BRANCH);
    http().expectOne('/api/v1/web-content/branches').flush([BRANCH]);
  });
});
