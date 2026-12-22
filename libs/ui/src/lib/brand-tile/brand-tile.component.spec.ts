import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BrandTileComponent } from './brand-tile.component';

@Component({
  imports: [BrandTileComponent],
  template: `
    <rs-brand-tile id="text" name="SKF" [link]="['/marcas', 'skf']" />
    <rs-brand-tile id="logo" name="NSK" [link]="['/marcas', 'nsk']" logo="/images/brands/nsk.svg" [logoWidth]="552" [logoHeight]="220" [logoScale]="0.8" />
  `,
})
class HostComponent {}

describe('BrandTileComponent', () => {
  it('draws a text wordmark and links to the brand page', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement.querySelector('#text');
    expect(el.querySelector('.wordmark')?.textContent).toBe('SKF');
    expect(el.querySelector('img')).toBeNull();
    const a = el.querySelector('a') as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('/marcas/skf');
    expect(a.getAttribute('aria-label')).toBe('Marca SKF');
  });

  it('shows the logo instead of the wordmark when one is given', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement.querySelector('#logo');
    expect(el.querySelector('.wordmark')).toBeNull();
    const img = el.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/images/brands/nsk.svg');
    expect(img.getAttribute('alt')).toBe('NSK');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('width')).toBe('552');
    expect(img.getAttribute('height')).toBe('220');
    expect(img.style.getPropertyValue('--logo-scale')).toBe('0.8');
  });
});
