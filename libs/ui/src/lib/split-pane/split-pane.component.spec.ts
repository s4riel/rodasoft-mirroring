import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SplitPaneComponent } from './split-pane.component';

@Component({
  imports: [SplitPaneComponent],
  template: `
    <rs-split-pane startLabel="Extracto" endLabel="Libros" [startCount]="start()" [endCount]="null">
      <div slot="start" data-testid="left">izquierda</div>
      <div slot="end" data-testid="right">derecha</div>
    </rs-split-pane>
  `,
})
class HostComponent {
  readonly start = signal(3);
}

describe('SplitPaneComponent', () => {
  it('shows each heading with its content in its own pane', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    const panes = element.querySelectorAll('section.pane');
    expect(panes).toHaveLength(2);
    expect(panes[0].querySelector('h2')?.textContent).toBe('Extracto');
    expect(panes[1].querySelector('h2')?.textContent).toBe('Libros');
    expect(panes[0].querySelector('[data-testid="left"]')?.textContent).toBe('izquierda');
    expect(panes[1].querySelector('[data-testid="right"]')?.textContent).toBe('derecha');
  });

  it('labels each pane for assistive technology and shows a count only when it is given', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    const panes = element.querySelectorAll('section.pane');
    const titleId = panes[0].querySelector('.pane-body')?.getAttribute('aria-labelledby') as string;
    expect(panes[0].querySelector(`#${titleId}`)?.textContent).toBe('Extracto');
    expect(panes[0].querySelector('.pane-body')?.getAttribute('role')).toBe('region');
    expect(element.querySelector('[data-testid="split-pane-start-count"]')?.textContent).toBe('3');
    expect(element.querySelector('[data-testid="split-pane-end-count"]')).toBeNull();
    fixture.componentInstance.start.set(0);
    await fixture.whenStable();
    expect(element.querySelector('[data-testid="split-pane-start-count"]')?.textContent).toBe('0');
  });
});
