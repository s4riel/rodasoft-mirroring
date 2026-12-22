import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FeatureItemComponent } from './feature-item.component';

@Component({
  imports: [FeatureItemComponent],
  template: `
    <rs-feature-item id="plain" icon="branch" title="3 sucursales" description="Retira hoy" />
    <rs-feature-item id="ext" icon="whatsapp" title="WhatsApp" description="Te asesoramos" href="https://wa.me/1" external />
  `,
})
class HostComponent {}

describe('FeatureItemComponent', () => {
  it('renders title and description as plain text without an href', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement.querySelector('#plain');
    expect(el.querySelector('.title')?.textContent).toContain('3 sucursales');
    expect(el.querySelector('.description')?.textContent).toBe('Retira hoy');
    expect(el.querySelector('a')).toBeNull();
  });

  it('makes an external item a new-tab link with a screen-reader note', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const a = fixture.nativeElement.querySelector('#ext a') as HTMLAnchorElement;
    expect(a.getAttribute('href')).toBe('https://wa.me/1');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener');
    expect(a.querySelector('.sr-only')?.textContent).toContain('se abre en una pestaña nueva');
  });
});
