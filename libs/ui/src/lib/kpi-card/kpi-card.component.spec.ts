import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { KpiCardComponent } from './kpi-card.component';

@Component({
  imports: [KpiCardComponent],
  template: `
    <rs-kpi-card label="Ventas del mes" value="Bs 128.450,00" trend="positive" note="+12% vs. mes anterior">
      <b class="extra">extra</b>
    </rs-kpi-card>
    <rs-kpi-card label="Precio" value="Bs 245,00" />
    <rs-kpi-card label="Ventas" value="Bs 1,00" trend="negative" note="−8% vs. mes anterior" disabled />
    <rs-kpi-card label="Emitidas" value="3 · Bs 665,00" variant="stat" />
    <rs-kpi-card label="Venta neta" value="Bs 900,00" icon="currency" [accent]="1" delta="+12,5 %" trend="positive" deltaNote="vs. período anterior" [spark]="[1, 3, 2, 5]" />
    <rs-kpi-card label="Bajo el mínimo" value="4" icon="alert" accent="danger" delta="-8,0 %" trend="negative" />
  `,
})
class HostComponent {}

describe('KpiCardComponent', () => {
  async function render() {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    return Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('rs-kpi-card'));
  }

  it('shows title, value, trend line and projected content', async () => {
    const [first, second] = await render();
    expect(first.querySelector('.label')?.textContent).toBe('Ventas del mes');
    expect(first.querySelector('.value')?.textContent).toBe('Bs 128.450,00');
    expect(first.querySelector('.note')?.textContent).toBe('+12% vs. mes anterior');
    expect(first.querySelector('.extra')).not.toBeNull();
    expect(second.querySelector('.note')).toBeNull();
  });

  it('mirrors the trend (neutral by default) and the disabled state', async () => {
    const [first, second, third] = await render();
    expect(first.getAttribute('data-trend')).toBe('positive');
    expect(second.getAttribute('data-trend')).toBe('neutral');
    expect(third.getAttribute('data-trend')).toBe('negative');
    expect(third.getAttribute('aria-disabled')).toBe('true');
    expect(first.getAttribute('aria-disabled')).toBeNull();
  });

  it('is the large metric by default and the small Figma "Stat" with variant="stat"', async () => {
    const [first, , , stat] = await render();
    expect(first.getAttribute('data-variant')).toBe('metric');
    expect(stat.getAttribute('data-variant')).toBe('stat');
    expect(stat.querySelector('.value')?.textContent).toBe('3 · Bs 665,00');
  });

  it('draws the icon badge, the accent, the delta with its arrow and the sparkline', async () => {
    const cards = await render();
    const [plain, rich, alert] = [cards[1], cards[4], cards[5]];
    expect(rich.getAttribute('data-accent')).toBe('1');
    expect(rich.querySelector('.badge rs-icon')).not.toBeNull();
    expect(rich.querySelector('.delta')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('↑ +12,5 %');
    expect(rich.querySelector('.delta-note')?.textContent).toBe('vs. período anterior');
    expect(rich.querySelector('.spark path')?.getAttribute('d')).toMatch(/^M0\.0,\d/);
    expect(alert.getAttribute('data-accent')).toBe('danger');
    expect(alert.querySelector('.delta')?.textContent).toContain('↓');
    expect(alert.querySelector('.spark')).toBeNull();
    expect(plain.querySelector('.badge')).toBeNull();
    expect(plain.querySelector('.trendline')).toBeNull();
  });
});
