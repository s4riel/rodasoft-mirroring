import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ShareBarComponent, ShareSegment } from './share-bar.component';

const SEGMENTS: ShareSegment[] = [
  { key: 'cash', label: 'Efectivo', value: 750, display: 'Bs 750,00' },
  { key: 'qr', label: 'QR', value: 250, display: 'Bs 250,00' },
  { key: 'credit', label: 'Crédito', value: 0, display: 'Bs 0,00', color: 4 },
];

@Component({ imports: [ShareBarComponent], template: `<rs-share-bar [segments]="segments" />` })
class HostComponent {
  segments = SEGMENTS;
}

describe('ShareBarComponent', () => {
  async function render() {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('is an image whose label says every share', async () => {
    const label = (await render()).querySelector('.bar')?.getAttribute('aria-label');
    expect(label).toContain('Efectivo: Bs 750,00 (75,0 %)');
    expect(label).toContain('QR: Bs 250,00 (25,0 %)');
  });

  it('draws a segment per non-empty part, in order, with the chart colors', async () => {
    const el = await render();
    const segments = Array.from(el.querySelectorAll<HTMLElement>('.segment'));
    expect(segments).toHaveLength(2);
    expect(segments.map((s) => s.style.flexGrow)).toEqual(['75', '25']);
    expect(segments[0].getAttribute('data-color')).toBe('1');
    expect(segments[1].getAttribute('data-color')).toBe('2');
  });

  it('names every part in the legend, even an empty one, so color is never the only cue', async () => {
    const el = await render();
    const items = Array.from(el.querySelectorAll('.legend .item')).map((n) => Array.from(n.children).map((c) => c.textContent?.trim()).filter(Boolean).join(' '));
    expect(items).toEqual(['Efectivo Bs 750,00 75,0 %', 'QR Bs 250,00 25,0 %', 'Crédito Bs 0,00 0,0 %']);
    expect(el.querySelectorAll('.legend .swatch')[2]?.getAttribute('data-color')).toBe('4');
  });
});
