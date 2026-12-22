import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { StockBadgeComponent, type StockBadgeLevel } from './stock-badge.component';

@Component({
  imports: [StockBadgeComponent],
  template: `<rs-stock-badge [level]="level" label="Últimas 3" />`,
})
class HostComponent {
  level: StockBadgeLevel = 'low';
}

describe('StockBadgeComponent', () => {
  it('shows the text and exposes the level for styling', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const badge: HTMLElement = fixture.nativeElement.querySelector('rs-stock-badge');
    expect(badge.textContent).toContain('Últimas 3');
    expect(badge.getAttribute('data-level')).toBe('low');
  });

  it('hides the dot from assistive technology: the text carries the meaning', () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.dot').getAttribute('aria-hidden')).toBe('true');
  });
});
