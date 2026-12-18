import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BarChartComponent, BarChartItem } from './bar-chart.component';

const ITEMS: BarChartItem[] = [
  { label: 'Cochabamba', value: 1200, display: 'Bs 1.200,00' },
  { label: 'La Paz', value: 600, display: 'Bs 600,00', compare: 300, compareDisplay: 'Bs 300,00' },
];

@Component({
  imports: [BarChartComponent],
  template: `<rs-bar-chart [orientation]="orientation" [items]="items" [ariaLabel]="aria" />`,
})
class HostComponent {
  orientation: 'horizontal' | 'vertical' = 'horizontal';
  items = ITEMS;
  aria = '';
}

describe('BarChartComponent', () => {
  async function render(orientation: 'horizontal' | 'vertical', aria = '') {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.orientation = orientation;
    fixture.componentInstance.aria = aria;
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('is an image with a summary label (the one given, or one built from the items)', async () => {
    const given = await render('horizontal', 'Ventas por sucursal');
    expect(given.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe('Ventas por sucursal');
    const built = await render('vertical');
    expect(built.querySelector('[role="img"]')?.getAttribute('aria-label')).toContain('Cochabamba: Bs 1.200,00');
  });

  it('sizes the horizontal bars against the largest value', async () => {
    const el = await render('horizontal');
    const bars = Array.from(el.querySelectorAll<HTMLElement>('.track > .bar:not(.compare)'));
    // 1200 and 600 on an axis that ends at 2000
    expect(bars.map((b) => b.style.width)).toEqual(['60%', '30%']);
    expect(el.querySelectorAll('.bar.compare')).toHaveLength(1);
    expect(el.textContent).toContain('Bs 1.200,00');
  });

  it('draws one path per vertical bar, anchored to the baseline, with its legend for the comparison', async () => {
    const el = await render('vertical');
    expect(el.querySelectorAll('svg path.bar:not(.compare)')).toHaveLength(2);
    expect(el.querySelectorAll('svg path.bar.compare')).toHaveLength(1);
    expect(el.querySelector('.legend')?.textContent).toContain('Período anterior');
    expect(el.querySelector('svg title')?.textContent).toContain('Cochabamba: Bs 1.200,00');
  });

  it('paints with the chart tokens, never a loose color', async () => {
    const el = await render('horizontal');
    expect(el.querySelector('rs-bar-chart')?.getAttribute('data-color')).toBe('1');
  });

  it('keeps the full color on the largest item and shows its value over the vertical bar', async () => {
    const rows = Array.from((await render('horizontal')).querySelectorAll('.row'));
    expect(rows.map((row) => row.classList.contains('leader'))).toEqual([true, false]);
    const marks = Array.from((await render('vertical')).querySelectorAll('.mark'));
    expect(marks.map((mark) => mark.classList.contains('leader'))).toEqual([true, false]);
    expect(marks[0].querySelector('.value')?.textContent).toBe('Bs 1.200,00');
  });
});
