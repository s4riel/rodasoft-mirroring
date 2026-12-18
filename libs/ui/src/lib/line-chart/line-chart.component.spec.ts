import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LineChartComponent, LinePoint } from './line-chart.component';

const DAYS: LinePoint[] = [
  { label: '01/12', value: 100 },
  { label: '02/12', value: 300, display: 'Bs 300,00' },
  { label: '03/12', value: 200 },
];

@Component({
  imports: [LineChartComponent],
  template: `<rs-line-chart [points]="points" [compare]="compare" [ariaLabel]="aria" />`,
})
class HostComponent {
  points = DAYS;
  compare: LinePoint[] | null = null;
  aria = 'Ventas por día';
}

describe('LineChartComponent', () => {
  async function render(compare: LinePoint[] | null = null, aria = 'Ventas por día') {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.compare = compare;
    fixture.componentInstance.aria = aria;
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('is an image with a summary label', async () => {
    const el = await render();
    expect(el.querySelector('svg')?.getAttribute('role')).toBe('img');
    expect(el.querySelector('svg')?.getAttribute('aria-label')).toBe('Ventas por día');
    expect((await render(null, '')).querySelector('svg')?.getAttribute('aria-label')).toContain('02/12: Bs 300,00');
  });

  it('draws the line and a hover title per point', async () => {
    const el = await render();
    expect(el.querySelector('path.line')?.getAttribute('d')).toMatch(/^M[\d.]+,[\d.]+L/);
    expect(el.querySelectorAll('.point')).toHaveLength(3);
    expect(el.querySelectorAll('.point title')[1]?.textContent).toBe('02/12: Bs 300,00');
    expect(el.querySelector('path.compare')).toBeNull();
    expect(el.querySelector('.legend')).toBeNull();
  });

  it('draws the previous period dashed with its legend', async () => {
    const el = await render([{ label: '01/11', value: 50 }, { label: '02/11', value: 80 }, { label: '03/11', value: 60 }]);
    expect(el.querySelector('path.compare')).not.toBeNull();
    expect(el.querySelector('.legend')?.textContent).toContain('Período anterior');
  });

  it('draws a negative value below the zero line instead of flattening it', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.points = [{ label: 'nov', value: 50 }, { label: 'dic', value: -1000 }];
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const zero = Number(el.querySelector('line.axis')?.getAttribute('y1'));
    const dots = Array.from(el.querySelectorAll('circle.dot')).map((c) => Number(c.getAttribute('cy')));
    expect(dots[0]).toBeLessThan(zero);
    expect(dots[1]).toBeGreaterThan(zero);
    expect(Array.from(el.querySelectorAll('text.tick')).map((t) => t.textContent)).toContain('-1000');
  });
});
