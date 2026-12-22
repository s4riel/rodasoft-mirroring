import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RevealComponent } from './reveal.component';

@Component({ imports: [RevealComponent], template: `<rs-reveal><p>Contenido</p></rs-reveal>` })
class HostComponent {}

describe('RevealComponent', () => {
  let intersect: (entries: { isIntersecting: boolean }[]) => void;
  const original = window.IntersectionObserver;

  beforeEach(() => {
    window.IntersectionObserver = class {
      constructor(callback: typeof intersect) {
        intersect = callback;
      }
      observe = jest.fn();
      disconnect = jest.fn();
    } as unknown as typeof IntersectionObserver;
  });
  afterEach(() => {
    window.IntersectionObserver = original;
    jest.restoreAllMocks();
  });

  async function render(top: number) {
    jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top } as DOMRect);
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    return {
      fixture,
      host: (fixture.nativeElement as HTMLElement).querySelector('rs-reveal') as HTMLElement,
    };
  }

  it('hides what is below the screen until it comes into view', async () => {
    const { fixture, host } = await render(5000);
    expect(host.getAttribute('data-reveal')).toBe('pending');
    intersect([{ isIntersecting: true }]);
    fixture.detectChanges();
    expect(host.getAttribute('data-reveal')).toBe('shown');
  });

  it('leaves what is already on screen alone', async () => {
    const { host } = await render(10);
    expect(host.hasAttribute('data-reveal')).toBe(false);
    expect(host.textContent).toContain('Contenido');
  });
});
