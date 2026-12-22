import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SearchBarComponent } from './search-bar.component';

@Component({
  imports: [SearchBarComponent],
  template: `<rs-search-bar label="Búsqueda rápida" placeholder="Describe" [(value)]="text" (submitted)="found.set($event)" />`,
})
class HostComponent {
  readonly text = signal('');
  readonly found = signal('');
}

describe('SearchBarComponent', () => {
  it('shows the label and placeholder and emits the trimmed text on submit', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('label')?.textContent).toContain('Búsqueda rápida');
    const input = el.querySelector('input') as HTMLInputElement;
    expect(input.placeholder).toBe('Describe');
    input.value = '  6205 ';
    input.dispatchEvent(new Event('input'));
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(fixture.componentInstance.text()).toBe('  6205 ');
    expect(fixture.componentInstance.found()).toBe('6205');
  });

  it('does not emit an empty search', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    (fixture.nativeElement.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(fixture.componentInstance.found()).toBe('');
  });
});
