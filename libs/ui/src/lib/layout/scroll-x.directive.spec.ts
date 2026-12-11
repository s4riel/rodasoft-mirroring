import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ScrollXDirective } from './scroll-x.directive';

@Component({
  imports: [ScrollXDirective],
  template: `<div rsScrollX class="strip"><a class="active">Uno</a><a>Dos</a></div>`,
})
class HostComponent {}

describe('ScrollXDirective', () => {
  it('marks the strip as a snap scroller', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const strip = fixture.nativeElement.querySelector('.strip') as HTMLElement;
    expect(strip.classList.contains('rs-scroll-x')).toBe(true);
    // jsdom has no layout, so nothing overflows and no fade is requested
    expect(strip.hasAttribute('data-fade-end')).toBe(false);
  });

  it('shows the fade at the edge that has more content', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const strip = fixture.nativeElement.querySelector('.strip') as HTMLElement;
    Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 100 });
    Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 300 });
    strip.dispatchEvent(new Event('scroll'));
    expect(strip.hasAttribute('data-fade-end')).toBe(true);
    expect(strip.hasAttribute('data-fade-start')).toBe(false);
    strip.scrollLeft = 200;
    strip.dispatchEvent(new Event('scroll'));
    expect(strip.hasAttribute('data-fade-start')).toBe(true);
    expect(strip.hasAttribute('data-fade-end')).toBe(false);
  });
});
