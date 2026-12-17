import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ExportChoice, ExportMenuComponent } from './export-menu.component';

@Component({
  imports: [ExportMenuComponent],
  template: `<rs-export-menu [print]="print" [loading]="loading" (chosen)="chosen.push($event)" />`,
})
class HostComponent {
  print = false;
  loading = false;
  chosen: ExportChoice[] = [];
}

describe('ExportMenuComponent', () => {
  async function render(options: Partial<Pick<HostComponent, 'print' | 'loading'>> = {}) {
    const fixture = TestBed.createComponent(HostComponent);
    Object.assign(fixture.componentInstance, options);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const open = async () => {
      (el.querySelector('button') as HTMLElement).click();
      await fixture.whenStable();
    };
    return { fixture, el, open };
  }
  const labels = (el: HTMLElement) => Array.from(el.querySelectorAll('[role="menuitem"]')).map((n) => n.textContent?.trim());

  it('opens a menu with Excel and PDF', async () => {
    const { el, open } = await render();
    expect(el.querySelector('rs-row-menu')).toBeNull();
    await open();
    expect(el.querySelector('button')?.getAttribute('aria-expanded')).toBe('true');
    expect(labels(el)).toEqual(['Excel', 'PDF']);
  });

  it('adds Imprimir when the report has a printable page', async () => {
    const { el, open } = await render({ print: true });
    await open();
    expect(labels(el)).toEqual(['Excel', 'PDF', 'Imprimir']);
  });

  it('emits the chosen format and closes', async () => {
    const { fixture, el, open } = await render();
    await open();
    (el.querySelectorAll('[role="menuitem"]')[1] as HTMLElement).click();
    await fixture.whenStable();
    expect(fixture.componentInstance.chosen).toEqual(['pdf']);
    expect(el.querySelector('rs-row-menu')).toBeNull();
  });

  it('stays closed while it exports', async () => {
    const { el, open } = await render({ loading: true });
    expect(el.querySelector('button')?.getAttribute('aria-busy')).toBe('true');
    await open();
    expect(el.querySelector('rs-row-menu')).toBeNull();
  });

  it('closes with Escape and on a click outside', async () => {
    const { fixture, el, open } = await render();
    await open();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    el.querySelector('rs-export-menu')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    expect(el.querySelector('rs-row-menu')).toBeNull();
    await open();
    document.body.click();
    await fixture.whenStable();
    expect(el.querySelector('rs-row-menu')).toBeNull();
  });
});
