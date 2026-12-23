import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProductCardComponent } from './product-card.component';

@Component({
  imports: [ProductCardComponent],
  template: `
    <rs-product-card
      name="Rodamiento rígido 6205-2RS"
      code="6205-2RS"
      brand="SKF"
      [country]="country()"
      countryLabel="Industria: Suecia"
      [link]="['/p', '6205']"
      [photo]="photo()"
      [glyph]="glyph()"
      measures="25 × 52 × 15 mm"
      price="Bs 85,00"
      stockLevel="low"
      stockLabel="Últimas 3"
      featured
      featuredLabel="Destacado"
      addLabel="Agregar"
      addAriaLabel="Agregar 6205-2RS al carrito"
      [addDisabled]="disabled()"
      (add)="added = added + 1"
    />
  `,
})
class HostComponent {
  readonly photo = signal<string | null>(null);
  readonly country = signal<string | null>('SE');
  readonly disabled = signal(false);
  readonly glyph = signal<'bearing' | 'belt'>('bearing');
  added = 0;
}

describe('ProductCardComponent', () => {
  function setup() {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('draws the family of the part while there is no photo', () => {
    const fixture = setup();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('rs-icon.placeholder')).not.toBeNull();
    fixture.componentInstance.glyph.set('belt');
    fixture.detectChanges();
    expect(el.querySelector('rs-part-glyph.placeholder')?.getAttribute('data-kind')).toBe('belt');
  });

  it('shows brand, code, measures, price, stock and the featured ribbon', () => {
    const text = (setup().nativeElement as HTMLElement).textContent ?? '';
    for (const expected of ['SKF', '6205-2RS', '25 × 52 × 15 mm', 'Bs 85,00', 'Últimas 3', 'Destacado']) expect(text).toContain(expected);
  });

  it('shows the industry as its flag, as a code without artwork, and nothing when unknown', () => {
    const fixture = setup();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('rs-flag')?.getAttribute('data-country')).toBe('SE');
    expect(el.querySelector('rs-flag')?.getAttribute('aria-label')).toBe('Industria: Suecia');
    fixture.componentInstance.country.set('ZZ');
    fixture.detectChanges();
    expect(el.querySelector('rs-flag')).toBeNull();
    expect(el.querySelector('.country')?.textContent).toContain('ZZ');
    fixture.componentInstance.country.set(null);
    fixture.detectChanges();
    expect(el.querySelector('.country')).toBeNull();
  });

  it('links the name to the product page', () => {
    const link: HTMLAnchorElement = setup().nativeElement.querySelector('a.link');
    expect(link.getAttribute('href')).toBe('/p/6205');
    expect(link.textContent).toContain('Rodamiento rígido 6205-2RS');
  });

  it('draws a glyph without a photo and the photo when there is one', () => {
    const fixture = setup();
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(fixture.nativeElement.querySelector('.placeholder')).not.toBeNull();
    fixture.componentInstance.photo.set('/p.jpg');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('img').getAttribute('src')).toBe('/p.jpg');
  });

  it('emits add on click and the button is disabled when the product cannot be added', () => {
    const fixture = setup();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    expect(button.getAttribute('aria-label')).toBe('Agregar 6205-2RS al carrito');
    button.click();
    expect(fixture.componentInstance.added).toBe(1);
    fixture.componentInstance.disabled.set(true);
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
  });
});
