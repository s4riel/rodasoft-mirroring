import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ProductGalleryComponent } from './product-gallery.component';

describe('ProductGalleryComponent', () => {
  async function render(images: string[]) {
    TestBed.configureTestingModule({ imports: [ProductGalleryComponent], providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(ProductGalleryComponent);
    fixture.componentRef.setInput('images', images);
    fixture.componentRef.setInput('alt', 'Rodamiento 6205');
    fixture.componentRef.setInput('placeholderLabel', 'Foto próximamente');
    fixture.componentRef.setInput('thumbLabel', 'Foto');
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows the placeholder while there is no photo', async () => {
    const { el } = await render([]);
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('Foto próximamente');
  });

  it('draws the family of the part, a bearing by default', async () => {
    const { fixture, el } = await render([]);
    expect(el.querySelector('.ring')).not.toBeNull();
    fixture.componentRef.setInput('glyph', 'seal');
    await fixture.whenStable();
    expect(el.querySelector('.ring')).toBeNull();
    expect(el.querySelector('rs-part-glyph')?.getAttribute('data-kind')).toBe('seal');
  });

  it('shows the main photo, switches with the thumbnails and opens the viewer', async () => {
    const { fixture, el } = await render(['/a.jpg', '/b.jpg']);
    const main = () => el.querySelector<HTMLImageElement>('.photo');
    expect(main()?.getAttribute('src')).toBe('/a.jpg');
    expect(main()?.alt).toBe('Rodamiento 6205');
    el.querySelectorAll<HTMLButtonElement>('.thumb')[1].click();
    await fixture.whenStable();
    expect(main()?.getAttribute('src')).toBe('/b.jpg');
    el.querySelector<HTMLButtonElement>('button.stage')?.click();
    await fixture.whenStable();
    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('falls back to the placeholder when the photo does not load', async () => {
    const { fixture, el } = await render(['/broken.jpg']);
    el.querySelector('.photo')?.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(el.querySelector('.photo')).toBeNull();
    expect(el.textContent).toContain('Foto próximamente');
  });
});
