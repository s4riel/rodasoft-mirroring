import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DrawerComponent } from './drawer.component';

@Component({
  imports: [DrawerComponent],
  template: `
    <button id="opener" (click)="open.set(true)">Abrir</button>
    <rs-drawer [(open)]="open" heading="Comprobante E-2026-0001" closeLabel="Cerrar" [size]="size()" (closed)="closedCount = closedCount + 1">
      <a id="first" href="#x">Ver origen</a>
      <input id="field" />
      <div slot="footer"><button id="cancel">Cerrar</button><button id="see">Ver comprobante</button></div>
    </rs-drawer>
  `,
})
class HostComponent {
  readonly open = signal(false);
  readonly size = signal<'default' | 'wide'>('default');
  closedCount = 0;
}

describe('DrawerComponent', () => {
  async function openDrawer() {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    (fixture.nativeElement.querySelector('#opener') as HTMLButtonElement).focus();
    fixture.componentInstance.open.set(true);
    await fixture.whenStable();
    return fixture;
  }
  const panel = (fixture: { nativeElement: HTMLElement }) => fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement | null;

  it('renders nothing while closed and opens as a modal dialog named by its title', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    expect(panel(fixture)).toBeNull();
    fixture.componentInstance.open.set(true);
    await fixture.whenStable();
    const dialog = panel(fixture) as HTMLElement;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBeTruthy();
    expect(dialog.textContent).toContain('Comprobante E-2026-0001');
  });

  it('moves the focus in and gives it back on close', async () => {
    const fixture = await openDrawer();
    expect(document.activeElement?.id).toBe('first');
    (fixture.nativeElement.querySelector('button[aria-label="Cerrar"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(panel(fixture)).toBeNull();
    expect(document.activeElement?.id).toBe('opener');
    expect(fixture.componentInstance.closedCount).toBe(1);
  });

  it('closes with Escape', async () => {
    const fixture = await openDrawer();
    panel(fixture)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('closes with Escape even when focus is on the page behind', async () => {
    const fixture = await openDrawer();
    (document.activeElement as HTMLElement | null)?.blur();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('brings Tab back into the panel when focus is outside it', async () => {
    const fixture = await openDrawer();
    (document.activeElement as HTMLElement | null)?.blur();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.body.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(fixture.nativeElement.querySelector('[role="dialog"]').contains(document.activeElement)).toBe(true);
  });

  it('closes with a click on the backdrop but not with a click inside the panel', async () => {
    const fixture = await openDrawer();
    panel(fixture)?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(true);
    (fixture.nativeElement.querySelector('.backdrop') as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await fixture.whenStable();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('traps Tab inside the panel', async () => {
    const fixture = await openDrawer();
    const buttons = fixture.nativeElement.querySelectorAll('[role="dialog"] button');
    const last = buttons[buttons.length - 1] as HTMLButtonElement;
    last.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    last.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect((document.activeElement as HTMLElement).getAttribute('aria-label')).toBe('Cerrar');
  });

  it('locks the scroll of the page while open and restores it', async () => {
    const fixture = await openDrawer();
    expect(document.body.style.overflow).toBe('hidden');
    fixture.componentInstance.open.set(false);
    await fixture.whenStable();
    expect(document.body.style.overflow).not.toBe('hidden');
  });

  it('is wider with size="wide"', async () => {
    const fixture = await openDrawer();
    fixture.componentInstance.size.set('wide');
    await fixture.whenStable();
    expect(panel(fixture)?.getAttribute('data-size')).toBe('wide');
  });
});
