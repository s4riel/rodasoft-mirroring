import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SettingRowComponent } from './setting-row.component';

@Component({
  imports: [SettingRowComponent],
  template: `
    <rs-setting-row
      label="Cuánto dura una cotización"
      description="Los días que sigue valiendo."
      inputId="days"
      unit="días"
      size="sm"
      [modified]="modified()"
      [dirty]="dirty()"
      dirtyLabel="Sin guardar"
      defaultText="Por defecto: 15"
      restoreLabel="Restablecer"
      [canRestore]="canRestore()"
      (restore)="restored.set(restored() + 1)"
    >
      <input id="days" />
    </rs-setting-row>
    <rs-setting-row label="Canales" description="Por dónde avisar.">
      <input type="checkbox" />
    </rs-setting-row>
  `,
})
class HostComponent {
  modified = signal(false);
  dirty = signal(false);
  canRestore = signal(true);
  restored = signal(0);
}

describe('SettingRowComponent', () => {
  async function setup() {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, host: fixture.componentInstance, el, rows: () => Array.from(el.querySelectorAll('rs-setting-row')) as HTMLElement[] };
  }

  it('binds the label to the control, shows the description and the unit', async () => {
    const { el } = await setup();
    const label = el.querySelector('label') as HTMLLabelElement;
    expect(label.getAttribute('for')).toBe('days');
    expect(label.textContent).toContain('Cuánto dura una cotización');
    expect(el.querySelector('.description')?.textContent).toContain('Los días que sigue valiendo.');
    expect(el.querySelector('.unit')?.textContent).toBe('días');
    expect(el.querySelector('.control')?.getAttribute('data-size')).toBe('sm');
  });

  it('turns the control into a labelled group when there is no single input to bind', async () => {
    const { rows } = await setup();
    const group = rows()[1].querySelector('.control') as HTMLElement;
    const label = rows()[1].querySelector('.label') as HTMLElement;
    expect(group.getAttribute('role')).toBe('group');
    expect(group.getAttribute('aria-labelledby')).toBe(label.id);
    expect(rows()[1].querySelector('label')).toBeNull();
  });

  it('shows the default and the restore button only while the value is modified', async () => {
    const { fixture, host, el, rows } = await setup();
    expect(el.querySelector('.restore')).toBeNull();
    expect(rows()[0].classList.contains('modified')).toBe(false);

    host.modified.set(true);
    await fixture.whenStable();
    expect(rows()[0].classList.contains('modified')).toBe(true);
    expect(el.querySelector('.default')?.textContent).toContain('Por defecto: 15');
    (el.querySelector('.restore') as HTMLButtonElement).click();
    expect(host.restored()).toBe(1);

    host.canRestore.set(false);
    await fixture.whenStable();
    expect(el.querySelector('.restore')).toBeNull();
    expect(el.querySelector('.default')?.textContent).toContain('Por defecto: 15');
  });

  it('marks an edit that was not saved yet', async () => {
    const { fixture, host, el } = await setup();
    expect(el.querySelector('.dirty-mark')).toBeNull();
    host.dirty.set(true);
    await fixture.whenStable();
    expect(el.querySelector('.dirty-mark')?.textContent).toBe('Sin guardar');
  });
});
