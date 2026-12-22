import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { GlassPanelComponent } from './glass-panel.component';

@Component({
  imports: [GlassPanelComponent],
  template: `<rs-glass-panel elevation="3" padding="lg" interactive><p>Contenido</p></rs-glass-panel>`,
})
class HostComponent {}

@Component({
  imports: [GlassPanelComponent],
  template: `<rs-glass-panel>x</rs-glass-panel>`,
})
class DefaultsHostComponent {}

describe('GlassPanelComponent', () => {
  it('reflects elevation, padding and interactive on the host and projects the content', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement.querySelector('rs-glass-panel');
    expect(el.getAttribute('data-elevation')).toBe('3');
    expect(el.getAttribute('data-padding')).toBe('lg');
    expect(el.hasAttribute('data-interactive')).toBe(true);
    expect(el.querySelector('p')?.textContent).toBe('Contenido');
  });

  it('defaults to elevation 2, medium padding and not interactive', async () => {
    const fixture = TestBed.createComponent(DefaultsHostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement.querySelector('rs-glass-panel');
    expect(el.getAttribute('data-elevation')).toBe('2');
    expect(el.getAttribute('data-padding')).toBe('md');
    expect(el.hasAttribute('data-interactive')).toBe(false);
  });
});
