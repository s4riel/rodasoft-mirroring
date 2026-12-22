import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { LogoMarqueeComponent } from './logo-marquee.component';

@Component({
  imports: [LogoMarqueeComponent],
  template: `<rs-logo-marquee label="Marcas" [items]="items" [duration]="40" />`,
})
class HostComponent {
  items = [
    { name: 'SKF', slug: 'skf' },
    { name: 'NSK', slug: 'nsk', logo: '/images/brands/nsk.svg' },
  ];
}

describe('LogoMarqueeComponent', () => {
  async function render(): Promise<HTMLElement> {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    return fixture.nativeElement;
  }

  it('holds the list twice and hides the second copy from assistive tech and the tab order', async () => {
    const el = await render();
    const lists = el.querySelectorAll('ul.list');
    expect(lists).toHaveLength(2);
    expect(lists[0].getAttribute('aria-label')).toBe('Marcas');
    expect(lists[0].getAttribute('aria-hidden')).toBeNull();
    expect(lists[1].getAttribute('aria-hidden')).toBe('true');
    const first = Array.from(lists[0].querySelectorAll('a'));
    const second = Array.from(lists[1].querySelectorAll('a'));
    expect(first.map((a) => a.getAttribute('href'))).toEqual(['/marcas/skf', '/marcas/nsk']);
    expect(second.map((a) => a.getAttribute('href'))).toEqual(['/marcas/skf', '/marcas/nsk']);
    expect(first.every((a) => !a.hasAttribute('tabindex'))).toBe(true);
    expect(second.every((a) => a.getAttribute('tabindex') === '-1')).toBe(true);
  });

  it('names each link after its brand, draws a wordmark without a logo and an image with one', async () => {
    const el = await render();
    const links = el.querySelectorAll('ul.list:first-of-type a');
    expect(links[0].getAttribute('aria-label')).toBe('Marca SKF');
    expect(links[0].querySelector('.wordmark')?.textContent).toBe('SKF');
    expect(links[1].querySelector('img')?.getAttribute('src')).toBe('/images/brands/nsk.svg');
    expect(links[1].querySelector('img')?.getAttribute('alt')).toBe('NSK');
  });

  it('sets the loop duration as a CSS variable', async () => {
    const el = await render();
    expect((el.querySelector('.marquee') as HTMLElement).style.getPropertyValue('--marquee-duration')).toBe('40s');
  });
});
