import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProposalCardComponent } from './proposal-card.component';

@Component({
  imports: [ProposalCardComponent],
  template: `
    <rs-proposal-card
      title="Minería"
      subtitle="Para trabajo pesado."
      ctaLabel="Ver 1.240 productos"
      ctaAriaLabel="Ver repuestos de minería, 1.240 productos"
      ctaLink="/sectores/mineria"
    />
  `,
})
class HostComponent {}

describe('ProposalCardComponent', () => {
  it('renders the label, the statement and a single link with one accessible name', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('h3.label')?.textContent).toBe('Minería');
    expect(el.querySelector('.statement')?.textContent).toBe('Para trabajo pesado.');
    const links = el.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/sectores/mineria');
    expect(links[0].getAttribute('aria-label')).toBe('Ver repuestos de minería, 1.240 productos');
    expect(links[0].textContent).toContain('Ver 1.240 productos');
    expect(el.querySelectorAll('button')).toHaveLength(0);
  });

  it('shows a lazy photo background (avif/webp) instead of the illustration, and drops it if it fails to load', async () => {
    @Component({
      imports: [ProposalCardComponent],
      template: `<rs-proposal-card title="Minería" ctaLabel="Ver" ctaLink="/x" image="/images/home/sector-mineria" imagePosition="80% center" />`,
    })
    class PhotoHost {}
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PhotoHost);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const sources = Array.from(el.querySelectorAll('picture source')).map((s) => s.getAttribute('srcset'));
    expect(sources).toEqual(['/images/home/sector-mineria.avif', '/images/home/sector-mineria.webp']);
    const img = el.querySelector('picture img') as HTMLImageElement;
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.style.objectPosition).toBe('80% center');
    expect(el.querySelector('.card')?.classList.contains('has-photo')).toBe(true);

    img.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(el.querySelector('picture')).toBeNull();
    expect(el.querySelector('.card')?.classList.contains('has-photo')).toBe(false);
  });
});
