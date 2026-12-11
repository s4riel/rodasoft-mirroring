import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActionBarComponent } from '../action-bar/action-bar.component';
import { FormLayoutComponent } from './form-layout.component';

@Component({
  imports: [FormLayoutComponent, ActionBarComponent],
  template: `
    <rs-form-layout asideLabel="Resumen">
      <p rsFormMain class="main">Formulario</p>
      <p rsFormAside class="aside-content">Total</p>
    </rs-form-layout>
    <rs-action-bar><span rsActionBarInfo>Total</span><button>Guardar</button></rs-action-bar>
  `,
})
class HostComponent {}

describe('FormLayoutComponent and ActionBarComponent', () => {
  it('projects the main and aside slots and toggles the collapsible summary', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.main')?.textContent).toContain('Formulario');
    expect(el.querySelector('.aside-content')?.textContent).toContain('Total');
    const toggle = el.querySelector('.aside-toggle') as HTMLButtonElement;
    expect(toggle.textContent).toContain('Resumen');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('.aside')?.classList.contains('open')).toBe(true);
  });

  it('renders the action bar as a toolbar with the info and the buttons', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const bar = fixture.nativeElement.querySelector('rs-action-bar') as HTMLElement;
    expect(bar.getAttribute('role')).toBe('toolbar');
    expect(bar.querySelector('.info')?.textContent).toContain('Total');
    expect(bar.querySelector('.actions button')).not.toBeNull();
  });
});
